import assert from "node:assert/strict";
import express from "express";
import { ObjectId } from "mongodb";
import { after, before, test } from "node:test";
import { createCheckoutService, CheckoutError } from "../src/features/checkout/checkoutService.js";
import { createBuyerCheckoutRoutes } from "../src/features/checkout/checkoutRoutes.js";
import { ACCESS_COOKIE } from "../src/features/auth/authTokens.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

const address = { recipientName: "Alex Buyer", phone: "+1 555 111 2222", addressLines: ["10 Market Street"], locality: "Toronto", region: "ON", postalCode: "M5V 2T6", countryCode: "CA" };

async function fixture({ stock = 10, quantity = 2, secondSeller = false, nowValue = new Date("2026-05-01T00:00:00Z") } = {}) {
    const db = createMemoryAuthDatabase();
    const buyer = new ObjectId();
    const sellerUser = new ObjectId();
    const seller = new ObjectId();
    const productId = new ObjectId();
    const variantId = new ObjectId();
    await db.collection("users").insertOne({ _id: sellerUser, emailNormalized: "seller@example.test", status: "active" });
    await db.collection("seller_profiles").insertOne({ _id: seller, userId: sellerUser, verificationStatus: "approved", companyName: "Seller" });
    await db.collection("products").insertOne({ _id: productId, sellerId: seller, slug: "seller-product", title: "Protein Bar", status: "published", approvalStatus: "approved", productType: "standard" });
    await db.collection("product_variants").insertOne({ _id: variantId, productId, sellerId: seller, sku: "BAR-1", status: "active", listingCurrency: "INR", priceMinor: 1200, sellerDiscountMinor: 200 });
    await db.collection("inventory_batches").insertOne({ _id: new ObjectId(), sellerId: seller, variantId, lotCode: "LOT-1", availableQuantity: stock, reservedQuantity: 0, receivedQuantity: stock, status: "active", version: 0, createdAt: nowValue });
    const cartItem = { itemId: new ObjectId(), productId, variantId, sellerId: seller, quantity, snapshotUnitPriceMinor: 1000, snapshotCurrency: "INR", addedAt: nowValue };
    const cart = { _id: new ObjectId(), buyerId: buyer, version: 0, items: [cartItem], updatedAt: nowValue };
    await db.collection("carts").insertOne(cart);
    let other = null;
    if (secondSeller) {
        const buyer2 = new ObjectId();
        const user2 = new ObjectId();
        const seller2 = new ObjectId();
        const product2 = new ObjectId();
        const variant2 = new ObjectId();
        await db.collection("users").insertOne({ _id: user2, emailNormalized: "seller2@example.test", status: "active" });
        await db.collection("seller_profiles").insertOne({ _id: seller2, userId: user2, verificationStatus: "approved", companyName: "Seller Two" });
        await db.collection("products").insertOne({ _id: product2, sellerId: seller2, slug: "seller-two-product", title: "Tea", status: "published", approvalStatus: "approved", productType: "standard" });
        await db.collection("product_variants").insertOne({ _id: variant2, productId: product2, sellerId: seller2, sku: "TEA-1", status: "active", listingCurrency: "USD", priceMinor: 500, sellerDiscountMinor: 0 });
        await db.collection("inventory_batches").insertOne({ _id: new ObjectId(), sellerId: seller2, variantId: variant2, lotCode: "LOT-2", availableQuantity: 8, reservedQuantity: 0, receivedQuantity: 8, status: "active", version: 0, createdAt: nowValue });
        cart.items.push({ itemId: new ObjectId(), productId: product2, variantId: variant2, sellerId: seller2, quantity: 1, snapshotUnitPriceMinor: 500, snapshotCurrency: "USD", addedAt: nowValue });
        await db.collection("carts").updateOne({ _id: cart._id }, { $set: { items: cart.items } });
        other = { buyer2, seller2, variant2 };
    }
    return { db, buyer, seller, variantId, cart, other, clock: nowValue };
}

function transactionQueue() {
    let tail = Promise.resolve();
    return async (_db, operation) => {
        let release;
        const previous = tail;
        tail = new Promise((resolve) => { release = resolve; });
        await previous;
        try { return await operation(undefined); }
        finally { release(); }
    };
}

function serviceFor(data, options = {}) {
    return createCheckoutService({
        getDb: async () => data.db,
        now: () => data.clock,
        reservationMinutes: 15,
        runInTransaction: transactionQueue(),
        quoteFx: async ({ sourceCurrency }) => ({ rate: sourceCurrency === "USD" ? "0.9" : "0.01", provider: "test-fx", quotedAt: data.clock, expiresAt: new Date(data.clock.getTime() + 60_000) }),
        ...options
    });
}

const checkoutBody = { checkoutCurrency: "EUR", address };

let server;
let baseUrl;
before(async () => {
    const data = await fixture();
    const app = express();
    app.use(express.json());
    app.use("/api/checkout", createBuyerCheckoutRoutes({
        allowedOrigin: "http://localhost:5173",
        checkoutService: serviceFor(data),
        authService: { authenticate: async (token) => token === "buyer" ? { user: { id: String(data.buyer), roles: ["BUYER"] } }
            : token === "seller" ? { user: { id: String(data.seller), roles: ["SELLER"] } } : null }
    }));
    app.use((error, _req, res, _next) => res.status(error.status || 500).json({ detail: error.message }));
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise((resolve) => server.close(resolve)); });

test("creates one multi-seller order and reserves seller-specific stock with locked quotes", async () => {
    const data = await fixture({ secondSeller: true });
    const service = serviceFor(data);
    const result = await service.completeCheckout(String(data.buyer), checkoutBody, "checkout-key-001");
    assert.equal(result.replayed, false);
    assert.equal(result.order.status, "pending_payment");
    assert.equal(result.order.items.length, 2);
    assert.equal(new Set(result.order.items.map((item) => item.sellerId)).size, 2);
    assert.equal(result.order.fxQuotes.length, 2);
    assert.equal(result.order.currency, undefined);
    assert.equal(data.db.stores.get("inventory_reservations").length, 1);
    assert.equal(data.db.stores.get("inventory_reservations")[0].allocations.length, 2);
    assert.equal(data.db.stores.get("inventory_batches").find((batch) => batch.variantId.equals(data.variantId)).reservedQuantity, 2);
    assert.equal((await data.db.collection("carts").findOne({ buyerId: data.buyer })).items.length, 0);
});

test("idempotent retry returns the same order without reserving stock twice", async () => {
    const data = await fixture();
    const service = serviceFor(data);
    const first = await service.completeCheckout(String(data.buyer), checkoutBody, "checkout-key-002");
    const second = await service.completeCheckout(String(data.buyer), checkoutBody, "checkout-key-002");
    assert.equal(second.replayed, true);
    assert.equal(second.order.id, first.order.id);
    assert.equal(data.db.stores.get("orders").length, 1);
    assert.equal(data.db.stores.get("inventory_batches")[0].availableQuantity, 8);
    assert.equal(data.db.stores.get("inventory_batches")[0].reservedQuantity, 2);
});

test("rejects insufficient stock and price changes without creating a reservation", async () => {
    const low = await fixture({ stock: 1 });
    await assert.rejects(() => serviceFor(low).completeCheckout(String(low.buyer), checkoutBody, "checkout-key-003"),
        (error) => error instanceof CheckoutError && error.code === "INSUFFICIENT_STOCK");
    assert.equal(low.db.stores.get("inventory_batches")[0].availableQuantity, 1);
    assert.equal(low.db.stores.get("inventory_reservations"), undefined);
    const changed = await fixture();
    await changed.db.collection("product_variants").updateOne({ _id: changed.variantId }, { $set: { priceMinor: 1400 } });
    await assert.rejects(() => serviceFor(changed).completeCheckout(String(changed.buyer), checkoutBody, "checkout-key-004"),
        (error) => error instanceof CheckoutError && error.code === "PRICE_CHANGED");
    assert.equal(changed.db.stores.get("inventory_batches")[0].reservedQuantity, 0);
});

test("parallel checkout attempts cannot oversell the same batch", async () => {
    const data = await fixture({ stock: 5, quantity: 4 });
    const buyer2 = new ObjectId();
    const cart = await data.db.collection("carts").findOne({ buyerId: data.buyer });
    await data.db.collection("carts").insertOne({ ...cart, _id: new ObjectId(), buyerId: buyer2, version: 0 });
    const service = serviceFor(data);
    const results = await Promise.allSettled([
        service.completeCheckout(String(data.buyer), checkoutBody, "checkout-key-005"),
        service.completeCheckout(String(buyer2), checkoutBody, "checkout-key-006")
    ]);
    assert.equal(results.filter((entry) => entry.status === "fulfilled").length, 1);
    assert.equal(data.db.stores.get("inventory_batches")[0].availableQuantity, 1);
    assert.equal(data.db.stores.get("inventory_batches")[0].reservedQuantity, 4);
});

test("cancellation and expiry release reserved stock exactly once", async () => {
    const data = await fixture();
    const service = serviceFor(data);
    const created = await service.completeCheckout(String(data.buyer), checkoutBody, "checkout-key-007");
    await service.cancelCheckout(String(data.buyer), created.order.id);
    assert.equal(data.db.stores.get("inventory_batches")[0].availableQuantity, 10);
    assert.equal(data.db.stores.get("inventory_batches")[0].reservedQuantity, 0);
    assert.equal(data.db.stores.get("inventory_reservations")[0].status, "released");

    const expiring = await fixture();
    const expiryService = serviceFor(expiring);
    await expiryService.completeCheckout(String(expiring.buyer), checkoutBody, "checkout-key-008");
    expiring.clock = new Date(expiring.clock.getTime() + 16 * 60_000);
    assert.deepEqual(await expiryService.expireDueReservations(), { expired: 1 });
    assert.equal(expiring.db.stores.get("inventory_batches")[0].availableQuantity, 10);
    assert.equal(expiring.db.stores.get("inventory_batches")[0].reservedQuantity, 0);
    assert.equal(expiring.db.stores.get("inventory_reservations")[0].status, "expired");
    assert.equal(expiring.db.stores.get("orders")[0].status, "cancelled");
});

test("checkout routes require buyer auth and CSRF for mutations", async () => {
    const unauthenticated = await fetch(`${baseUrl}/api/checkout`, { method: "POST" });
    assert.equal(unauthenticated.status, 401);
    const seller = await fetch(`${baseUrl}/api/checkout`, { method: "POST", headers: { Cookie: `${ACCESS_COOKIE}=seller` } });
    assert.equal(seller.status, 403);
    const csrf = await fetch(`${baseUrl}/api/checkout`, {
        method: "POST", headers: { Cookie: `${ACCESS_COOKIE}=buyer`, Origin: "http://localhost:5173", "Content-Type": "application/json" }, body: JSON.stringify(checkoutBody)
    });
    assert.equal(csrf.status, 403);
});
