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
const sellers = {};
const categories = {};
const ingredients = {};
const products = {};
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

async function createAccount(key, email, role) {
    const registered = await call("/api/auth/register", { method: "POST", body: { email, password: "catalog-test-password", displayName: key } });
    assert.equal(registered.status, 201);
    accounts[key] = (await registered.json()).user;
    if (role === "SELLER") {
        sellers[key] = new ObjectId();
        await db.collection("seller_profiles").insertOne({ _id: sellers[key], userId: new ObjectId(accounts[key].id), companyName: key, verificationStatus: "approved", listingCurrency: "INR" });
        await db.collection("users").updateOne({ _id: new ObjectId(accounts[key].id) }, { $addToSet: { roles: "SELLER" } });
    } else if (role === "ADMIN") {
        await db.collection("users").updateOne({ _id: new ObjectId(accounts[key].id) }, {
            $set: { roles: ["ADMIN"], permissions: key === "admin" ? ["products:verify"] : [] }
        });
    }
}

async function signIn(key) {
    const response = await call("/api/auth/login", { method: "POST", body: { email: accounts[key].email, password: "catalog-test-password" } });
    assert.equal(response.status, 200);
    accounts[key].cookies = parseCookies(response);
}

function productBody(sellerId, overrides = {}) {
    return {
        sellerId: sellers.sellerB.toString(),
        name: "Oat Energy Bar",
        description: "Whole grain oat bar with fruit.",
        brand: "NutriCart Foods",
        categoryId: categories.snacks.toString(),
        ingredients: [{ ingredientId: ingredients.oats.toString() }, { ingredientId: ingredients.honey.toString() }],
        measurementBasis: "per_100g",
        netQuantity: { amount: 50, unit: "g" },
        servingSize: { amount: 50, unit: "g" },
        servingsPerPack: 1,
        images: [{ storageKey: `product-images/${sellerId}/oat-bar.webp`, contentType: "image/webp", altText: "Oat energy bar", sortOrder: 0 }],
        shelfLife: { days: 180, afterOpeningDays: 1, storageInstructions: "Store in a cool dry place." },
        ...overrides
    };
}

before(async () => {
    const app = createApp({ config: { corsOrigin: origin, auth: authConfig }, authConfig, getMarketplaceDb: async () => db });
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    await createAccount("sellerA", "catalog-seller-a@example.com", "SELLER");
    await createAccount("sellerB", "catalog-seller-b@example.com", "SELLER");
    await createAccount("buyer", "catalog-buyer@example.com", "BUYER");
    await createAccount("admin", "catalog-admin@example.com", "ADMIN");
    await createAccount("adminNoGrant", "catalog-admin-no-grant@example.com", "ADMIN");
    for (const key of Object.keys(accounts)) await signIn(key);

    categories.snacks = new ObjectId();
    categories.drinks = new ObjectId();
    await db.collection("categories").insertOne({ _id: categories.snacks, name: "Snacks", slug: "snacks", status: "active", sortOrder: 1, createdAt: new Date() });
    await db.collection("categories").insertOne({ _id: categories.drinks, name: "Drinks", slug: "drinks", status: "active", sortOrder: 2, createdAt: new Date() });
    ingredients.oats = new ObjectId();
    ingredients.honey = new ObjectId();
    await db.collection("ingredients").insertOne({ _id: ingredients.oats, normalizedName: "oats", displayName: "Oats", verificationStatus: "verified" });
    await db.collection("ingredients").insertOne({ _id: ingredients.honey, normalizedName: "honey", displayName: "Honey", verificationStatus: "unverified" });
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("creates and lists seller-owned products with validated required fields and pagination", async () => {
    assert.equal((await call("/api/seller/products", { method: "POST", body: productBody(sellers.sellerA), cookies: accounts.buyer.cookies })).status, 403);
    assert.equal((await call("/api/seller/products", { method: "POST", body: productBody(sellers.sellerA, { ingredients: [] }), cookies: accounts.sellerA.cookies })).status, 400);
    assert.equal((await call("/api/seller/products", { method: "POST", body: productBody(sellers.sellerA, { categoryId: new ObjectId().toString() }), cookies: accounts.sellerA.cookies })).status, 400);
    assert.equal((await call("/api/seller/products", {
        method: "POST", body: productBody(sellers.sellerA, { images: [{ storageKey: `product-images/${sellers.sellerB}/borrowed.png`, contentType: "image/png", altText: "borrowed", sortOrder: 0 }] }), cookies: accounts.sellerA.cookies
    })).status, 400);

    const created = await call("/api/seller/products", { method: "POST", body: productBody(sellers.sellerA), cookies: accounts.sellerA.cookies });
    assert.equal(created.status, 201);
    const body = (await created.json()).product;
    products.primary = body.id;
    assert.equal(body.sellerId.toString(), sellers.sellerA.toString());
    assert.equal(body.status, "draft");
    assert.equal(body.title, "Oat Energy Bar");

    const second = await call("/api/seller/products", {
        method: "POST", body: productBody(sellers.sellerA, { name: "Apple Juice", brand: "Orchard", description: "Fresh pressed apple juice." }), cookies: accounts.sellerA.cookies
    });
    products.second = (await second.json()).product.id;
    const search = await call("/api/seller/products?q=oat&limit=1", { cookies: accounts.sellerA.cookies });
    assert.equal((await search.json()).total, 1);
    const paged = await call("/api/seller/products?limit=1&page=1", { cookies: accounts.sellerA.cookies });
    assert.equal((await paged.json()).pages, 2);
    assert.equal((await call("/api/seller/products?limit=101", { cookies: accounts.sellerA.cookies })).status, 400);
    assert.equal((await call("/api/catalog/categories")).status, 200);
});

test("prevents cross-seller product reads, updates, deletes, and variant access", async () => {
    assert.equal((await call(`/api/seller/products/${products.primary}`, { cookies: accounts.sellerB.cookies })).status, 404);
    assert.equal((await call(`/api/seller/products/${products.primary}`, { method: "PUT", body: productBody(sellers.sellerB), cookies: accounts.sellerB.cookies })).status, 404);
    assert.equal((await call(`/api/seller/products/${products.primary}`, { method: "DELETE", cookies: accounts.sellerB.cookies })).status, 404);

    const created = await call(`/api/seller/products/${products.primary}/variants`, {
        method: "POST", body: { sku: "OAT-50G", priceMinor: 2500, attributes: { size: "50g" } }, cookies: accounts.sellerA.cookies
    });
    assert.equal(created.status, 201);
    products.variant = (await created.json()).variant._id;
    const foreign = await call(`/api/seller/products/${products.primary}/variants/${products.variant}`, {
        method: "PUT", body: { sku: "HACKED", priceMinor: 100 }, cookies: accounts.sellerB.cookies
    });
    assert.equal(foreign.status, 404);
});

test("seller label evidence requires owner scope and admin verification requires explicit permission", async () => {
    const updated = await call(`/api/seller/products/${products.primary}`, {
        method: "PUT",
        body: productBody(sellers.sellerA, {
            ingredientLabelText: "Oats, honey",
            allergens: [
                { name: "Milk", status: "contains" },
                { name: "Peanuts", status: "may_contain", crossContaminationInfo: "Made on shared equipment." }
            ]
        }),
        cookies: accounts.sellerA.cookies
    });
    assert.equal(updated.status, 200);
    const updatedProduct = (await updated.json()).product;
    assert.equal(updatedProduct.ingredientStatus, "unverified");
    assert.equal(updatedProduct.allergenStatus, "unverified");
    assert.equal(updatedProduct.ingredientLabel.originalText, "Oats, honey");

    const evidenceBody = {
        storageKey: `product-evidence/${sellers.sellerA}/${products.primary}/ingredients.png`,
        contentType: "image/png",
        checksum: "b".repeat(64),
        sizeBytes: 2048
    };
    const wrongOwner = await call(`/api/seller/products/${products.primary}/ingredient-evidence`, {
        method: "POST",
        body: { ...evidenceBody, storageKey: `product-evidence/${sellers.sellerB}/${products.primary}/ingredients.png` },
        cookies: accounts.sellerA.cookies
    });
    assert.equal(wrongOwner.status, 400);

    const evidenceResponse = await call(`/api/seller/products/${products.primary}/ingredient-evidence`, {
        method: "POST", body: evidenceBody, cookies: accounts.sellerA.cookies
    });
    assert.equal(evidenceResponse.status, 201);
    const submitted = await call(`/api/seller/products/${products.primary}/ingredient-data/submit`, {
        method: "POST", body: {}, cookies: accounts.sellerA.cookies
    });
    assert.equal((await submitted.json()).submission.verificationReviewStatus, "pending");

    assert.equal((await call(`/api/admin/products/${products.primary}/ingredient-data`, { cookies: accounts.buyer.cookies })).status, 403);
    assert.equal((await call(`/api/admin/products/${products.primary}/ingredient-data`, { cookies: accounts.adminNoGrant.cookies })).status, 403);
    const queue = await call("/api/admin/products/ingredient-data", { cookies: accounts.admin.cookies });
    assert.equal(queue.status, 200);
    assert.equal((await queue.json()).items[0].verificationReviewStatus, "pending");
    const review = await call(`/api/admin/products/${products.primary}/ingredient-data/review`, {
        method: "POST",
        body: {
            ingredientStatus: "verified",
            allergenStatus: "verified",
            verificationMethod: "packaging_review"
        },
        cookies: accounts.admin.cookies
    });
    assert.equal(review.status, 200);
    assert.equal((await review.json()).review.ingredientStatus, "verified");
    const sellerDetail = await call(`/api/seller/products/${products.primary}`, { cookies: accounts.sellerA.cookies });
    const reviewedProduct = (await sellerDetail.json()).product;
    assert.equal(reviewedProduct.allergenStatus, "verified");
    assert.equal(reviewedProduct.ingredientEvidence[0].status, "verified");
});

test("validates seller SKUs, category ownership, dynamic nutrients, units, and nutrition evidence", async () => {
    const duplicateSku = await call(`/api/seller/products/${products.second}/variants`, {
        method: "POST", body: { sku: "oat-50g", priceMinor: 2500 }, cookies: accounts.sellerA.cookies
    });
    assert.equal(duplicateSku.status, 409);
    const badPrice = await call(`/api/seller/products/${products.primary}/variants`, {
        method: "POST", body: { sku: "INVALID", priceMinor: 0 }, cookies: accounts.sellerA.cookies
    });
    assert.equal(badPrice.status, 400);

    const nutritionPath = `/api/seller/products/${products.primary}/nutrition`;
    const wrongUnit = await call(nutritionPath, {
        method: "PUT", body: { measurementBasis: "per_100g", nutrients: [{ nutrient: "energy", amount: 300, unit: "g" }] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(wrongUnit.status, 400);
    const valid = await call(nutritionPath, {
        method: "PUT", body: { measurementBasis: "per_100g", nutrients: [
            { nutrient: "energy", amount: 450, unit: "kcal" },
            { nutrient: "protein", amount: 10, unit: "g" },
            { nutrient: "added_sugars", amount: 0, unit: "g" },
            { nutrient: "vitamin_c", amount: 12, unit: "mg" }
        ] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(valid.status, 200);
    assert.equal((await valid.json()).nutrition.verificationStatus, "unverified");

    const evidenceBody = {
        storageKey: `product-evidence/${sellers.sellerA}/${products.primary}/label.pdf`,
        contentType: "application/pdf",
        checksum: "a".repeat(64),
        evidenceType: "nutrition_label",
        sizeBytes: 4096
    };
    const wrongOwner = await call(`${nutritionPath}/evidence`, {
        method: "POST", body: { ...evidenceBody, storageKey: `product-evidence/${sellers.sellerB}/${products.primary}/label.pdf` }, cookies: accounts.sellerA.cookies
    });
    assert.equal(wrongOwner.status, 400);
    const evidenceResponse = await call(`${nutritionPath}/evidence`, { method: "POST", body: evidenceBody, cookies: accounts.sellerA.cookies });
    assert.equal(evidenceResponse.status, 201);
    const evidence = (await evidenceResponse.json()).evidence;
    assert.equal(evidence.status, "pending");

    const changedNutrition = await call(nutritionPath, {
        method: "PUT", body: { measurementBasis: "per_100g", nutrients: [
            { nutrient: "energy", amount: 460, unit: "kcal" }, { nutrient: "protein", amount: 11, unit: "g" }
        ] }, cookies: accounts.sellerA.cookies
    });
    const record = (await changedNutrition.json()).nutrition;
    assert.equal(record.verificationStatus, "unverified");
    assert.deepEqual(record.evidenceIds, []);
    assert.equal(record.history.length, 1);
    assert.ok(record.history[0].evidenceIds.some((id) => String(id) === String(evidence._id)));
});

test("submission requires variants and nutrition; public catalog hides unpublished products", async () => {
    const incomplete = await call(`/api/seller/products/${products.second}/submit`, { method: "POST", body: {}, cookies: accounts.sellerA.cookies });
    assert.equal(incomplete.status, 400);

    const nutrition = await call(`/api/seller/products/${products.second}/nutrition`, {
        method: "PUT", body: { measurementBasis: "per_100g", nutrients: [{ nutrient: "energy", amount: 42, unit: "kcal" }] }, cookies: accounts.sellerA.cookies
    });
    assert.equal(nutrition.status, 200);
    await call(`/api/seller/products/${products.second}/variants`, {
        method: "POST", body: { sku: "APPLE-1L", priceMinor: 1500 }, cookies: accounts.sellerA.cookies
    });
    const submitted = await call(`/api/seller/products/${products.primary}/submit`, { method: "POST", body: {}, cookies: accounts.sellerA.cookies });
    assert.equal((await submitted.json()).product.status, "pending_approval");
    const hidden = await call(`/api/catalog/products/${products.primary}`);
    assert.equal(hidden.status, 404);
    const hiddenList = await call("/api/catalog/products?q=oat");
    assert.equal((await hiddenList.json()).total, 0);

    const productId = new ObjectId(products.primary);
    await db.collection("products").updateOne({ _id: productId }, { $set: { status: "published", approvalStatus: "approved" } });
    const nutritionRecord = await db.collection("product_nutrition").findOne({ productId, variantId: { $exists: false } });
    await db.collection("product_nutrition").updateOne({ _id: nutritionRecord._id }, { $set: { verificationStatus: "verified" } });
    const visible = await call(`/api/catalog/products/${products.primary}`);
    assert.equal(visible.status, 200);
    const publicProduct = (await visible.json()).product;
    assert.equal(publicProduct.nutrition.verificationStatus, "verified");
    assert.equal(publicProduct.nutrition.nutrients[0].nutrient, "energy");

    const updated = await call(`/api/seller/products/${products.primary}`, {
        method: "PUT", body: productBody(sellers.sellerA, { name: "Revised Oat Bar" }), cookies: accounts.sellerA.cookies
    });
    assert.equal((await updated.json()).product.status, "draft");
    assert.equal((await call(`/api/catalog/products/${products.primary}`)).status, 404);
});

test("archives products without deleting history and excludes suspended sellers from public reads", async () => {
    const archived = await call(`/api/seller/products/${products.primary}`, { method: "DELETE", cookies: accounts.sellerA.cookies });
    assert.equal((await archived.json()).product.status, "archived");
    assert.equal((await call(`/api/seller/products/${products.primary}`, { cookies: accounts.sellerA.cookies })).status, 200);
    assert.equal((await call(`/api/catalog/products/${products.primary}`)).status, 404);

    const product = await db.collection("products").findOne({ _id: new ObjectId(products.second) });
    await db.collection("products").updateOne({ _id: product._id }, { $set: { status: "published", approvalStatus: "approved" } });
    await db.collection("seller_profiles").updateOne({ _id: sellers.sellerA }, { $set: { verificationStatus: "suspended" } });
    assert.equal((await call(`/api/catalog/products/${products.second}`)).status, 404);
});
