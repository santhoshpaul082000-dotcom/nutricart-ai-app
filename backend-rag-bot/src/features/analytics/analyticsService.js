import { ObjectId } from "mongodb";

export class AnalyticsError extends Error {
    constructor(status, code, message) {
        super(message);
        this.name = "AnalyticsError";
        this.status = status;
        this.code = code;
    }
}

function parseDateRange({ from, to } = {}) {
    let fromDate = null;
    let toDate = null;
    if (from !== undefined && from !== "") {
        fromDate = new Date(from);
        if (Number.isNaN(fromDate.getTime())) {
            throw new AnalyticsError(400, "INVALID_DATE_RANGE", "Invalid 'from' date");
        }
    }
    if (to !== undefined && to !== "") {
        toDate = new Date(to);
        if (Number.isNaN(toDate.getTime())) {
            throw new AnalyticsError(400, "INVALID_DATE_RANGE", "Invalid 'to' date");
        }
    }
    if (fromDate && toDate && fromDate > toDate) {
        throw new AnalyticsError(400, "INVALID_DATE_RANGE", "'from' date must be before 'to' date");
    }
    return { fromDate, toDate };
}

function parsePagination({ page = 1, limit = 20 } = {}) {
    const p = Number(page);
    const l = Number(limit);
    if (!Number.isInteger(p) || p < 1) {
        throw new AnalyticsError(400, "INVALID_PAGINATION", "page must be a positive integer");
    }
    if (!Number.isInteger(l) || l < 1 || l > 100) {
        throw new AnalyticsError(400, "INVALID_PAGINATION", "limit must be an integer between 1 and 100");
    }
    return { page: p, limit: l, skip: (p - 1) * l };
}

function parseThreshold(threshold = 10) {
    const t = Number(threshold);
    if (!Number.isInteger(t) || t < 0 || t > 100000) {
        throw new AnalyticsError(400, "INVALID_THRESHOLD", "threshold must be a non-negative integer");
    }
    return t;
}

function toObjectId(value, fieldName = "id") {
    if (value instanceof ObjectId) return value;
    if (typeof value === "string" && ObjectId.isValid(value)) return new ObjectId(value);
    throw new AnalyticsError(400, "INVALID_ID", `Invalid ${fieldName}`);
}

function inDateRange(dateValue, fromDate, toDate) {
    const d = new Date(dateValue);
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
}

export function createAnalyticsService({ getDb } = {}) {
    async function resolveSeller(db, userId) {
        const userObjectId = toObjectId(userId, "userId");
        const seller = await db.collection("sellers").findOne({ userId: userObjectId });
        if (!seller) {
            throw new AnalyticsError(404, "SELLER_NOT_FOUND", "Seller profile not found");
        }
        return seller;
    }

    async function fetchPaidOrders(db, { fromDate, toDate, sellerId = null }) {
        const match = { paymentStatus: "paid" };
        if (fromDate || toDate) {
            match.createdAt = {
                ...(fromDate ? { $gte: fromDate } : {}),
                ...(toDate ? { $lte: toDate } : {})
            };
        }
        if (sellerId) {
            match["items.sellerId"] = sellerId;
        }
        const ordersCol = db.collection("orders");
        if (typeof ordersCol.aggregate === "function") {
            return ordersCol.aggregate([{ $match: match }]).toArray();
        }
        const all = await ordersCol.find({ paymentStatus: "paid" }).toArray();
        return all.filter((o) => {
            if (!inDateRange(o.createdAt, fromDate, toDate)) return false;
            if (sellerId && !(o.items || []).some((i) => String(i.sellerId) === String(sellerId))) return false;
            return true;
        });
    }

    async function fetchLowStockBatches(db, { threshold, sellerId = null, skip, limit }) {
        const query = {
            status: "active",
            availableQuantity: { $lte: threshold },
            ...(sellerId ? { sellerId } : {})
        };
        const batchesCol = db.collection("inventory_batches");
        if (typeof batchesCol.aggregate === "function") {
            const [res] = await batchesCol.aggregate([
                { $match: query },
                { $sort: { availableQuantity: 1, updatedAt: -1 } },
                {
                    $facet: {
                        items: [{ $skip: skip }, { $limit: limit }],
                        totalCount: [{ $count: "count" }]
                    }
                }
            ]).toArray();
            return {
                items: res?.items || [],
                total: res?.totalCount?.[0]?.count || 0
            };
        }
        const all = (await batchesCol.find({ status: "active" }).toArray())
            .filter((b) => b.availableQuantity <= threshold && (!sellerId || String(b.sellerId) === String(sellerId)))
            .sort((a, b) => a.availableQuantity - b.availableQuantity);
        return {
            items: all.slice(skip, skip + limit),
            total: all.length
        };
    }

    function aggregateProductPerformance(orders, { sellerId = null, skip, limit }) {
        const byProduct = new Map();
        for (const order of orders) {
            for (const item of order.items || []) {
                if (sellerId && String(item.sellerId) !== String(sellerId)) continue;
                const currency = sellerId ? (item.sellerCurrency || order.checkoutCurrency) : (item.itemTotalCurrency || order.checkoutCurrency);
                const key = `${String(item.productId)}:${currency}`;
                const lineRevenue = sellerId
                    ? (item.sellerUnitPriceMinor || 0) * (item.quantity || 0) - (item.sellerFundedDiscountMinor || 0)
                    : (item.itemTotalMinor ?? (item.buyerUnitPriceMinor || 0) * (item.quantity || 0));
                const existing = byProduct.get(key) || {
                    productId: String(item.productId),
                    title: item.titleSnapshot || "Unknown Product",
                    currency,
                    unitsSold: 0,
                    revenueMinor: 0,
                    orderIds: new Set()
                };
                existing.unitsSold += item.quantity || 0;
                existing.revenueMinor += lineRevenue;
                existing.orderIds.add(String(order._id));
                byProduct.set(key, existing);
            }
        }
        const sorted = Array.from(byProduct.values())
            .map(({ orderIds, ...rest }) => ({ ...rest, orderCount: orderIds.size }))
            .sort((a, b) => b.revenueMinor - a.revenueMinor || b.unitsSold - a.unitsSold);
        return {
            items: sorted.slice(skip, skip + limit),
            total: sorted.length
        };
    }

    return {
        async getSellerDashboard(userId, query = {}) {
            const { fromDate, toDate } = parseDateRange(query);
            const threshold = parseThreshold(query.threshold ?? 10);
            const db = await getDb();
            const seller = await resolveSeller(db, userId);

            const orders = await fetchPaidOrders(db, { fromDate, toDate, sellerId: seller._id });
            const revenueByCurrency = {};
            let unitsSold = 0;
            for (const order of orders) {
                for (const item of order.items || []) {
                    if (String(item.sellerId) !== String(seller._id)) continue;
                    const currency = item.sellerCurrency || order.checkoutCurrency;
                    const lineRevenue = (item.sellerUnitPriceMinor || 0) * (item.quantity || 0) - (item.sellerFundedDiscountMinor || 0);
                    revenueByCurrency[currency] = (revenueByCurrency[currency] || 0) + lineRevenue;
                    unitsSold += item.quantity || 0;
                }
            }

            const lowStock = await fetchLowStockBatches(db, { threshold, sellerId: seller._id, skip: 0, limit: 1 });
            const activeProducts = await db.collection("products").countDocuments({ sellerId: seller._id, status: "published" });

            return {
                scope: "seller",
                sellerId: String(seller._id),
                dateRange: { from: fromDate?.toISOString() || null, to: toDate?.toISOString() || null },
                kpis: {
                    paidOrders: orders.length,
                    unitsSold,
                    revenueByCurrency,
                    activeProducts,
                    lowStockBatches: lowStock.total
                }
            };
        },

        async getSellerProductPerformance(userId, query = {}) {
            const { fromDate, toDate } = parseDateRange(query);
            const { page, limit, skip } = parsePagination(query);
            const db = await getDb();
            const seller = await resolveSeller(db, userId);
            const orders = await fetchPaidOrders(db, { fromDate, toDate, sellerId: seller._id });
            const { items, total } = aggregateProductPerformance(orders, { sellerId: seller._id, skip, limit });
            return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 } };
        },

        async getSellerLowStock(userId, query = {}) {
            const threshold = parseThreshold(query.threshold ?? 10);
            const { page, limit, skip } = parsePagination(query);
            const db = await getDb();
            const seller = await resolveSeller(db, userId);
            const { items, total } = await fetchLowStockBatches(db, { threshold, sellerId: seller._id, skip, limit });
            return { threshold, items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 } };
        },

        async getAdminDashboard(query = {}) {
            const { fromDate, toDate } = parseDateRange(query);
            const threshold = parseThreshold(query.threshold ?? 10);
            const db = await getDb();

            const orders = await fetchPaidOrders(db, { fromDate, toDate });
            const revenueByCurrency = {};
            let unitsSold = 0;
            for (const order of orders) {
                const currency = order.checkoutCurrency;
                revenueByCurrency[currency] = (revenueByCurrency[currency] || 0) + (order.totalMinor || 0);
                for (const item of order.items || []) {
                    unitsSold += item.quantity || 0;
                }
            }

            const [totalOrders, approvedSellers, pendingSellers, publishedProducts, lowStock] = await Promise.all([
                db.collection("orders").countDocuments({}),
                db.collection("sellers").countDocuments({ status: "APPROVED" }),
                db.collection("sellers").countDocuments({ status: "PENDING" }),
                db.collection("products").countDocuments({ status: "published" }),
                fetchLowStockBatches(db, { threshold, skip: 0, limit: 1 })
            ]);

            return {
                scope: "platform",
                dateRange: { from: fromDate?.toISOString() || null, to: toDate?.toISOString() || null },
                kpis: {
                    totalOrders,
                    paidOrders: orders.length,
                    unitsSold,
                    revenueByCurrency,
                    approvedSellers,
                    pendingSellers,
                    publishedProducts,
                    lowStockBatches: lowStock.total
                }
            };
        },

        async getAdminProductPerformance(query = {}) {
            const { fromDate, toDate } = parseDateRange(query);
            const { page, limit, skip } = parsePagination(query);
            const db = await getDb();
            const orders = await fetchPaidOrders(db, { fromDate, toDate });
            const { items, total } = aggregateProductPerformance(orders, { skip, limit });
            return { items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 } };
        },

        async getAdminLowStock(query = {}) {
            const threshold = parseThreshold(query.threshold ?? 10);
            const { page, limit, skip } = parsePagination(query);
            const db = await getDb();
            const { items, total } = await fetchLowStockBatches(db, { threshold, skip, limit });
            return { threshold, items, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 } };
        }
    };
}
