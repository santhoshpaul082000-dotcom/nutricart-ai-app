import test from "node:test";
import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { createApp } from "../src/app.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";
import { createAnalyticsService, AnalyticsError } from "../src/features/analytics/analyticsService.js";
import { createAuthService } from "../src/features/auth/authService.js";

async function insertAll(col, docs) {
    for (const doc of docs) await col.insertOne(doc);
}

async function seedAnalyticsFixture(db) {
    const sellerAUserId = new ObjectId();
    const sellerBUserId = new ObjectId();
    const sellerAId = new ObjectId();
    const sellerBId = new ObjectId();
    const prodA1 = new ObjectId();
    const prodA2 = new ObjectId();
    const prodB1 = new ObjectId();

    await insertAll(db.collection("sellers"), [
        { _id: sellerAId, userId: sellerAUserId, status: "APPROVED", companyName: "Alpha Foods" },
        { _id: sellerBId, userId: sellerBUserId, status: "PENDING", companyName: "Beta Nutrition" }
    ]);

    await insertAll(db.collection("products"), [
        { _id: prodA1, sellerId: sellerAId, status: "published", title: "Oats", slug: "oats" },
        { _id: prodA2, sellerId: sellerAId, status: "published", title: "Chia", slug: "chia" },
        { _id: prodB1, sellerId: sellerBId, status: "published", title: "Whey", slug: "whey" }
    ]);

    await insertAll(db.collection("inventory_batches"), [
        { _id: new ObjectId(), sellerId: sellerAId, variantId: new ObjectId(), batchCode: "B1", status: "active", availableQuantity: 3 },
        { _id: new ObjectId(), sellerId: sellerAId, variantId: new ObjectId(), batchCode: "B2", status: "active", availableQuantity: 25 },
        { _id: new ObjectId(), sellerId: sellerBId, variantId: new ObjectId(), batchCode: "B3", status: "active", availableQuantity: 2 }
    ]);

    await insertAll(db.collection("orders"), [
        {
            _id: new ObjectId(),
            orderNumber: "ORD-AN-1",
            buyerId: new ObjectId(),
            status: "confirmed",
            paymentStatus: "paid",
            checkoutCurrency: "INR",
            totalMinor: 5000,
            createdAt: new Date("2026-12-05T10:00:00.000Z"),
            items: [
                {
                    orderItemId: new ObjectId(),
                    productId: prodA1,
                    sellerId: sellerAId,
                    titleSnapshot: "Oats",
                    quantity: 2,
                    sellerCurrency: "INR",
                    sellerUnitPriceMinor: 1500,
                    sellerFundedDiscountMinor: 0,
                    itemTotalCurrency: "INR",
                    itemTotalMinor: 3000
                },
                {
                    orderItemId: new ObjectId(),
                    productId: prodB1,
                    sellerId: sellerBId,
                    titleSnapshot: "Whey",
                    quantity: 1,
                    sellerCurrency: "INR",
                    sellerUnitPriceMinor: 2000,
                    sellerFundedDiscountMinor: 0,
                    itemTotalCurrency: "INR",
                    itemTotalMinor: 2000
                }
            ]
        },
        {
            _id: new ObjectId(),
            orderNumber: "ORD-AN-2",
            buyerId: new ObjectId(),
            status: "confirmed",
            paymentStatus: "paid",
            checkoutCurrency: "INR",
            totalMinor: 1200,
            createdAt: new Date("2026-12-09T10:00:00.000Z"),
            items: [
                {
                    orderItemId: new ObjectId(),
                    productId: prodA2,
                    sellerId: sellerAId,
                    titleSnapshot: "Chia",
                    quantity: 1,
                    sellerCurrency: "INR",
                    sellerUnitPriceMinor: 1200,
                    sellerFundedDiscountMinor: 200,
                    itemTotalCurrency: "INR",
                    itemTotalMinor: 1000
                }
            ]
        }
    ]);

    return { sellerAUserId, sellerBUserId, sellerAId, sellerBId };
}

test("seller analytics isolates tenant data, filters by date range, and paginates", async () => {
    const db = createMemoryAuthDatabase();
    const { sellerAUserId } = await seedAnalyticsFixture(db);
    const service = createAnalyticsService({ getDb: async () => db });

    const dash = await service.getSellerDashboard(String(sellerAUserId), { threshold: 5 });
    assert.equal(dash.scope, "seller");
    assert.equal(dash.kpis.paidOrders, 2);
    assert.equal(dash.kpis.unitsSold, 3);
    assert.equal(dash.kpis.revenueByCurrency.INR, 4000);
    assert.equal(dash.kpis.activeProducts, 2);
    assert.equal(dash.kpis.lowStockBatches, 1);

    const filtered = await service.getSellerDashboard(String(sellerAUserId), {
        from: "2026-12-08T00:00:00.000Z",
        to: "2026-12-10T00:00:00.000Z"
    });
    assert.equal(filtered.kpis.paidOrders, 1);
    assert.equal(filtered.kpis.revenueByCurrency.INR, 1000);

    const products = await service.getSellerProductPerformance(String(sellerAUserId), { page: 1, limit: 1 });
    assert.equal(products.items.length, 1);
    assert.equal(products.items[0].title, "Oats");
    assert.equal(products.pagination.total, 2);
    assert.equal(products.pagination.totalPages, 2);

    const lowStock = await service.getSellerLowStock(String(sellerAUserId), { threshold: 5, page: 1, limit: 10 });
    assert.equal(lowStock.items.length, 1);
    assert.equal(lowStock.items[0].availableQuantity, 3);
});

test("admin analytics returns platform-wide KPIs, product performance, and low-stock", async () => {
    const db = createMemoryAuthDatabase();
    await seedAnalyticsFixture(db);
    const service = createAnalyticsService({ getDb: async () => db });

    const dash = await service.getAdminDashboard({ threshold: 5 });
    assert.equal(dash.scope, "platform");
    assert.equal(dash.kpis.paidOrders, 2);
    assert.equal(dash.kpis.unitsSold, 4);
    assert.equal(dash.kpis.revenueByCurrency.INR, 6200);
    assert.equal(dash.kpis.approvedSellers, 1);
    assert.equal(dash.kpis.pendingSellers, 1);
    assert.equal(dash.kpis.lowStockBatches, 2);

    const products = await service.getAdminProductPerformance({ page: 1, limit: 10 });
    assert.equal(products.items.length, 3);
});

test("analytics validates query parameters and enforces RBAC on routes", async () => {
    const db = createMemoryAuthDatabase();
    const service = createAnalyticsService({ getDb: async () => db });
    await assert.rejects(
        () => service.getAdminDashboard({ from: "not-a-date" }),
        (err) => err instanceof AnalyticsError && err.code === "INVALID_DATE_RANGE"
    );

    const authConfig = { jwtSecret: "0123456789abcdef0123456789abcdef", accessTokenMinutes: 10, refreshTokenDays: 30 };
    const authService = createAuthService({ getDb: async () => db, config: authConfig });
    const app = createApp({
        getMarketplaceDb: async () => db,
        config: { corsOrigin: "http://localhost:5173", auth: authConfig }
    });

    const buyerReg = await authService.register({ email: "buyer-an@example.com", password: "Password123!", displayName: "Buyer" });
    const loginRes = await authService.login({ email: "buyer-an@example.com", password: "Password123!" });
    const server = app.listen(0);
    try {
        const { port } = server.address();
        const res = await fetch(`http://127.0.0.1:${port}/api/admin/analytics/dashboard`, {
            headers: { Cookie: `nc_access=${loginRes.accessToken}` }
        });
        assert.equal(res.status, 403);
    } finally {
        server.close();
    }
});
