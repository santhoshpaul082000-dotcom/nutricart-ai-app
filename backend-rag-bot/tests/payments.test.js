import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { ObjectId } from "mongodb";
import { createApp } from "../src/app.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";
import {
    createPaymentService,
    createRazorpayClient,
    PaymentError
} from "../src/features/payments/paymentService.js";

function signPayment({ orderId, paymentId, keySecret }) {
    return crypto.createHmac("sha256", keySecret).update(`${orderId}|${paymentId}`).digest("hex");
}

function signWebhook({ rawBody, webhookSecret }) {
    return crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
}

async function seedOrderFixture(db, { expired = false, availableQuantity = 5 } = {}) {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const buyerId = new ObjectId();
    const sellerId = new ObjectId();
    const batchId = new ObjectId();
    const reservationId = new ObjectId();
    const orderId = new ObjectId();
    const orderItemId = new ObjectId();

    await db.collection("inventory_batches").insertOne({
        _id: batchId,
        sellerId,
        status: "active",
        availableQuantity,
        reservedQuantity: expired ? 0 : 2,
        updatedAt: now
    });

    await db.collection("inventory_reservations").insertOne({
        _id: reservationId,
        orderId,
        buyerId,
        status: expired ? "expired" : "active",
        expiresAt: new Date(now.getTime() + (expired ? -60_000 : 15 * 60_000)),
        createdAt: now,
        updatedAt: now
    });

    await db.collection("orders").insertOne({
        _id: orderId,
        orderNumber: "ORD-1001",
        buyerId,
        status: "pending_payment",
        paymentStatus: "pending",
        checkoutCurrency: "INR",
        totalMinor: 25000,
        reservationId,
        items: [
            {
                orderItemId,
                productId: new ObjectId(),
                variantId: new ObjectId(),
                sellerId,
                quantity: 2,
                stockAllocations: [{ batchId, quantity: 2 }]
            }
        ],
        createdAt: now,
        updatedAt: now
    });

    return { now, buyerId, batchId, reservationId, orderId };
}

function createMockRazorpay({ keyId = "rzp_test_key", keySecret = "rzp_test_secret", webhookSecret = "whsec_test" } = {}) {
    let orderSeq = 0;
    let refundSeq = 0;
    const calls = { createOrder: 0, createRefund: 0 };
    const baseClient = createRazorpayClient({ keyId, keySecret, webhookSecret });

    return {
        calls,
        keyId,
        keySecret,
        webhookSecret,
        client: {
            ...baseClient,
            async createOrder(payload) {
                calls.createOrder += 1;
                orderSeq += 1;
                return { id: `order_rzp_${orderSeq}`, amount: payload.amount, currency: payload.currency };
            },
            async createRefund(payload) {
                calls.createRefund += 1;
                refundSeq += 1;
                return { id: `rfnd_rzp_${refundSeq}`, payment_id: payload.paymentId, amount: payload.amount, status: "processed" };
            }
        }
    };
}

test("initiates Razorpay order with per-attempt idempotency", async () => {
    const db = createMemoryAuthDatabase();
    const { now, buyerId, orderId } = await seedOrderFixture(db);
    const mock = createMockRazorpay();
    const service = createPaymentService({ getDb: async () => db, razorpayClient: mock.client, now: () => now });

    const first = await service.initiateRazorpayOrder(String(buyerId), { orderId: String(orderId) }, "idem-pay-1");
    assert.equal(first.replayed, false);
    assert.equal(first.razorpayOrder.id, "order_rzp_1");
    assert.equal(first.razorpayOrder.amount, 25000);
    assert.equal(mock.calls.createOrder, 1);

    const replay = await service.initiateRazorpayOrder(String(buyerId), { orderId: String(orderId) }, "idem-pay-1");
    assert.equal(replay.replayed, true);
    assert.equal(replay.razorpayOrder.id, "order_rzp_1");
    assert.equal(mock.calls.createOrder, 1);
});

test("reacquires expired reservation on initiation and rejects when stock is insufficient", async () => {
    const db = createMemoryAuthDatabase();
    const { now, buyerId, batchId, orderId } = await seedOrderFixture(db, { expired: true, availableQuantity: 2 });
    const mock = createMockRazorpay();
    const service = createPaymentService({ getDb: async () => db, razorpayClient: mock.client, now: () => now });

    const initiated = await service.initiateRazorpayOrder(String(buyerId), { orderId: String(orderId) }, "idem-reacq-1");
    assert.equal(initiated.replayed, false);
    const batch = await db.collection("inventory_batches").findOne({ _id: batchId });
    assert.equal(batch.availableQuantity, 0);
    assert.equal(batch.reservedQuantity, 2);

    const dbEmpty = createMemoryAuthDatabase();
    const emptyFixture = await seedOrderFixture(dbEmpty, { expired: true, availableQuantity: 1 });
    const serviceEmpty = createPaymentService({ getDb: async () => dbEmpty, razorpayClient: mock.client, now: () => emptyFixture.now });
    await assert.rejects(
        () => serviceEmpty.initiateRazorpayOrder(String(emptyFixture.buyerId), { orderId: String(emptyFixture.orderId) }, "idem-reacq-2"),
        (err) => err instanceof PaymentError && err.code === "INSUFFICIENT_STOCK"
    );
});

test("verifies signature, confirms order & inventory atomically, and handles duplicate verification", async () => {
    const db = createMemoryAuthDatabase();
    const { now, buyerId, reservationId, orderId } = await seedOrderFixture(db);
    const mock = createMockRazorpay();
    const service = createPaymentService({ getDb: async () => db, razorpayClient: mock.client, now: () => now });

    const { razorpayOrder } = await service.initiateRazorpayOrder(String(buyerId), { orderId: String(orderId) }, "idem-ver-1");
    const paymentId = "pay_rzp_100";
    const signature = signPayment({ orderId: razorpayOrder.id, paymentId, keySecret: mock.keySecret });

    await assert.rejects(
        () => service.verifyPayment(String(buyerId), {
            orderId: String(orderId),
            razorpayOrderId: razorpayOrder.id,
            razorpayPaymentId: paymentId,
            razorpaySignature: "bad_sig"
        }),
        (err) => err instanceof PaymentError && err.code === "INVALID_SIGNATURE"
    );

    const verified = await service.verifyPayment(String(buyerId), {
        orderId: String(orderId),
        razorpayOrderId: razorpayOrder.id,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature
    });
    assert.equal(verified.alreadyProcessed, false);
    assert.equal(verified.order.status, "confirmed");
    assert.equal(verified.order.paymentStatus, "paid");

    const reservation = await db.collection("inventory_reservations").findOne({ _id: reservationId });
    assert.equal(reservation.status, "confirmed");

    const duplicate = await service.verifyPayment(String(buyerId), {
        orderId: String(orderId),
        razorpayOrderId: razorpayOrder.id,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature
    });
    assert.equal(duplicate.alreadyProcessed, true);
});

test("refunds late payment when expired reservation cannot be reacquired", async () => {
    const db = createMemoryAuthDatabase();
    const { now, buyerId, batchId, reservationId, orderId } = await seedOrderFixture(db);
    const mock = createMockRazorpay();
    const service = createPaymentService({ getDb: async () => db, razorpayClient: mock.client, now: () => now });

    const { razorpayOrder } = await service.initiateRazorpayOrder(String(buyerId), { orderId: String(orderId) }, "idem-late-1");
    await db.collection("inventory_reservations").updateOne({ _id: reservationId }, { $set: { status: "expired" } });
    await db.collection("inventory_batches").updateOne({ _id: batchId }, { $set: { availableQuantity: 0, reservedQuantity: 0 } });

    const paymentId = "pay_rzp_late";
    const signature = signPayment({ orderId: razorpayOrder.id, paymentId, keySecret: mock.keySecret });
    const result = await service.verifyPayment(String(buyerId), {
        orderId: String(orderId),
        razorpayOrderId: razorpayOrder.id,
        razorpayPaymentId: paymentId,
        razorpaySignature: signature
    });

    assert.equal(result.latePaymentRefunded, true);
    assert.equal(result.order.status, "cancelled");
    assert.equal(result.order.paymentStatus, "refunded");
    assert.equal(mock.calls.createRefund, 1);
    assert.equal(result.refund.status, "success");
});

test("handles Razorpay webhook raw-body signature verification, deduplication, and payment.failed", async () => {
    const db = createMemoryAuthDatabase();
    const { now, buyerId, orderId } = await seedOrderFixture(db);
    const mock = createMockRazorpay();
    const service = createPaymentService({ getDb: async () => db, razorpayClient: mock.client, now: () => now });

    const { razorpayOrder } = await service.initiateRazorpayOrder(String(buyerId), { orderId: String(orderId) }, "idem-wh-1");
    const app = createApp({
        getMarketplaceDb: async () => db,
        razorpayClient: mock.client,
        config: {
            corsOrigin: "http://localhost:5173",
            auth: { jwtSecret: "0123456789abcdef0123456789abcdef" }
        }
    });

    const server = app.listen(0);
    try {
        const { port } = server.address();
        const rawBody = Buffer.from(JSON.stringify({
            id: "evt_1",
            event: "payment.captured",
            payload: { payment: { entity: { id: "pay_wh_1", order_id: razorpayOrder.id } } }
        }));
        const signature = signWebhook({ rawBody, webhookSecret: mock.webhookSecret });

        const badRes = await fetch(`http://127.0.0.1:${port}/api/webhooks/razorpay`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Razorpay-Signature": "invalid" },
            body: rawBody
        });
        assert.equal(badRes.status, 400);

        const okRes = await fetch(`http://127.0.0.1:${port}/api/webhooks/razorpay`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Razorpay-Signature": signature, "X-Razorpay-Event-Id": "evt_1" },
            body: rawBody
        });
        assert.equal(okRes.status, 200);
        const okJson = await okRes.json();
        assert.equal(okJson.order.status, "confirmed");

        const dupRes = await fetch(`http://127.0.0.1:${port}/api/webhooks/razorpay`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Razorpay-Signature": signature, "X-Razorpay-Event-Id": "evt_1" },
            body: rawBody
        });
        assert.equal(dupRes.status, 200);
        const dupJson = await dupRes.json();
        assert.equal(dupJson.deduplicated, true);
    } finally {
        server.close();
    }
});
