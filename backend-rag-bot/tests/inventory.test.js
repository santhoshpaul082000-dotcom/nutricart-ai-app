import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

const authConfig = {
    jwtSecret: "inventory-test-signing-secret-long-enough-123456",
    issuer: "nutricart-test",
    audience: "nutricart-test-client",
    accessTokenMinutes: 10,
    refreshTokenDays: 30,
    cookieSecure: false,
    cookieSameSite: "lax",
    rateLimitMax: 100
};
const origin = "http://localhost:5173";
const db = createMemoryAuthDatabase();
const users = {};
const sellers = {};
const variants = {};
const batches = {};
let server;
let baseUrl;

function cookiesFrom(response) {
    return Object.fromEntries(response.headers.getSetCookie().map((value) => {
        const first = value.split(";", 1)[0];
        const separator = first.indexOf("=");
        return [first.slice(0, separator), decodeURIComponent(first.slice(separator + 1))];
    }));
}

function cookieHeader(cookies) {
    return Object.entries(cookies).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("; ");
}

async function call(path, { method = "GET", body, cookies, csrf = true, originHeader = origin } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (originHeader) headers.Origin = originHeader;
    if (cookies) headers.Cookie = cookieHeader(cookies);
    if (csrf && cookies?.nc_csrf && !["GET", "HEAD"].includes(method)) headers["X-CSRF-Token"] = cookies.nc_csrf;
    return fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function register(key, role) {
    const response = await call("/api/auth/register", {
        method: "POST", body: { email: `${key}@inventory.test`, password: "inventory-test-password", displayName: key }
    });
    assert.equal(response.status, 201);
    users[key] = (await response.json()).user;
    if (role === "SELLER") {
        sellers[key] = new ObjectId();
        await db.collection("seller_profiles").insertOne({ _id: sellers[key], userId: new ObjectId(users[key].id), companyName: key, verificationStatus: "approved" });
        await db.collection("users").updateOne({ _id: new ObjectId(users[key].id) }, { $addToSet: { roles: "SELLER" } });
    } else if (role === "STOCKER") {
        await db.collection("users").updateOne({ _id: new ObjectId(users[key].id) }, { $addToSet: { roles: "STOCKER" } });
    }
}

async function login(key) {
    const response = await call("/api/auth/login", {
        method: "POST", body: { email: users[key].email, password: "inventory-test-password" }
    });
    assert.equal(response.status, 200);
    users[key].cookies = cookiesFrom(response);
}

async function createBatch(sellerKey, variantKey, overrides = {}) {
    const response = await call("/api/seller/inventory/batches", {
        method: "POST",
        cookies: users[sellerKey].cookies,
        body: { variantId: variants[variantKey].toString(), lotCode: `LOT-${sellerKey}-${variantKey}`, receivedQuantity: 20, ...overrides }
    });
    assert.equal(response.status, 201, await response.clone().text());
    return (await response.json()).batch;
}

before(async () => {
    const app = createApp({ config: { corsOrigin: origin, auth: authConfig }, authConfig, getMarketplaceDb: async () => db });
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    await register("seller-a", "SELLER");
    await register("seller-b", "SELLER");
    await register("stocker", "STOCKER");
    await login("seller-a");
    await login("seller-b");
    await login("stocker");

    variants.a = new ObjectId();
    variants.b = new ObjectId();
    await db.collection("product_variants").insertOne({ _id: variants.a, sellerId: sellers["seller-a"], sku: "A-1", status: "active" });
    await db.collection("product_variants").insertOne({ _id: variants.b, sellerId: sellers["seller-b"], sku: "B-1", status: "active" });
    batches.a = await createBatch("seller-a", "a", { sellerId: sellers["seller-b"].toString() });
    batches.b = await createBatch("seller-b", "b");
    await db.collection("stocker_assignments").insertOne({
        sellerId: sellers["seller-a"],
        stockerUserId: new ObjectId(users.stocker.id),
        status: "active",
        permissions: ["inventory:read", "inventory:update", "batches:manage"],
        assignedInventoryIds: [new ObjectId(batches.a.id)]
    });
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("sellers create batches using their session seller and only owned active variants", async () => {
    assert.equal(batches.a.sellerId, sellers["seller-a"].toString());
    assert.equal(batches.a.availableQuantity, 20);
    assert.equal(batches.a.receivedQuantity, 20);
    assert.equal(batches.a.reservedQuantity, 0);
    assert.equal(batches.a.version, 0);
    const listing = await call("/api/seller/inventory", { cookies: users["seller-a"].cookies });
    assert.equal((await listing.json()).total, 1);
    const variantsResponse = await call("/api/seller/inventory/variants", { cookies: users["seller-a"].cookies });
    assert.deepEqual((await variantsResponse.json()).variants.map((variant) => variant.id), [variants.a.toString()]);
    const duplicateLot = await call("/api/seller/inventory/batches", {
        method: "POST", cookies: users["seller-a"].cookies,
        body: { variantId: variants.a.toString(), lotCode: `LOT-seller-a-a`, receivedQuantity: 4 }
    });
    assert.equal(duplicateLot.status, 409);
    const foreignVariant = await call("/api/seller/inventory/batches", {
        method: "POST", cookies: users["seller-a"].cookies,
        body: { variantId: variants.b.toString(), lotCode: "FOREIGN", receivedQuantity: 5 }
    });
    assert.equal(foreignVariant.status, 400);
    const invalidQuantity = await call("/api/seller/inventory/batches", {
        method: "POST", cookies: users["seller-a"].cookies,
        body: { variantId: variants.a.toString(), lotCode: "INVALID", receivedQuantity: -1 }
    });
    assert.equal(invalidQuantity.status, 400);
});

test("seller inventory routes isolate tenants and reject mutations without CSRF", async () => {
    assert.equal((await call(`/api/seller/inventory/batches/${batches.a.id}`, { cookies: users["seller-b"].cookies })).status, 404);
    assert.equal((await call("/api/seller/inventory/batches", {
        method: "POST", cookies: users["seller-a"].cookies, csrf: false,
        body: { variantId: variants.a.toString(), lotCode: "NO-CSRF", receivedQuantity: 5 }
    })).status, 403);
    assert.equal((await call(`/api/seller/inventory/batches/${batches.a.id}`, {
        method: "PATCH", cookies: users["seller-a"].cookies, originHeader: "https://untrusted.example",
        body: { expectedVersion: 0, availableDelta: -1, reason: "Count correction" }
    })).status, 403);
});

test("quantity adjustments require reasons, preserve reserved stock, audit changes, and reject stale versions", async () => {
    await db.collection("inventory_batches").updateOne({ _id: new ObjectId(batches.a.id) }, { $set: { reservedQuantity: 3 } });
    const adjustment = await call(`/api/seller/inventory/batches/${batches.a.id}`, {
        method: "PATCH", cookies: users["seller-a"].cookies,
        body: { expectedVersion: 0, availableDelta: -5, reason: "Cycle count correction" }
    });
    assert.equal(adjustment.status, 200, await adjustment.clone().text());
    const updated = (await adjustment.json()).batch;
    assert.equal(updated.availableQuantity, 15);
    assert.equal(updated.reservedQuantity, 3);
    assert.equal(updated.receivedQuantity, 20);
    assert.equal(updated.version, 1);

    const logs = db.stores.get("audit_logs").filter((entry) => entry.targetId === batches.a.id && entry.action === "inventory.quantity.adjusted");
    assert.equal(logs.length, 1);
    assert.equal(logs[0].actorId.toString(), users["seller-a"].id);
    assert.equal(logs[0].metadata.sellerId, sellers["seller-a"].toString());
    assert.equal(logs[0].metadata.reason, "Cycle count correction");
    assert.equal(logs[0].metadata.before.availableQuantity, 20);
    assert.equal(logs[0].metadata.after.availableQuantity, 15);

    const stale = await call(`/api/seller/inventory/batches/${batches.a.id}`, {
        method: "PATCH", cookies: users["seller-a"].cookies,
        body: { expectedVersion: 0, availableDelta: -1, reason: "Stale count" }
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, "STALE_INVENTORY_VERSION");
});

test("quantity adjustment cannot make available stock negative", async () => {
    const current = await call(`/api/seller/inventory/batches/${batches.a.id}`, { cookies: users["seller-a"].cookies });
    const version = (await current.json()).batch.version;
    const response = await call(`/api/seller/inventory/batches/${batches.a.id}`, {
        method: "PATCH", cookies: users["seller-a"].cookies,
        body: { expectedVersion: version, availableDelta: -99, reason: "Invalid count correction" }
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, "INSUFFICIENT_AVAILABLE_QUANTITY");
});

test("concurrent updates with the same version allow exactly one change", async () => {
    const attempts = await Promise.all([1, 2].map((index) => call(`/api/seller/inventory/batches/${batches.b.id}`, {
        method: "PATCH", cookies: users["seller-b"].cookies,
        body: { expectedVersion: 0, availableDelta: 1, reason: `Concurrent correction ${index}` }
    })));
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
    const current = await call(`/api/seller/inventory/batches/${batches.b.id}`, { cookies: users["seller-b"].cookies });
    const { batch } = await current.json();
    assert.equal(batch.availableQuantity, 21);
    assert.equal(batch.version, 1);
});

test("Stocker list, details, and updates remain restricted to explicitly assigned batches and permissions", async () => {
    const list = await call("/api/stocker/inventory", { cookies: users.stocker.cookies });
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).items.map((batch) => batch.id), [batches.a.id]);
    assert.equal((await call(`/api/stocker/inventory/${batches.b.id}`, { cookies: users.stocker.cookies })).status, 404);

    const updated = await call(`/api/stocker/inventory/${batches.a.id}`, {
        method: "PATCH", cookies: users.stocker.cookies,
        body: { expectedVersion: 1, availableDelta: 2, reason: "Verified count" }
    });
    assert.equal(updated.status, 200, await updated.clone().text());
    assert.equal((await updated.json()).batch.availableQuantity, 17);

    await db.collection("stocker_assignments").updateOne(
        { stockerUserId: new ObjectId(users.stocker.id), sellerId: sellers["seller-a"] },
        { $set: { permissions: ["inventory:read"] } }
    );
    const forbidden = await call(`/api/stocker/inventory/${batches.a.id}`, {
        method: "PATCH", cookies: users.stocker.cookies,
        body: { expectedVersion: 2, availableDelta: -1, reason: "Should be denied" }
    });
    assert.equal(forbidden.status, 404);

    await db.collection("stocker_assignments").updateOne(
        { stockerUserId: new ObjectId(users.stocker.id), sellerId: sellers["seller-a"] },
        { $set: { permissions: ["inventory:read", "inventory:update"] } }
    );
    const statusDenied = await call(`/api/stocker/inventory/${batches.a.id}`, {
        method: "PATCH", cookies: users.stocker.cookies,
        body: { expectedVersion: 2, status: "quarantined", reason: "Permission should be required" }
    });
    assert.equal(statusDenied.status, 404);
});

test("status changes require a reason and record before and after values", async () => {
    await db.collection("stocker_assignments").updateOne(
        { stockerUserId: new ObjectId(users.stocker.id), sellerId: sellers["seller-a"] },
        { $set: { permissions: ["inventory:read", "inventory:update", "batches:manage"] } }
    );
    const current = await call(`/api/stocker/inventory/${batches.a.id}`, { cookies: users.stocker.cookies });
    const batch = (await current.json()).batch;
    const noReason = await call(`/api/stocker/inventory/${batch.id}`, {
        method: "PATCH", cookies: users.stocker.cookies,
        body: { expectedVersion: batch.version, status: "quarantined", reason: " " }
    });
    assert.equal(noReason.status, 400);

    const changed = await call(`/api/stocker/inventory/${batch.id}`, {
        method: "PATCH", cookies: users.stocker.cookies,
        body: { expectedVersion: batch.version, status: "quarantined", reason: "Quality review hold" }
    });
    assert.equal(changed.status, 200);
    assert.equal((await changed.json()).batch.status, "quarantined");
    const log = db.stores.get("audit_logs").findLast((entry) => entry.targetId === batch.id && entry.action === "inventory.batch.updated");
    assert.equal(log.actorId.toString(), users.stocker.id);
    assert.equal(log.metadata.before.status, "active");
    assert.equal(log.metadata.after.status, "quarantined");
    assert.equal(log.metadata.reason, "Quality review hold");
});
