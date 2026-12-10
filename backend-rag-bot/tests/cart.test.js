import assert from "node:assert/strict";
import express from "express";
import { ObjectId } from "mongodb";
import { after, before, test } from "node:test";
import { createBuyerCartRoutes } from "../src/features/cart/cartRoutes.js";
import { createCartService, CartError } from "../src/features/cart/cartService.js";
import { ACCESS_COOKIE } from "../src/features/auth/authTokens.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

const ids = {
    buyer: new ObjectId(), otherBuyer: new ObjectId(), sellerUser: new ObjectId(), seller: new ObjectId(),
    otherSellerUser: new ObjectId(), otherSeller: new ObjectId(), product: new ObjectId(), otherProduct: new ObjectId(),
    variant: new ObjectId(), otherVariant: new ObjectId()
};
const db = createMemoryAuthDatabase();
const timestamp = new Date("2026-01-01T00:00:00.000Z");
const sellerProfile = (sellerId, userId, companyName) => ({ _id: sellerId, userId, companyName, verificationStatus: "approved" });
const product = (productId, sellerId, title) => ({ _id: productId, sellerId, title, status: "published", approvalStatus: "approved", images: [] });
const variant = (variantId, productId, sellerId, currency, priceMinor, sellerDiscountMinor = 0) => ({
    _id: variantId, productId, sellerId, status: "active", listingCurrency: currency, sku: `SKU-${String(variantId).slice(-4)}`, name: "Standard", priceMinor, sellerDiscountMinor
});

db.collection("users").insertOne({ _id: ids.sellerUser, emailNormalized: "seller1@example.test", status: "active" });
db.collection("users").insertOne({ _id: ids.otherSellerUser, emailNormalized: "seller2@example.test", status: "active" });
db.collection("seller_profiles").insertOne(sellerProfile(ids.seller, ids.sellerUser, "Green Seller"));
db.collection("seller_profiles").insertOne(sellerProfile(ids.otherSeller, ids.otherSellerUser, "Blue Seller"));
db.collection("products").insertOne(product(ids.product, ids.seller, "Oat Bar"));
db.collection("products").insertOne(product(ids.otherProduct, ids.otherSeller, "Tea Pack"));
db.collection("product_variants").insertOne(variant(ids.variant, ids.product, ids.seller, "INR", 1200, 200));
db.collection("product_variants").insertOne(variant(ids.otherVariant, ids.otherProduct, ids.otherSeller, "USD", 2500));
db.collection("inventory_batches").insertOne({ _id: new ObjectId(), sellerId: ids.seller, variantId: ids.variant, lotCode: "LOT-A", status: "active", availableQuantity: 6, reservedQuantity: 4 });
db.collection("inventory_batches").insertOne({ _id: new ObjectId(), sellerId: ids.seller, variantId: ids.variant, lotCode: "LOT-EXPIRED", status: "active", availableQuantity: 100, reservedQuantity: 0, expiryDate: new Date("2025-12-31T00:00:00.000Z") });
db.collection("inventory_batches").insertOne({ _id: new ObjectId(), sellerId: ids.seller, variantId: ids.variant, lotCode: "LOT-QUARANTINED", status: "quarantined", availableQuantity: 100, reservedQuantity: 0 });
db.collection("inventory_batches").insertOne({ _id: new ObjectId(), sellerId: ids.otherSeller, variantId: ids.otherVariant, lotCode: "LOT-B", status: "active", availableQuantity: 20, reservedQuantity: 0 });
db.collection("inventory_batches").insertOne({ _id: new ObjectId(), sellerId: ids.otherSeller, variantId: ids.variant, lotCode: "LOT-WRONG-SELLER", status: "active", availableQuantity: 1000, reservedQuantity: 0 });

const service = createCartService({ getDb: async () => db, now: () => timestamp });

test("creates and retrieves an empty buyer cart", async () => {
    const cart = await service.getCart(String(ids.buyer));
    assert.equal(cart.items.length, 0);
    assert.deepEqual(cart.currencySubtotals, {});
    assert.equal(cart.version, 0);
});

test("adds authoritative discounted pricing and groups multi-seller totals by currency", async () => {
    const cart = await service.addItem(String(ids.buyer), {
        productId: String(ids.product), variantId: String(ids.variant), quantity: 2,
        sellerId: String(ids.otherSeller), priceMinor: 1, currency: "USD"
    });
    assert.equal(cart.items[0].currentPricing.originalPriceMinor, 1200);
    assert.equal(cart.items[0].currentPricing.discountMinor, 200);
    assert.equal(cart.items[0].currentPricing.effectivePriceMinor, 1000);
    assert.equal(cart.items[0].currentPricing.lineTotalMinor, 2000);
    assert.equal(cart.items[0].sellerId, String(ids.seller));
    await service.addItem(String(ids.buyer), { productId: String(ids.otherProduct), variantId: String(ids.otherVariant), quantity: 1 });
    const mixed = await service.getCart(String(ids.buyer));
    assert.deepEqual(mixed.currencySubtotals, { INR: 2000, USD: 2500 });
    assert.equal(mixed.items.length, 2);
});

test("rejects unavailable catalog entities and quantities above active unexpired stock", async () => {
    await assert.rejects(() => service.addItem(String(ids.buyer), { productId: String(ids.product), variantId: String(ids.variant), quantity: 7 }),
        (error) => error instanceof CartError && error.code === "INSUFFICIENT_STOCK");
    await assert.rejects(() => service.addItem(String(ids.buyer), { productId: String(ids.otherProduct), variantId: String(ids.variant), quantity: 1 }),
        (error) => error instanceof CartError && error.code === "VARIANT_UNAVAILABLE");
    await assert.rejects(() => service.addItem(String(ids.buyer), { productId: "bad-id", variantId: String(ids.variant), quantity: 1 }),
        (error) => error instanceof CartError && error.code === "INVALID_INPUT");
    await assert.rejects(() => service.addItem(String(ids.buyer), { productId: String(ids.product), variantId: String(ids.variant), quantity: -1 }),
        (error) => error instanceof CartError && error.code === "INVALID_QUANTITY");
    await db.collection("products").updateOne({ _id: ids.product }, { $set: { status: "pending_approval" } });
    await assert.rejects(() => service.addItem(String(ids.otherBuyer), { productId: String(ids.product), variantId: String(ids.variant), quantity: 1 }),
        (error) => error instanceof CartError && error.code === "PRODUCT_UNAVAILABLE");
    await db.collection("products").updateOne({ _id: ids.product }, { $set: { status: "published" } });
});

test("keeps newly unavailable cart lines visible instead of failing or deleting them", async () => {
    const buyer = new ObjectId();
    await service.addItem(String(buyer), { productId: String(ids.otherProduct), variantId: String(ids.otherVariant), quantity: 1 });
    await db.collection("seller_profiles").updateOne({ _id: ids.otherSeller }, { $set: { verificationStatus: "suspended" } });
    const cart = await service.getCart(String(buyer));
    assert.equal(cart.items.length, 1);
    assert.equal(cart.items[0].availabilityStatus, "seller_unavailable");
    assert.equal(cart.items[0].currentPricing, null);
    assert.deepEqual(cart.currencySubtotals, {});
    await db.collection("seller_profiles").updateOne({ _id: ids.otherSeller }, { $set: { verificationStatus: "approved" } });
});

test("detects increases, decreases, currency changes and requires current-price acknowledgment", async () => {
    const cart = await service.addItem(String(ids.otherBuyer), { productId: String(ids.product), variantId: String(ids.variant), quantity: 1 });
    const itemId = cart.items[0].itemId;
    await db.collection("product_variants").updateOne({ _id: ids.variant }, { $set: { priceMinor: 1500 } });
    let current = await service.getCart(String(ids.otherBuyer));
    assert.equal(current.items[0].priceChanged, true);
    assert.equal(current.items[0].priceChangeType, "increased");
    await assert.rejects(() => service.updateItem(String(ids.otherBuyer), itemId, {
        acknowledgePriceChange: true, expectedCurrentPriceMinor: 1400, expectedCurrentCurrency: "INR"
    }), (error) => error instanceof CartError && error.status === 409);
    await db.collection("inventory_batches").updateOne({ lotCode: "LOT-A" }, { $set: { availableQuantity: 0 } });
    current = await service.updateItem(String(ids.otherBuyer), itemId, {
        acknowledgePriceChange: true, expectedCurrentPriceMinor: 1300, expectedCurrentCurrency: "INR"
    });
    assert.equal(current.items[0].priceChanged, false);
    assert.equal(current.items[0].snapshotUnitPriceMinor, 1300);
    await db.collection("inventory_batches").updateOne({ lotCode: "LOT-A" }, { $set: { availableQuantity: 6 } });
    await db.collection("product_variants").updateOne({ _id: ids.variant }, { $set: { priceMinor: 1100 } });
    current = await service.getCart(String(ids.otherBuyer));
    assert.equal(current.items[0].priceChangeType, "decreased");
    await db.collection("product_variants").updateOne({ _id: ids.variant }, { $set: { listingCurrency: "EUR" } });
    current = await service.getCart(String(ids.otherBuyer));
    assert.equal(current.items[0].priceChangeType, "currency_changed");
    assert.equal(current.currencySubtotals.EUR, 900);
    await db.collection("product_variants").updateOne({ _id: ids.variant }, { $set: { priceMinor: 1200, listingCurrency: "INR" } });
});

test("quantity updates, removal and clearing preserve inventory quantities", async () => {
    await service.clearCart(String(ids.otherBuyer));
    const cart = await service.addItem(String(ids.otherBuyer), { productId: String(ids.product), variantId: String(ids.variant), quantity: 1 });
    const itemId = cart.items[0].itemId;
    await assert.rejects(() => service.updateItem(String(ids.otherBuyer), itemId, { quantity: 0 }),
        (error) => error instanceof CartError && error.code === "INVALID_QUANTITY");
    const updated = await service.updateItem(String(ids.otherBuyer), itemId, { quantity: 3 });
    assert.equal(updated.items[0].quantity, 3);
    assert.equal(db.stores.get("inventory_batches").find((batch) => batch.variantId.equals(ids.variant)).availableQuantity, 6);
    assert.equal(db.stores.get("inventory_batches").find((batch) => batch.variantId.equals(ids.variant)).reservedQuantity, 4);
    assert.equal(db.stores.get("inventory_reservations"), undefined);
    const removed = await service.removeItem(String(ids.otherBuyer), itemId);
    assert.equal(removed.items.length, 0);
    await service.addItem(String(ids.otherBuyer), { productId: String(ids.product), variantId: String(ids.variant), quantity: 1 });
    assert.equal((await service.clearCart(String(ids.otherBuyer))).items.length, 0);
});

test("merges concurrent duplicate variant additions without duplicate lines", async () => {
    await Promise.all([
        service.addItem(String(ids.otherBuyer), { productId: String(ids.otherProduct), variantId: String(ids.otherVariant), quantity: 2 }),
        service.addItem(String(ids.otherBuyer), { productId: String(ids.otherProduct), variantId: String(ids.otherVariant), quantity: 3 })
    ]);
    const cart = await service.getCart(String(ids.otherBuyer));
    assert.equal(cart.items.filter((item) => item.variantId === String(ids.otherVariant)).length, 1);
    assert.equal(cart.items.find((item) => item.variantId === String(ids.otherVariant)).quantity, 5);
});

let server;
let baseUrl;
before(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/cart", createBuyerCartRoutes({
        getDb: async () => db,
        allowedOrigin: "http://localhost:5173",
        authService: { authenticate: async (token) => token === "buyer-token"
            ? { user: { id: String(ids.buyer), roles: ["BUYER"] } }
            : token === "seller-token" ? { user: { id: String(ids.sellerUser), roles: ["SELLER"] } } : null }
    }));
    app.use((error, _req, res, _next) => res.status(error.status || 500).json({ code: error.code, detail: error.message }));
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise((resolve) => server.close(resolve)); });

test("cart endpoints require buyer auth, enforce role, origin, and CSRF", async () => {
    const missingAuth = await fetch(`${baseUrl}/api/cart`);
    assert.equal(missingAuth.status, 401);
    const wrongRole = await fetch(`${baseUrl}/api/cart`, { headers: { Cookie: `${ACCESS_COOKIE}=seller-token` } });
    assert.equal(wrongRole.status, 403);
    const noCsrf = await fetch(`${baseUrl}/api/cart`, {
        method: "DELETE", headers: { Cookie: `${ACCESS_COOKIE}=buyer-token`, Origin: "http://localhost:5173" }
    });
    assert.equal(noCsrf.status, 403);
    const badOrigin = await fetch(`${baseUrl}/api/cart`, {
        method: "DELETE", headers: { Cookie: `${ACCESS_COOKIE}=buyer-token; nc_csrf=test`, "X-CSRF-Token": "test", Origin: "http://attacker.example" }
    });
    assert.equal(badOrigin.status, 403);
});

test("cart routes derive the buyer identity from the authenticated session", async () => {
    const response = await fetch(`${baseUrl}/api/cart/items`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: `${ACCESS_COOKIE}=buyer-token; nc_csrf=csrf-value`,
            "X-CSRF-Token": "csrf-value",
            Origin: "http://localhost:5173"
        },
        body: JSON.stringify({
            buyerId: String(ids.otherBuyer), sellerId: String(ids.otherSeller), productId: String(ids.otherProduct),
            variantId: String(ids.otherVariant), quantity: 1, priceMinor: 1, currency: "BAD"
        })
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(body.cart.items.some((item) => item.variantId === String(ids.otherVariant)));
    assert.equal(body.cart.items.find((item) => item.variantId === String(ids.otherVariant)).sellerId, String(ids.otherSeller));
    assert.notEqual(body.cart.cartId, (await service.getCart(String(ids.otherBuyer))).cartId);
});
