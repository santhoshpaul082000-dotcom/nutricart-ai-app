import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

const authConfig = {
    jwtSecret: "test-only-signing-secret-which-is-long-enough",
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
const accounts = {};
const applicationIds = {};
let server;
let baseUrl;

function parseCookies(response) {
    return Object.fromEntries(response.headers.getSetCookie().map((value) => {
        const first = value.split(";", 1)[0];
        const separator = first.indexOf("=");
        return [first.slice(0, separator), decodeURIComponent(first.slice(separator + 1))];
    }));
}

function cookieHeader(cookies) {
    return Object.entries(cookies).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("; ");
}

async function call(path, { method = "GET", body, cookies, originHeader = origin } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (originHeader) headers.Origin = originHeader;
    if (cookies) headers.Cookie = cookieHeader(cookies);
    if (cookies?.nc_csrf && method !== "GET") headers["X-CSRF-Token"] = cookies.nc_csrf;
    return fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function makeAccount(key, email) {
    const response = await call("/api/auth/register", { method: "POST", body: { email, password: "seller-test-password", displayName: key } });
    assert.equal(response.status, 201);
    accounts[key] = (await response.json()).user;
}

async function signIn(key) {
    const response = await call("/api/auth/login", { method: "POST", body: { email: accounts[key].email, password: "seller-test-password" } });
    assert.equal(response.status, 200);
    accounts[key].cookies = parseCookies(response);
}

function application(userId, overrides = {}) {
    return {
        companyName: "Nutri Foods",
        logo: { storageKey: `seller-logos/${userId}/logo.webp`, contentType: "image/webp", sizeBytes: 64000 },
        businessProfile: {
            legalName: "Nutri Foods Private Limited",
            registrationNumber: "REG-001",
            website: "https://nutrifoods.example",
            address: { countryCode: "IN", lines: ["1 Market Road"], locality: "Mumbai", region: "MH", postalCode: "400001" }
        },
        contact: { name: "Owner Name", email: "contact@nutrifoods.example", phone: "+919876543210" },
        countryCode: "IN",
        listingCurrency: "INR",
        businessTimeZone: "Asia/Kolkata",
        ...overrides
    };
}

before(async () => {
    const app = createApp({
        config: { corsOrigin: origin, rateLimitMax: 30, auth: authConfig },
        authConfig,
        getMarketplaceDb: async () => db
    });
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    await makeAccount("sellerA", "seller-a@example.com");
    await makeAccount("sellerB", "seller-b@example.com");
    await makeAccount("admin", "admin@example.com");
    await makeAccount("adminNoPermission", "admin-limited@example.com");
    await makeAccount("stocker", "stocker@example.com");
    await makeAccount("buyer", "buyer@example.com");

    const users = db.collection("users");
    await users.updateOne({ _id: new ObjectId(accounts.admin.id) }, { $set: { roles: ["ADMIN"], permissions: ["sellers:review"] } });
    await users.updateOne({ _id: new ObjectId(accounts.adminNoPermission.id) }, { $set: { roles: ["ADMIN"], permissions: [] } });
    await users.updateOne({ _id: new ObjectId(accounts.stocker.id) }, { $set: { roles: ["STOCKER"] } });
    for (const key of Object.keys(accounts)) await signIn(key);
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("seller onboarding requires company, owned logo reference, business details, and contact information", async () => {
    const cookies = accounts.sellerA.cookies;
    const missingContact = application(accounts.sellerA.id, { contact: undefined });
    assert.equal((await call("/api/seller/onboarding", { method: "POST", body: missingContact, cookies })).status, 400);

    const crossAccountLogo = application(accounts.sellerA.id, {
        logo: { storageKey: `seller-logos/${accounts.sellerB.id}/logo.webp`, contentType: "image/webp", sizeBytes: 1000 }
    });
    assert.equal((await call("/api/seller/onboarding", { method: "POST", body: crossAccountLogo, cookies })).status, 400);

    const response = await call("/api/seller/onboarding", { method: "POST", body: application(accounts.sellerA.id), cookies });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.seller.status, "PENDING");
    applicationIds.sellerA = body.seller.id;
    const own = await call("/api/seller/onboarding", { cookies });
    assert.equal((await own.json()).seller.status, "PENDING");
    const noAuth = await call("/api/seller/onboarding", { method: "POST", body: application(accounts.sellerA.id), cookies: null });
    assert.equal(noAuth.status, 401);
});

test("Admin review requires explicit permission; approval grants SELLER only after review", async () => {
    const sellerPath = `/api/admin/sellers/${applicationIds.sellerA}`;
    assert.equal((await call(`${sellerPath}/approve`, { method: "POST", body: {}, cookies: accounts.sellerA.cookies })).status, 403);
    assert.equal((await call(`${sellerPath}/approve`, { method: "POST", body: {}, cookies: accounts.adminNoPermission.cookies })).status, 403);

    const pending = await call("/api/admin/sellers?status=PENDING", { cookies: accounts.admin.cookies });
    assert.equal(pending.status, 200);
    assert.equal((await pending.json()).sellers.length, 1);

    await db.collection("products").insertOne({ sellerId: new ObjectId(applicationIds.sellerA), approvalStatus: "pending" });

    const approved = await call(`${sellerPath}/approve`, { method: "POST", body: {}, cookies: accounts.admin.cookies });
    assert.equal(approved.status, 200, await approved.clone().text());
    assert.equal((await approved.json()).seller.status, "APPROVED");
    const sellerUser = await db.collection("users").findOne({ _id: new ObjectId(accounts.sellerA.id) });
    assert.ok(sellerUser.roles.includes("SELLER"));
    assert.equal((await call(`${sellerPath}/approve`, { method: "POST", body: {}, cookies: accounts.admin.cookies })).status, 409);

    const dashboard = await call("/api/seller/dashboard", { cookies: accounts.sellerA.cookies });
    assert.equal(dashboard.status, 200);
    assert.deepEqual((await dashboard.json()).counts, { products: 1, pendingProducts: 1, inventoryBatches: 0, orders: 0, activeStockers: 0 });
});

test("rejection requires a reason and rejected applications can be corrected and resubmitted", async () => {
    const response = await call("/api/seller/onboarding", { method: "POST", body: application(accounts.sellerB.id), cookies: accounts.sellerB.cookies });
    assert.equal(response.status, 201);
    applicationIds.sellerB = (await response.json()).seller.id;
    const basePath = `/api/admin/sellers/${applicationIds.sellerB}`;
    const tooShortReason = await call(`${basePath}/reject`, { method: "POST", body: { reason: "no" }, cookies: accounts.admin.cookies });
    assert.equal(tooShortReason.status, 400, await tooShortReason.clone().text());
    const rejected = await call(`${basePath}/reject`, { method: "POST", body: { reason: "Please provide valid company evidence." }, cookies: accounts.admin.cookies });
    assert.equal((await rejected.json()).seller.status, "REJECTED");
    const resubmitted = await call("/api/seller/onboarding", {
        method: "POST", body: application(accounts.sellerB.id, { companyName: "Nutri Foods Updated" }), cookies: accounts.sellerB.cookies
    });
    assert.equal(resubmitted.status, 200);
    assert.equal((await resubmitted.json()).seller.status, "PENDING");
    assert.equal((await call("/api/seller/dashboard", { cookies: accounts.sellerB.cookies })).status, 403);
});

test("seller-scoped Stocker assignment validates account, permissions, and inventory ownership", async () => {
    const users = db.collection("users");
    await users.updateOne({ _id: new ObjectId(accounts.sellerB.id) }, { $addToSet: { roles: "SELLER" } });
    const sellerBId = new ObjectId(applicationIds.sellerB);
    await db.collection("seller_profiles").updateOne({ _id: sellerBId }, { $set: { verificationStatus: "approved" } });

    const inventoryA = new ObjectId();
    const inventoryB = new ObjectId();
    await db.collection("inventory_batches").insertOne({ _id: inventoryA, sellerId: new ObjectId(applicationIds.sellerA), status: "active" });
    await db.collection("inventory_batches").insertOne({ _id: inventoryB, sellerId: sellerBId, status: "active" });

    const path = "/api/seller/stockers";
    const invalidScope = await call(path, {
        method: "POST", body: { stockerUserId: accounts.stocker.id, permissions: ["inventory:read"], assignedInventoryIds: [String(inventoryB)] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(invalidScope.status, 400);
    const nonStocker = await call(path, {
        method: "POST", body: { stockerUserId: accounts.buyer.id, permissions: ["inventory:read"], assignedInventoryIds: [] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(nonStocker.status, 404);

    const assigned = await call(path, {
        method: "POST", body: { stockerUserId: accounts.stocker.id, permissions: ["inventory:read"], assignedInventoryIds: [String(inventoryA)] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(assigned.status, 201);
    assert.equal((await call(path, { cookies: accounts.sellerA.cookies })).status, 200);
    assert.deepEqual((await (await call(path, { cookies: accounts.sellerA.cookies })).json()).stockers.map((item) => item.stockerUserId), [accounts.stocker.id]);

    const foreignUpdate = await call(`${path}/${accounts.stocker.id}`, {
        method: "PUT", body: { permissions: ["inventory:update"], assignedInventoryIds: [String(inventoryB)] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(foreignUpdate.status, 400);
    const revoked = await call(`${path}/${accounts.stocker.id}`, { method: "DELETE", cookies: accounts.sellerA.cookies });
    assert.equal((await revoked.json()).assignment.status, "revoked");
    assert.equal((await call(path, { cookies: accounts.sellerA.cookies })).status, 200);
    assert.deepEqual((await (await call(path, { cookies: accounts.sellerA.cookies })).json()).stockers, []);

    const sellerBAssignment = await call(path, {
        method: "POST", body: { stockerUserId: accounts.stocker.id, permissions: ["inventory:read"], assignedInventoryIds: [String(inventoryB)] }, cookies: accounts.sellerB.cookies
    });
    assert.equal(sellerBAssignment.status, 201);
    const crossSellerUpdate = await call(`${path}/${accounts.stocker.id}`, {
        method: "PUT", body: { permissions: ["inventory:update"], assignedInventoryIds: [] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(crossSellerUpdate.status, 404);
    assert.deepEqual((await (await call(path, { cookies: accounts.sellerA.cookies })).json()).stockers, []);
    assert.equal((await (await call(path, { cookies: accounts.sellerB.cookies })).json()).stockers.length, 1);
});

test("suspension blocks seller dashboard access and Admin restore re-enables it", async () => {
    const sellerPath = `/api/admin/sellers/${applicationIds.sellerA}`;
    const suspended = await call(`${sellerPath}/suspend`, { method: "POST", body: { reason: "Verification documents expired." }, cookies: accounts.admin.cookies });
    assert.equal((await suspended.json()).seller.status, "SUSPENDED");
    assert.equal((await call("/api/seller/dashboard", { cookies: accounts.sellerA.cookies })).status, 404);
    const restored = await call(`${sellerPath}/restore`, { method: "POST", body: {}, cookies: accounts.admin.cookies });
    assert.equal((await restored.json()).seller.status, "APPROVED");
    assert.equal((await call("/api/seller/dashboard", { cookies: accounts.sellerA.cookies })).status, 200);
});

test("seller review and Stocker mutations create auditable records", async () => {
    const auditRows = db.stores.get("audit_logs") || [];
    assert.ok(auditRows.some((entry) => entry.action === "seller.onboarding.submitted"));
    assert.ok(auditRows.some((entry) => entry.action === "seller.application.approved"));
    assert.ok(auditRows.some((entry) => entry.action === "seller.application.rejected"));
    assert.ok(auditRows.some((entry) => entry.action === "seller.suspended"));
    assert.ok(auditRows.some((entry) => entry.action === "seller.stocker.assigned"));
    assert.ok(auditRows.some((entry) => entry.action === "seller.stocker.revoked"));
});
