import crypto from "node:crypto";
import { ObjectId } from "mongodb";

export class PaymentError extends Error {
    constructor(status, code, message) {
        super(message);
        this.name = "PaymentError";
        this.status = status;
        this.code = code;
    }
}

function toObjectId(value, fieldName = "id") {
    if (value instanceof ObjectId) return value;
    if (typeof value === "string" && ObjectId.isValid(value)) return new ObjectId(value);
    throw new PaymentError(400, "INVALID_ID", `Invalid ${fieldName}`);
}

function constantTimeEqualsHex(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

export function verifyRazorpayPaymentSignature({ orderId, paymentId, signature, keySecret }) {
    if (!orderId || !paymentId || !signature || !keySecret) return false;
    const expected = crypto.createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
    return constantTimeEqualsHex(expected, signature);
}

export function verifyRazorpayWebhookSignature({ rawBody, signature, webhookSecret }) {
    if (!rawBody || !signature || !webhookSecret) return false;
    const payload = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), "utf8");
    const expected = crypto.createHmac("sha256", webhookSecret).update(payload).digest("hex");
    return constantTimeEqualsHex(expected, signature);
}

export function createRazorpayClient({ keyId = "", keySecret = "", webhookSecret = "", fetchImpl = globalThis.fetch } = {}) {
    async function request(path, body) {
        if (!keyId || !keySecret) {
            throw new PaymentError(503, "PAYMENT_PROVIDER_UNCONFIGURED", "Razorpay credentials are not configured");
        }
        const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
        const response = await fetchImpl(`https://api.razorpay.com/v1${path}`, {
            method: "POST",
            headers: {
                Authorization: `Basic ${auth}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(body)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new PaymentError(502, "PAYMENT_PROVIDER_ERROR", data?.error?.description || "Razorpay request failed");
        }
        return data;
    }

    return {
        keyId,
        createOrder({ amount, currency, receipt, notes }) {
            return request("/orders", { amount, currency, receipt, notes });
        },
        createRefund({ paymentId, amount, notes }) {
            return request(`/payments/${paymentId}/refund`, { amount, notes });
        },
        verifyPaymentSignature({ orderId, paymentId, signature }) {
            return verifyRazorpayPaymentSignature({ orderId, paymentId, signature, keySecret });
        },
        verifyWebhookSignature({ rawBody, signature }) {
            return verifyRazorpayWebhookSignature({ rawBody, signature, webhookSecret });
        }
    };
}

export function createPaymentService({ getDb, razorpayClient, reservationMinutes = 15, now = () => new Date() } = {}) {
    async function withOptionalTransaction(db, work) {
        const client = db?.client;
        if (typeof client?.startSession !== "function") {
            return work(undefined);
        }
        const session = client.startSession();
        try {
            let result;
            await session.withTransaction(async () => {
                result = await work(session);
            });
            return result;
        } finally {
            await session.endSession();
        }
    }

    async function reacquireReservation(db, order, currentNow, session) {
        const reservations = db.collection("inventory_reservations");
        const batches = db.collection("inventory_batches");
        const existing = order.reservationId
            ? await reservations.findOne({ _id: order.reservationId }, { session })
            : null;

        if (existing && existing.status === "active" && new Date(existing.expiresAt) > currentNow) {
            return existing;
        }

        const allocations = [];
        for (const item of order.items || []) {
            for (const alloc of item.stockAllocations || []) {
                allocations.push({ batchId: alloc.batchId, quantity: alloc.quantity });
            }
        }

        const applied = [];
        for (const alloc of allocations) {
            const res = await batches.updateOne(
                { _id: alloc.batchId, status: "active", availableQuantity: { $gte: alloc.quantity } },
                { $inc: { availableQuantity: -alloc.quantity, reservedQuantity: alloc.quantity }, $set: { updatedAt: currentNow } },
                { session }
            );
            if (res.modifiedCount !== 1) {
                for (const prev of applied) {
                    await batches.updateOne(
                        { _id: prev.batchId },
                        { $inc: { availableQuantity: prev.quantity, reservedQuantity: -prev.quantity }, $set: { updatedAt: currentNow } },
                        { session }
                    );
                }
                return null;
            }
            applied.push(alloc);
        }

        const expiresAt = new Date(currentNow.getTime() + reservationMinutes * 60 * 1000);
        if (existing) {
            await reservations.updateOne(
                { _id: existing._id },
                { $set: { status: "active", expiresAt, updatedAt: currentNow } },
                { session }
            );
            return { ...existing, status: "active", expiresAt };
        }
        const newRes = {
            _id: new ObjectId(),
            orderId: order._id,
            buyerId: order.buyerId,
            status: "active",
            expiresAt,
            createdAt: currentNow,
            updatedAt: currentNow
        };
        await reservations.insertOne(newRes, { session });
        return newRes;
    }

    async function confirmOrRefundPaidOrder({ db, order, attempt, providerPaymentId, eventId, currentNow }) {
        if (attempt.status === "succeeded" && order.paymentStatus === "paid") {
            if (eventId) {
                await db.collection("payment_attempts").updateOne(
                    { _id: attempt._id },
                    { $addToSet: { providerEventIds: eventId } }
                );
            }
            return { alreadyProcessed: true, order, paymentAttempt: attempt };
        }

        return withOptionalTransaction(db, async (session) => {
            const reservation = await reacquireReservation(db, order, currentNow, session);
            const attemptUpdate = {
                status: "succeeded",
                providerPaymentId,
                signatureVerifiedAt: currentNow,
                updatedAt: currentNow
            };
            const attemptOp = eventId
                ? { $set: attemptUpdate, $addToSet: { providerEventIds: eventId } }
                : { $set: attemptUpdate };

            if (!reservation) {
                await db.collection("payment_attempts").updateOne({ _id: attempt._id }, attemptOp, { session });
                await db.collection("orders").updateOne(
                    { _id: order._id },
                    { $set: { status: "cancelled", paymentStatus: "refunded", cancelledAt: currentNow, updatedAt: currentNow } },
                    { session }
                );
                const providerRefund = await razorpayClient.createRefund({
                    paymentId: providerPaymentId,
                    amount: attempt.amountMinor,
                    notes: { orderId: String(order._id), reason: "late_payment_stock_unavailable" }
                });
                const refundDoc = {
                    _id: new ObjectId(),
                    orderId: order._id,
                    orderItemId: order.items[0].orderItemId,
                    paymentAttemptId: attempt._id,
                    idempotencyKey: `late_refund_${attempt._id}`,
                    providerRefundId: providerRefund.id,
                    reason: "late_payment_stock_unavailable",
                    amountMinor: attempt.amountMinor,
                    currency: attempt.currency,
                    status: providerRefund.status === "processed" ? "success" : "pending",
                    createdAt: currentNow
                };
                await db.collection("refunds").insertOne(refundDoc, { session });
                return {
                    latePaymentRefunded: true,
                    order: { ...order, status: "cancelled", paymentStatus: "refunded", cancelledAt: currentNow },
                    paymentAttempt: { ...attempt, ...attemptUpdate },
                    refund: refundDoc
                };
            }

            await db.collection("inventory_reservations").updateOne(
                { _id: reservation._id },
                { $set: { status: "confirmed", confirmedAt: currentNow, updatedAt: currentNow } },
                { session }
            );
            await db.collection("payment_attempts").updateOne({ _id: attempt._id }, attemptOp, { session });
            await db.collection("orders").updateOne(
                { _id: order._id },
                { $set: { status: "confirmed", paymentStatus: "paid", paidAt: currentNow, updatedAt: currentNow } },
                { session }
            );
            return {
                alreadyProcessed: false,
                latePaymentRefunded: false,
                order: { ...order, status: "confirmed", paymentStatus: "paid", paidAt: currentNow },
                paymentAttempt: { ...attempt, ...attemptUpdate }
            };
        });
    }

    return {
        async initiateRazorpayOrder(buyerId, { orderId }, idempotencyKey) {
            if (!idempotencyKey || typeof idempotencyKey !== "string" || !idempotencyKey.trim()) {
                throw new PaymentError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required");
            }
            const db = await getDb();
            const buyerObjectId = toObjectId(buyerId, "buyerId");
            const orderObjectId = toObjectId(orderId, "orderId");
            const key = idempotencyKey.trim();

            const existingAttempt = await db.collection("payment_attempts").findOne({ idempotencyKey: key });
            if (existingAttempt) {
                if (String(existingAttempt.orderId) !== String(orderObjectId)) {
                    throw new PaymentError(409, "IDEMPOTENCY_KEY_CONFLICT", "Idempotency-Key already used for another order");
                }
                return {
                    replayed: true,
                    paymentAttempt: existingAttempt,
                    razorpayOrder: {
                        id: existingAttempt.providerOrderId,
                        amount: existingAttempt.amountMinor,
                        currency: existingAttempt.currency,
                        keyId: razorpayClient.keyId
                    }
                };
            }

            const order = await db.collection("orders").findOne({ _id: orderObjectId, buyerId: buyerObjectId });
            if (!order) {
                throw new PaymentError(404, "ORDER_NOT_FOUND", "Order not found");
            }
            if (order.paymentStatus === "paid" || order.status === "confirmed") {
                throw new PaymentError(409, "ORDER_ALREADY_PAID", "Order is already paid");
            }
            if (order.status === "cancelled") {
                throw new PaymentError(409, "ORDER_CANCELLED", "Order is cancelled");
            }

            const currentNow = now();
            const activeUnknown = await db.collection("payment_attempts").findOne({
                orderId: orderObjectId,
                status: "unknown"
            });
            if (activeUnknown) {
                throw new PaymentError(409, "PAYMENT_RECONCILIATION_REQUIRED", "Prior payment attempt has unknown outcome");
            }

            const reservation = await withOptionalTransaction(db, (session) =>
                reacquireReservation(db, order, currentNow, session)
            );
            if (!reservation) {
                throw new PaymentError(409, "INSUFFICIENT_STOCK", "Insufficient stock to reacquire reservation");
            }

            const attemptCount = await db.collection("payment_attempts").countDocuments({ orderId: orderObjectId });
            const providerOrder = await razorpayClient.createOrder({
                amount: order.totalMinor,
                currency: order.checkoutCurrency,
                receipt: order.orderNumber,
                notes: { orderId: String(order._id) }
            });

            const attemptDoc = {
                _id: new ObjectId(),
                orderId: order._id,
                attemptNumber: attemptCount + 1,
                idempotencyKey: key,
                provider: "razorpay",
                providerOrderId: providerOrder.id,
                status: "created",
                amountMinor: order.totalMinor,
                currency: order.checkoutCurrency,
                providerEventIds: [],
                createdAt: currentNow
            };
            await db.collection("payment_attempts").insertOne(attemptDoc);

            return {
                replayed: false,
                paymentAttempt: attemptDoc,
                razorpayOrder: {
                    id: providerOrder.id,
                    amount: order.totalMinor,
                    currency: order.checkoutCurrency,
                    keyId: razorpayClient.keyId
                }
            };
        },

        async verifyPayment(buyerId, { orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
            if (!orderId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
                throw new PaymentError(400, "INVALID_PAYMENT_PAYLOAD", "Missing Razorpay verification fields");
            }
            const valid = razorpayClient.verifyPaymentSignature({
                orderId: razorpayOrderId,
                paymentId: razorpayPaymentId,
                signature: razorpaySignature
            });
            if (!valid) {
                throw new PaymentError(400, "INVALID_SIGNATURE", "Invalid Razorpay payment signature");
            }

            const db = await getDb();
            const buyerObjectId = toObjectId(buyerId, "buyerId");
            const orderObjectId = toObjectId(orderId, "orderId");
            const order = await db.collection("orders").findOne({ _id: orderObjectId, buyerId: buyerObjectId });
            if (!order) {
                throw new PaymentError(404, "ORDER_NOT_FOUND", "Order not found");
            }

            const attempt = await db.collection("payment_attempts").findOne({
                orderId: orderObjectId,
                providerOrderId: razorpayOrderId
            });
            if (!attempt) {
                throw new PaymentError(404, "PAYMENT_ATTEMPT_NOT_FOUND", "Payment attempt not found");
            }

            return confirmOrRefundPaidOrder({
                db,
                order,
                attempt,
                providerPaymentId: razorpayPaymentId,
                currentNow: now()
            });
        },

        async handleWebhook({ rawBody, signature, eventId: headerEventId }) {
            const valid = razorpayClient.verifyWebhookSignature({ rawBody, signature });
            if (!valid) {
                throw new PaymentError(400, "INVALID_WEBHOOK_SIGNATURE", "Invalid Razorpay webhook signature");
            }
            const payloadText = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody);
            const event = JSON.parse(payloadText);
            const eventName = event.event;
            const paymentEntity = event?.payload?.payment?.entity;
            const refundEntity = event?.payload?.refund?.entity;
            const eventId = headerEventId || event.id || `${eventName}:${paymentEntity?.id || refundEntity?.id || "unknown"}`;

            const db = await getDb();
            const currentNow = now();

            if (eventName === "payment.captured" || eventName === "order.paid") {
                const providerOrderId = paymentEntity?.order_id;
                const providerPaymentId = paymentEntity?.id;
                const attempt = await db.collection("payment_attempts").findOne({ providerOrderId });
                if (!attempt) return { ignored: true, reason: "attempt_not_found" };
                if ((attempt.providerEventIds || []).includes(eventId)) {
                    return { deduplicated: true };
                }
                const order = await db.collection("orders").findOne({ _id: attempt.orderId });
                if (!order) return { ignored: true, reason: "order_not_found" };
                return confirmOrRefundPaidOrder({
                    db,
                    order,
                    attempt,
                    providerPaymentId,
                    eventId,
                    currentNow
                });
            }

            if (eventName === "payment.failed") {
                const providerOrderId = paymentEntity?.order_id;
                const attempt = await db.collection("payment_attempts").findOne({ providerOrderId });
                if (!attempt) return { ignored: true, reason: "attempt_not_found" };
                if ((attempt.providerEventIds || []).includes(eventId)) {
                    return { deduplicated: true };
                }
                await db.collection("payment_attempts").updateOne(
                    { _id: attempt._id },
                    {
                        $set: { status: "failed", failureCode: paymentEntity?.error_code || "payment_failed", updatedAt: currentNow },
                        $addToSet: { providerEventIds: eventId }
                    }
                );
                await db.collection("orders").updateOne(
                    { _id: attempt.orderId, paymentStatus: "pending" },
                    { $set: { paymentStatus: "failed", updatedAt: currentNow } }
                );
                return { handled: true, event: eventName };
            }

            if (eventName === "refund.processed" || eventName === "refund.failed") {
                const providerRefundId = refundEntity?.id;
                const refund = await db.collection("refunds").findOne({ providerRefundId });
                if (!refund) return { ignored: true, reason: "refund_not_found" };
                if ((refund.providerEventIds || []).includes(eventId)) {
                    return { deduplicated: true };
                }
                const nextStatus = eventName === "refund.processed" ? "success" : "failed";
                await db.collection("refunds").updateOne(
                    { _id: refund._id },
                    {
                        $set: { status: nextStatus, ...(nextStatus === "success" ? { confirmedAt: currentNow } : {}) },
                        $addToSet: { providerEventIds: eventId }
                    }
                );
                return { handled: true, event: eventName };
            }

            return { ignored: true, reason: "unhandled_event" };
        }
    };
}
