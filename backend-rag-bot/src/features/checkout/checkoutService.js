import { randomUUID } from "node:crypto";
import { Decimal128, ObjectId } from "mongodb";
import { CartError, getEligibleCartVariant } from "../cart/cartService.js";
import { createInventoryService } from "../inventory/inventoryService.js";

export class CheckoutError extends Error {
    constructor(status, message, code = "CHECKOUT_ERROR") {
        super(message);
        this.name = "CheckoutError";
        this.status = status;
        this.code = code;
    }
}

function id(value, label) {
    if (!ObjectId.isValid(value)) throw new CheckoutError(400, `${label} is invalid.`, "INVALID_INPUT");
    return new ObjectId(value);
}

function address(input) {
    const text = (value, label, min = 1, max = 160) => {
        if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) throw new CheckoutError(400, `${label} is invalid.`, "INVALID_ADDRESS");
        return value.trim();
    };
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new CheckoutError(400, "A checkout address is required.", "INVALID_ADDRESS");
    const addressLines = input.addressLines;
    if (!Array.isArray(addressLines) || addressLines.length < 1 || addressLines.length > 3) throw new CheckoutError(400, "addressLines must contain one to three lines.", "INVALID_ADDRESS");
    const countryCode = text(input.countryCode, "countryCode", 2, 2).toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) throw new CheckoutError(400, "countryCode must be a two-letter country code.", "INVALID_ADDRESS");
    const phone = text(input.phone, "phone", 5, 30);
    if (!/^[+0-9().\s-]+$/.test(phone)) throw new CheckoutError(400, "phone contains unsupported characters.", "INVALID_ADDRESS");
    return {
        recipientName: text(input.recipientName, "recipientName", 2, 120),
        phone,
        addressLines: addressLines.map((line, index) => text(line, `addressLines[${index}]`, 2, 160)),
        locality: text(input.locality, "locality", 1, 100),
        region: typeof input.region === "string" ? input.region.trim().slice(0, 100) : "",
        postalCode: typeof input.postalCode === "string" ? input.postalCode.trim().slice(0, 32) : "",
        countryCode
    };
}

function currencyCode(value) {
    if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) throw new CheckoutError(400, "checkoutCurrency must be a three-letter currency code.", "INVALID_CURRENCY");
    try { new Intl.NumberFormat("en", { style: "currency", currency: value }); }
    catch { throw new CheckoutError(400, "checkoutCurrency is not supported.", "INVALID_CURRENCY"); }
    return value;
}

function rateParts(value) {
    const rate = typeof value === "number" ? String(value) : value;
    const match = typeof rate === "string" && /^(\d{1,10})(?:\.(\d{1,12}))?$/.exec(rate);
    if (!match) throw new CheckoutError(503, "A valid exchange-rate quote is unavailable.", "FX_UNAVAILABLE");
    const denominator = 10n ** BigInt(match[2]?.length || 0);
    const numerator = BigInt(match[1]) * denominator + BigInt(match[2] || "0");
    if (numerator <= 0n) throw new CheckoutError(503, "A valid exchange-rate quote is unavailable.", "FX_UNAVAILABLE");
    return { numerator, denominator, rate };
}

function currencyScale(currency) {
    const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
    return 10n ** BigInt(digits);
}

function convertMinor(amountMinor, sourceCurrency, targetCurrency, quote) {
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new CheckoutError(409, "Order price exceeds the supported range.", "PRICE_OUT_OF_RANGE");
    const { numerator, denominator } = rateParts(quote.rate);
    const top = BigInt(amountMinor) * numerator * currencyScale(targetCurrency);
    const bottom = denominator * currencyScale(sourceCurrency);
    const rounded = (2n * top + bottom) / (2n * bottom);
    const result = Number(rounded);
    if (!Number.isSafeInteger(result)) throw new CheckoutError(409, "Converted order price exceeds the supported range.", "PRICE_OUT_OF_RANGE");
    return result;
}

function serializeOrder(order) {
    return {
        id: String(order._id), orderNumber: order.orderNumber, status: order.status, paymentStatus: order.paymentStatus,
        checkoutCurrency: order.checkoutCurrency, subtotalMinor: order.subtotalMinor, totalMinor: order.totalMinor,
        reservationExpiresAt: order.reservationExpiresAt,
        items: order.items.map((item) => ({
            orderItemId: String(item.orderItemId), productId: String(item.productId), variantId: String(item.variantId),
            sellerId: String(item.sellerId), title: item.titleSnapshot, sku: item.skuSnapshot, quantity: item.quantity,
            unitPriceMinor: item.buyerUnitPriceMinor, lineTotalMinor: item.itemTotalMinor, currency: order.checkoutCurrency, status: item.status
        })),
        fxQuotes: (order.fxQuotes || []).map((quote) => ({ ...quote, rate: quote.rate.toString() })),
        createdAt: order.createdAt
    };
}

async function runTransaction(db, operation, injected) {
    if (injected) return injected(db, operation);
    if (!db.client || typeof db.client.startSession !== "function") throw new CheckoutError(503, "Checkout requires MongoDB replica-set transactions.", "TRANSACTIONS_REQUIRED");
    const session = db.client.startSession();
    try {
        let result;
        await session.withTransaction(async () => { result = await operation(session); });
        return result;
    } finally { await session.endSession(); }
}

export function createCheckoutService({ getDb, quoteFx, reservationMinutes = 15, now = () => new Date(), runInTransaction: injectedTransaction } = {}) {
    const inventory = createInventoryService({ getDb, now });

    async function getDbOrFail() {
        if (typeof getDb !== "function") throw new CheckoutError(503, "Checkout is temporarily unavailable.", "CHECKOUT_UNAVAILABLE");
        return getDb();
    }

    async function quotesForCart(db, buyerId, targetCurrency) {
        const cart = await db.collection("carts").findOne({ buyerId });
        if (!cart?.items?.length) throw new CheckoutError(409, "Your cart is empty.", "EMPTY_CART");
        const sourceCurrencies = new Set();
        for (const item of cart.items) {
            if (!ObjectId.isValid(item.variantId)) throw new CheckoutError(409, "A cart item is invalid. Remove it and try again.", "INVALID_CART");
            const variant = await db.collection("product_variants").findOne({ _id: new ObjectId(item.variantId), status: "active" });
            if (variant?.listingCurrency) sourceCurrencies.add(variant.listingCurrency);
        }
        const quotes = new Map();
        for (const sourceCurrency of sourceCurrencies) {
            let raw;
            if (sourceCurrency === targetCurrency) raw = { rate: "1", provider: "identity" };
            else if (quoteFx) raw = await quoteFx({ sourceCurrency, targetCurrency });
            else throw new CheckoutError(503, `Currency conversion from ${sourceCurrency} to ${targetCurrency} is not configured.`, "FX_UNAVAILABLE");
            const parsed = rateParts(raw?.rate);
            const quotedAt = raw.quotedAt ? new Date(raw.quotedAt) : now();
            const expiresAt = raw.expiresAt ? new Date(raw.expiresAt) : new Date(quotedAt.getTime() + reservationMinutes * 60_000);
            if (!Number.isFinite(quotedAt.getTime()) || !Number.isFinite(expiresAt.getTime()) || expiresAt <= now()
                || typeof raw.provider !== "string" || raw.provider.length < 1 || raw.provider.length > 100) {
                throw new CheckoutError(503, "An expired or invalid exchange-rate quote was returned.", "FX_UNAVAILABLE");
            }
            quotes.set(sourceCurrency, { sourceCurrency, targetCurrency, rate: parsed.rate, quotedAt, expiresAt, provider: raw.provider });
        }
        return quotes;
    }

    async function completeCheckout(buyerIdValue, input, idempotencyKey) {
        const buyerId = id(buyerIdValue, "buyerId");
        if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) throw new CheckoutError(400, "Idempotency-Key must be 8 to 128 safe characters.", "INVALID_IDEMPOTENCY_KEY");
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new CheckoutError(400, "Checkout details are required.", "INVALID_INPUT");
        const targetCurrency = currencyCode(input.checkoutCurrency);
        const checkoutAddress = address(input.address);
        const db = await getDbOrFail();
        const existing = await db.collection("orders").findOne({ buyerId, idempotencyKey });
        if (existing) return { replayed: true, order: serializeOrder(existing) };
        // FX calls happen before the transaction; all catalog and stock checks are repeated inside it.
        const quotes = await quotesForCart(db, buyerId, targetCurrency);
        const expiresAt = new Date(now().getTime() + reservationMinutes * 60_000);
        const reservationKey = `${buyerId}:${idempotencyKey}`;

        try {
            let replayed = false;
            const order = await runTransaction(db, async (session) => {
                const options = session ? { session } : undefined;
                const duplicate = await db.collection("orders").findOne({ buyerId, idempotencyKey }, options);
                if (duplicate) { replayed = true; return duplicate; }
                const cart = await db.collection("carts").findOne({ buyerId }, options);
                if (!cart?.items?.length) throw new CheckoutError(409, "Your cart is empty.", "EMPTY_CART");
                const orderId = new ObjectId();
                const lines = [];
                const demands = new Map();
                let subtotalMinor = 0;
                for (const cartItem of cart.items) {
                    const details = await getEligibleCartVariant(db, cartItem.productId, cartItem.variantId, session);
                    if (cartItem.snapshotUnitPriceMinor !== details.pricing.effectivePriceMinor || cartItem.snapshotCurrency !== details.pricing.currency) {
                        throw new CheckoutError(409, "A product price changed. Review and acknowledge it in your cart.", "PRICE_CHANGED");
                    }
                    const quote = quotes.get(details.pricing.currency);
                    if (!quote || quote.expiresAt <= now()) throw new CheckoutError(409, "The exchange-rate quote expired. Retry checkout.", "FX_QUOTE_EXPIRED");
                    const buyerUnitPriceMinor = convertMinor(details.pricing.effectivePriceMinor, details.pricing.currency, targetCurrency, quote);
                    const itemTotalMinor = buyerUnitPriceMinor * cartItem.quantity;
                    if (!Number.isSafeInteger(itemTotalMinor)) throw new CheckoutError(409, "Order price exceeds the supported range.", "PRICE_OUT_OF_RANGE");
                    const orderItemId = new ObjectId();
                    const item = {
                        orderItemId, productId: details.product._id, variantId: details.variant._id, sellerId: details.variant.sellerId,
                        quantity: cartItem.quantity, sellerCurrency: details.pricing.currency, buyerCurrency: targetCurrency,
                        taxCurrency: targetCurrency, itemTotalCurrency: targetCurrency,
                        sellerUnitPriceMinor: details.pricing.originalPriceMinor, sellerFundedDiscountMinor: details.pricing.discountMinor,
                        buyerUnitPriceMinor, platformFundedDiscountMinor: 0, taxMinor: 0, itemTotalMinor,
                        status: "pending_payment", stockAllocations: [], titleSnapshot: details.product.title, skuSnapshot: details.variant.sku
                    };
                    lines.push(item);
                    subtotalMinor += itemTotalMinor;
                    if (!Number.isSafeInteger(subtotalMinor)) throw new CheckoutError(409, "Order total exceeds the supported range.", "PRICE_OUT_OF_RANGE");
                    let components;
                    if (details.product.productType === "combo") {
                        if (!Array.isArray(details.product.comboComponents) || details.product.comboComponents.length === 0) throw new CheckoutError(409, "This combo product has no valid stock components.", "INVALID_COMBO");
                        components = [];
                        for (const component of details.product.comboComponents) {
                            if (!Number.isSafeInteger(component.quantity) || component.quantity < 1) throw new CheckoutError(409, "This combo product has invalid stock components.", "INVALID_COMBO");
                            const componentDetails = await getEligibleCartVariant(db, null, component.productVariantId, session);
                            if (!componentDetails.variant.sellerId.equals(details.variant.sellerId)) throw new CheckoutError(409, "Combo components must belong to the same seller.", "INVALID_COMBO");
                            components.push({ variantId: componentDetails.variant._id, quantity: component.quantity * cartItem.quantity });
                        }
                    } else components = [{ variantId: details.variant._id, quantity: cartItem.quantity }];
                    for (const component of components) {
                        const key = `${details.variant.sellerId}:${component.variantId}`;
                        const demand = demands.get(key) || { sellerId: details.variant.sellerId, variantId: component.variantId, quantity: 0, lines: [] };
                        demand.quantity += component.quantity;
                        demand.lines.push({ orderItemId, quantity: component.quantity });
                        demands.set(key, demand);
                    }
                }

                const batchUpdates = new Map();
                const reservationAllocations = [];
                for (const demand of demands.values()) {
                    const planned = await inventory.planReservation(db, demand.sellerId, demand.variantId, demand.quantity, session);
                    let planIndex = 0;
                    let remainingInPlan = planned[0]?.quantity || 0;
                    for (const lineDemand of demand.lines) {
                        let remainingForLine = lineDemand.quantity;
                        while (remainingForLine > 0) {
                            const batchPlan = planned[planIndex];
                            if (!batchPlan) throw new CheckoutError(409, "Available inventory is insufficient.", "INSUFFICIENT_STOCK");
                            const allocated = Math.min(remainingForLine, remainingInPlan);
                            const update = batchUpdates.get(String(batchPlan.batchId)) || { ...batchPlan, quantity: 0 };
                            update.quantity += allocated;
                            batchUpdates.set(String(batchPlan.batchId), update);
                            const allocation = { orderItemId: lineDemand.orderItemId, sellerId: demand.sellerId, variantId: demand.variantId, batchId: batchPlan.batchId, quantity: allocated };
                            reservationAllocations.push(allocation);
                            lines.find((line) => line.orderItemId.equals(lineDemand.orderItemId)).stockAllocations.push(allocation);
                            remainingForLine -= allocated;
                            remainingInPlan -= allocated;
                            if (remainingInPlan === 0) {
                                planIndex += 1;
                                remainingInPlan = planned[planIndex]?.quantity || 0;
                            }
                        }
                    }
                }

                const timestamp = now();
                const order = {
                    _id: orderId,
                    orderNumber: `NC-${randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`,
                    buyerId, idempotencyKey, cartVersion: cart.version || 0,
                    status: "pending_payment", paymentStatus: "pending", checkoutCurrency: targetCurrency,
                    fxQuotes: [...quotes.values()].map((quote) => ({ ...quote, rate: Decimal128.fromString(quote.rate) })),
                    addressSnapshot: checkoutAddress, items: lines, subtotalMinor, taxMinor: 0, totalMinor: subtotalMinor,
                    reservationId: null, reservationExpiresAt: expiresAt, createdAt: timestamp, updatedAt: timestamp
                };
                const reservation = {
                    buyerId, orderId, idempotencyKey: reservationKey, status: "active", expiresAt,
                    allocations: reservationAllocations, createdAt: timestamp, updatedAt: timestamp
                };
                order.reservationId = (await db.collection("inventory_reservations").insertOne(reservation, options)).insertedId;
                await inventory.reserveAllocations(db, [...batchUpdates.values()], session);
                await db.collection("orders").insertOne(order, options);
                const cartFilter = cart.version === undefined
                    ? { _id: cart._id, buyerId, $or: [{ version: { $exists: false } }, { version: 0 }] }
                    : { _id: cart._id, buyerId, version: cart.version };
                const cartUpdate = await db.collection("carts").updateOne(cartFilter, {
                    $set: { items: [], updatedAt: timestamp }, $inc: { version: 1 }
                }, options);
                if (cartUpdate.modifiedCount !== 1) throw new CheckoutError(409, "Your cart changed. Review it and retry checkout.", "CART_CHANGED");
                return order;
            }, injectedTransaction);
            return { replayed, order: serializeOrder(order) };
        } catch (error) {
            if (error?.code === 11000) {
                const duplicate = await db.collection("orders").findOne({ buyerId, idempotencyKey });
                if (duplicate) return { replayed: true, order: serializeOrder(duplicate) };
            }
            if (error instanceof CheckoutError) throw error;
            if (error instanceof CartError) throw new CheckoutError(error.status, error.message, error.code);
            if (error?.name === "InventoryError") throw new CheckoutError(error.status || 409, error.message, error.code || "INVENTORY_ERROR");
            throw error;
        }
    }

    async function releaseReservation(db, reservationId, finalStatus, session) {
        const options = session ? { session } : undefined;
        const reservation = await db.collection("inventory_reservations").findOne({ _id: reservationId, status: "active" }, options);
        if (!reservation) return false;
        if (finalStatus === "expired" && reservation.expiresAt > now()) return false;
        await inventory.releaseAllocations(db, reservation.allocations, session);
        const timestamp = now();
        const changed = await db.collection("inventory_reservations").updateOne({ _id: reservation._id, status: "active" }, {
            $set: { status: finalStatus, releasedAt: timestamp, updatedAt: timestamp }
        }, options);
        if (changed.modifiedCount !== 1) throw new CheckoutError(409, "Reservation changed during release.", "RESERVATION_CONFLICT");
        await db.collection("orders").updateOne({ _id: reservation.orderId, status: "pending_payment" }, {
            $set: { status: "cancelled", updatedAt: timestamp, ...(finalStatus === "expired" ? { reservationExpiredAt: timestamp } : { cancelledAt: timestamp }) }
        }, options);
        return true;
    }

    async function cancelCheckout(buyerIdValue, orderIdValue) {
        const buyerId = id(buyerIdValue, "buyerId");
        let orderId;
        try { orderId = id(orderIdValue, "orderId"); }
        catch { throw new CheckoutError(404, "Checkout was not found.", "CHECKOUT_NOT_FOUND"); }
        const db = await getDbOrFail();
        try {
            const cancelled = await runTransaction(db, async (session) => {
                const order = await db.collection("orders").findOne({ _id: orderId, buyerId, status: "pending_payment" }, session ? { session } : undefined);
                if (!order) throw new CheckoutError(404, "Checkout was not found.", "CHECKOUT_NOT_FOUND");
                await releaseReservation(db, order.reservationId, "released", session);
                return true;
            }, injectedTransaction);
            return { cancelled };
        } catch (error) {
            if (error instanceof CheckoutError) throw error;
            if (error?.name === "InventoryError") throw new CheckoutError(error.status || 409, error.message, error.code || "INVENTORY_ERROR");
            throw error;
        }
    }

    async function getCheckout(buyerIdValue, orderIdValue) {
        const buyerId = id(buyerIdValue, "buyerId");
        let orderId;
        try { orderId = id(orderIdValue, "orderId"); }
        catch { throw new CheckoutError(404, "Checkout was not found.", "CHECKOUT_NOT_FOUND"); }
        const db = await getDbOrFail();
        const order = await db.collection("orders").findOne({ _id: orderId, buyerId });
        if (!order) throw new CheckoutError(404, "Checkout was not found.", "CHECKOUT_NOT_FOUND");
        return serializeOrder(order);
    }

    async function expireDueReservations(limit = 100) {
        if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new TypeError("limit must be 1-500");
        const db = await getDbOrFail();
        const due = await db.collection("inventory_reservations").find({ status: "active", expiresAt: { $lte: now() } })
            .sort({ expiresAt: 1, _id: 1 }).limit(limit).toArray();
        let expired = 0;
        for (const reservation of due) {
            const didExpire = await runTransaction(db, (session) => releaseReservation(db, reservation._id, "expired", session), injectedTransaction);
            if (didExpire) expired += 1;
        }
        return { expired };
    }

    return { completeCheckout, cancelCheckout, getCheckout, expireDueReservations };
}
