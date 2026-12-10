import { ObjectId } from "mongodb";

const BATCH_STATUSES = new Set(["active", "depleted", "quarantined", "expired"]);
const MAX_QUANTITY = 10_000_000;

export class InventoryError extends Error {
    constructor(status, message, code = "INVENTORY_ERROR") {
        super(message);
        this.name = "InventoryError";
        this.status = status;
        this.code = code;
    }
}

function parseId(value, label = "ID") {
    if (!ObjectId.isValid(value)) throw new InventoryError(400, `${label} must be a valid ID.`, "INVALID_INPUT");
    return new ObjectId(value);
}

function text(value, label, min = 1, max = 200) {
    if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) {
        throw new InventoryError(400, `${label} must be ${min}–${max} characters.`, "INVALID_INPUT");
    }
    return value.trim();
}

function quantity(value, label, { allowZero = false } = {}) {
    const min = allowZero ? 0 : 1;
    if (!Number.isSafeInteger(value) || value < min || value > MAX_QUANTITY) {
        throw new InventoryError(400, `${label} must be a whole number from ${min} to ${MAX_QUANTITY}.`, "INVALID_INPUT");
    }
    return value;
}

function parseDate(value, label, { optional = false } = {}) {
    if ((value === undefined || value === null || value === "") && optional) return undefined;
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new InventoryError(400, `${label} must be a valid date.`, "INVALID_INPUT");
    return date;
}

function publicBatch(batch, permissions) {
    const isExpiredByDate = batch.expiryDate instanceof Date && batch.expiryDate <= new Date();
    return {
        id: String(batch._id),
        sellerId: String(batch.sellerId),
        variantId: String(batch.variantId),
        lotCode: batch.lotCode,
        receivedQuantity: batch.receivedQuantity,
        availableQuantity: batch.availableQuantity,
        reservedQuantity: batch.reservedQuantity,
        expiryDate: batch.expiryDate || null,
        status: isExpiredByDate && batch.status === "active" ? "expired" : batch.status,
        version: batch.version || 0,
        createdAt: batch.createdAt,
        updatedAt: batch.updatedAt,
        ...(permissions ? { permissions } : {})
    };
}

function normalizeList(query = {}) {
    const limit = Number(query.limit ?? 50);
    const page = Number(query.page ?? 1);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(page) || page < 1) {
        throw new InventoryError(400, "limit must be 1–100 and page must be a positive integer.", "INVALID_PAGINATION");
    }
    const filter = {};
    if (query.status) {
        if (!BATCH_STATUSES.has(query.status)) throw new InventoryError(400, "status is invalid.", "INVALID_INPUT");
        filter.status = query.status;
    }
    if (query.variantId) filter.variantId = parseId(query.variantId, "variantId");
    return { filter, limit, page, skip: (page - 1) * limit };
}

function assertReason(value) {
    return text(value, "reason", 3, 500);
}

export function createInventoryService({ getDb, now = () => new Date() }) {
    async function database() {
        if (typeof getDb !== "function") throw new InventoryError(503, "Inventory is temporarily unavailable.", "INVENTORY_UNAVAILABLE");
        return getDb();
    }

    async function withAuditTransaction(db, operation) {
        const client = db.client;
        if (!client || typeof client.startSession !== "function") return operation(undefined);
        const session = client.startSession();
        try {
            let result;
            await session.withTransaction(async () => {
                result = await operation(session);
            });
            return result;
        } finally {
            await session.endSession();
        }
    }

    async function approvedSeller(db, userId) {
        const profile = await db.collection("seller_profiles").findOne({
            userId: parseId(userId, "userId"),
            verificationStatus: "approved"
        });
        if (!profile) throw new InventoryError(404, "Inventory was not found.", "INVENTORY_NOT_FOUND");
        return profile;
    }

    async function audit(db, { actorId, sellerId, batchId, action, reason, before, after, requestId }, session) {
        await db.collection("audit_logs").insertOne({
            actorType: "user",
            actorId: parseId(actorId, "actorId"),
            action,
            targetType: "inventory_batch",
            targetId: String(batchId),
            occurredAt: now(),
            requestId: requestId || "",
            changes: Object.keys(after).filter((key) => before[key] !== after[key]).map((field) => ({ field, from: before[field] ?? null, to: after[field] ?? null })),
            metadata: { sellerId: String(sellerId), batchId: String(batchId), reason, before, after }
        }, session ? { session } : undefined);
    }

    async function validateVariant(db, sellerId, variantId) {
        const variant = await db.collection("product_variants").findOne({ _id: variantId, sellerId, status: "active" });
        if (!variant) throw new InventoryError(400, "An active variant owned by this seller is required.", "INVALID_VARIANT");
        return variant;
    }

    async function createBatch(userId, input, requestId) {
        const db = await database();
        const seller = await approvedSeller(db, userId);
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new InventoryError(400, "Batch details are required.", "INVALID_INPUT");
        const variantId = parseId(input.variantId, "variantId");
        await validateVariant(db, seller._id, variantId);
        const lotCode = text(input.lotCode, "lotCode", 1, 100);
        const receivedQuantity = quantity(input.receivedQuantity, "receivedQuantity");
        const expiryDate = parseDate(input.expiryDate, "expiryDate", { optional: true });
        if (expiryDate && expiryDate <= now()) throw new InventoryError(400, "expiryDate must be in the future.", "INVALID_EXPIRY_DATE");
        const timestamp = now();
        const batch = {
            sellerId: seller._id,
            variantId,
            lotCode,
            receivedQuantity,
            availableQuantity: receivedQuantity,
            reservedQuantity: 0,
            ...(expiryDate ? { expiryDate } : {}),
            status: "active",
            version: 0,
            createdBy: parseId(userId, "userId"),
            updatedBy: parseId(userId, "userId"),
            createdAt: timestamp,
            updatedAt: timestamp
        };
        try {
            await withAuditTransaction(db, async (session) => {
                const options = session ? { session } : undefined;
                const inserted = await db.collection("inventory_batches").insertOne(batch, options);
                batch._id = inserted.insertedId;
                await audit(db, {
                    actorId: userId, sellerId: seller._id, batchId: batch._id, action: "inventory.batch.created",
                    reason: "Initial batch receipt", before: {}, after: publicBatch(batch), requestId
                }, session);
            });
        } catch (error) {
            if (error?.code === 11000) throw new InventoryError(409, "This lot code already exists for the variant.", "LOT_CODE_EXISTS");
            throw error;
        }
        return publicBatch(batch);
    }

    async function listSeller(userId, query) {
        const db = await database();
        const seller = await approvedSeller(db, userId);
        return listForSeller(db, seller._id, query);
    }

    async function listSellerVariants(userId) {
        const db = await database();
        const seller = await approvedSeller(db, userId);
        const variants = await db.collection("product_variants").find({ sellerId: seller._id, status: "active" }).sort({ sku: 1 }).toArray();
        const productIds = [...new Map(variants.map((variant) => [String(variant.productId), variant.productId])).values()];
        const products = productIds.length
            ? await db.collection("products").find({ sellerId: seller._id, _id: { $in: productIds } }).toArray()
            : [];
        const productsById = new Map(products.map((product) => [String(product._id), product]));
        return variants.map((variant) => ({
            id: String(variant._id), sku: variant.sku,
            productTitle: productsById.get(String(variant.productId))?.title || "Product",
            listingCurrency: variant.listingCurrency
        }));
    }

    async function listForSeller(db, sellerId, query = {}) {
        const { filter, limit, page, skip } = normalizeList(query);
        const batches = db.collection("inventory_batches");
        const scopedFilter = { ...filter, sellerId };
        const [items, total] = await Promise.all([
            batches.find(scopedFilter).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit).toArray(),
            batches.countDocuments(scopedFilter)
        ]);
        return { items: items.map((batch) => publicBatch(batch)), total, page, limit, pages: Math.ceil(total / limit) };
    }

    async function listStocker(userId, query = {}) {
        const db = await database();
        const stockerUserId = parseId(userId, "userId");
        const assignments = await db.collection("stocker_assignments").find({
            stockerUserId, status: "active", permissions: "inventory:read"
        }).toArray();
        const allowed = assignments.filter((assignment) => Array.isArray(assignment.assignedInventoryIds) && assignment.assignedInventoryIds.length > 0);
        if (allowed.length === 0) {
            const { limit, page } = normalizeList(query);
            return { items: [], total: 0, page, limit, pages: 0 };
        }
        const sellerIds = [...new Map(allowed.map((assignment) => [String(assignment.sellerId), assignment.sellerId])).values()];
        const approvedProfiles = await db.collection("seller_profiles").find({ _id: { $in: sellerIds }, verificationStatus: "approved" }).toArray();
        const approvedSellerIds = new Set(approvedProfiles.map((profile) => String(profile._id)));
        const clauses = allowed.filter((assignment) => approvedSellerIds.has(String(assignment.sellerId))).map((assignment) => ({
            sellerId: assignment.sellerId,
            _id: { $in: assignment.assignedInventoryIds }
        }));
        const { filter, limit, page, skip } = normalizeList(query);
        if (clauses.length === 0) return { items: [], total: 0, page, limit, pages: 0 };
        const scopedFilter = { $and: [filter, { $or: clauses }] };
        const batches = db.collection("inventory_batches");
        const [items, total] = await Promise.all([
            batches.find(scopedFilter).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit).toArray(),
            batches.countDocuments(scopedFilter)
        ]);
        return {
            items: items.map((batch) => {
                const assignment = allowed.find((entry) => String(entry.sellerId) === String(batch.sellerId)
                    && entry.assignedInventoryIds.some((id) => String(id) === String(batch._id)));
                return publicBatch(batch, assignment?.permissions || []);
            }),
            total, page, limit, pages: Math.ceil(total / limit)
        };
    }

    async function sellerBatch(db, sellerId, batchId) {
        const batch = await db.collection("inventory_batches").findOne({ _id: parseId(batchId, "batchId"), sellerId });
        if (!batch) throw new InventoryError(404, "Inventory was not found.", "INVENTORY_NOT_FOUND");
        return batch;
    }

    async function getSellerBatch(userId, batchId) {
        const db = await database();
        const seller = await approvedSeller(db, userId);
        return publicBatch(await sellerBatch(db, seller._id, batchId));
    }

    async function assignedBatch(db, userId, batchId, requiredPermissions) {
        let id;
        try { id = parseId(batchId, "batchId"); } catch { throw new InventoryError(404, "Inventory was not found.", "INVENTORY_NOT_FOUND"); }
        const batch = await db.collection("inventory_batches").findOne({ _id: id });
        if (!batch) throw new InventoryError(404, "Inventory was not found.", "INVENTORY_NOT_FOUND");
        const profile = await db.collection("seller_profiles").findOne({ _id: batch.sellerId, verificationStatus: "approved" });
        const assignment = await db.collection("stocker_assignments").findOne({
            sellerId: batch.sellerId,
            stockerUserId: parseId(userId, "userId"),
            status: "active",
            assignedInventoryIds: id
        });
        if (!profile || !assignment || !requiredPermissions.every((permission) => assignment.permissions?.includes(permission))) {
            throw new InventoryError(404, "Inventory was not found.", "INVENTORY_NOT_FOUND");
        }
        return { batch, assignment };
    }

    async function getStockerBatch(userId, batchId) {
        const db = await database();
        const { batch, assignment } = await assignedBatch(db, userId, batchId, ["inventory:read"]);
        return publicBatch(batch, assignment.permissions);
    }

    function validateUpdate(input, batch, actorId) {
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new InventoryError(400, "Batch update details are required.", "INVALID_INPUT");
        const allowedFields = new Set(["expectedVersion", "reason", "availableDelta", "lotCode", "expiryDate", "status"]);
        if (Object.keys(input).some((field) => !allowedFields.has(field))) throw new InventoryError(400, "Batch update contains unsupported fields.", "INVALID_INPUT");
        const expectedVersion = quantity(input.expectedVersion, "expectedVersion", { allowZero: true });
        if (expectedVersion !== (batch.version || 0)) throw new InventoryError(409, "This batch changed. Reload it before saving.", "STALE_INVENTORY_VERSION");
        const reason = assertReason(input.reason);
        const patch = { updatedAt: now(), updatedBy: parseId(actorId, "actorId"), version: expectedVersion + 1 };
        const before = publicBatch(batch);
        let nextAvailable = batch.availableQuantity;

        if (Object.hasOwn(input, "availableDelta")) {
            if (!Number.isSafeInteger(input.availableDelta) || input.availableDelta === 0 || Math.abs(input.availableDelta) > MAX_QUANTITY) {
                throw new InventoryError(400, "availableDelta must be a non-zero whole number within the supported range.", "INVALID_INPUT");
            }
            nextAvailable += input.availableDelta;
            if (nextAvailable < 0) throw new InventoryError(409, "Available quantity cannot become negative.", "INSUFFICIENT_AVAILABLE_QUANTITY");
            if (nextAvailable > MAX_QUANTITY) throw new InventoryError(400, `Available quantity cannot exceed ${MAX_QUANTITY}.`, "INVALID_INPUT");
        }
        if (Object.hasOwn(input, "lotCode")) patch.lotCode = text(input.lotCode, "lotCode", 1, 100);
        if (Object.hasOwn(input, "expiryDate")) {
            const expiryDate = parseDate(input.expiryDate, "expiryDate", { optional: true });
            if (expiryDate && expiryDate <= now()) throw new InventoryError(400, "expiryDate must be in the future.", "INVALID_EXPIRY_DATE");
            if (expiryDate) patch.expiryDate = expiryDate;
            else patch.$unsetExpiryDate = true;
        }
        if (Object.hasOwn(input, "status")) {
            if (!BATCH_STATUSES.has(input.status)) throw new InventoryError(400, "status is invalid.", "INVALID_INPUT");
            if (["depleted", "expired"].includes(input.status)) throw new InventoryError(400, "Depleted and expired states are derived from quantity and expiry data.", "INVALID_STATUS_TRANSITION");
            patch.status = input.status;
        }
        if (Object.keys(input).every((key) => ["expectedVersion", "reason"].includes(key))) {
            throw new InventoryError(400, "Provide at least one batch change.", "INVALID_INPUT");
        }
        if (batch.status === "expired" || (batch.expiryDate && batch.expiryDate <= now())) {
            throw new InventoryError(409, "Expired batches cannot be changed.", "BATCH_EXPIRED");
        }
        if (patch.status === "active" && batch.expiryDate && batch.expiryDate <= now()) {
            throw new InventoryError(409, "An expired batch cannot be reactivated.", "BATCH_EXPIRED");
        }
        if (patch.status === "active" && nextAvailable + batch.reservedQuantity === 0) {
            throw new InventoryError(400, "A batch with no stock cannot be active.", "INVALID_STATUS_TRANSITION");
        }
        if (Object.hasOwn(input, "availableDelta")) {
            patch.availableQuantity = nextAvailable;
            if (patch.status !== "quarantined" && batch.status !== "quarantined") {
                patch.status = nextAvailable + batch.reservedQuantity === 0 ? "depleted" : "active";
            }
        }
        return { patch, before, reason, expectedVersion };
    }

    async function applyUpdate(db, batch, actorId, input, requestId) {
        const { patch, before, reason, expectedVersion } = validateUpdate(input, batch, actorId);
        const setFields = { ...patch };
        const unsetExpiry = setFields.$unsetExpiryDate;
        delete setFields.$unsetExpiryDate;
        const update = { $set: setFields, $inc: {} };
        delete update.$set.version;
        update.$inc.version = 1;
        if (unsetExpiry) update.$unset = { expiryDate: "" };
        const versionPredicate = batch.version === undefined ? { version: { $exists: false } } : { version: expectedVersion };
        try {
            return await withAuditTransaction(db, async (session) => {
                const options = session ? { session } : undefined;
                const result = await db.collection("inventory_batches").updateOne(
                    { _id: batch._id, sellerId: batch.sellerId, ...versionPredicate },
                    update,
                    options
                );
                if (result.modifiedCount !== 1) throw new InventoryError(409, "This batch changed. Reload it before saving.", "STALE_INVENTORY_VERSION");
                const updated = await db.collection("inventory_batches").findOne({ _id: batch._id, sellerId: batch.sellerId }, options);
                const after = publicBatch(updated);
                const action = Object.hasOwn(input, "availableDelta") ? "inventory.quantity.adjusted" : "inventory.batch.updated";
                await audit(db, { actorId, sellerId: batch.sellerId, batchId: batch._id, action, reason, before, after, requestId }, session);
                return after;
            });
        } catch (error) {
            if (error?.code === 11000) throw new InventoryError(409, "This lot code already exists for the variant.", "LOT_CODE_EXISTS");
            throw error;
        }
    }

    async function updateSellerBatch(userId, batchId, input, requestId) {
        const db = await database();
        const seller = await approvedSeller(db, userId);
        const batch = await sellerBatch(db, seller._id, batchId);
        return applyUpdate(db, batch, userId, input, requestId);
    }

    async function updateStockerBatch(userId, batchId, input, requestId) {
        const db = await database();
        const requiredPermissions = [];
        if (Object.hasOwn(input || {}, "availableDelta")) requiredPermissions.push("inventory:update");
        if (["status", "lotCode", "expiryDate"].some((field) => Object.hasOwn(input || {}, field))) requiredPermissions.push("batches:manage");
        const { batch } = await assignedBatch(db, userId, batchId, requiredPermissions);
        return applyUpdate(db, batch, userId, input, requestId);
    }

    async function getVariantAvailability(variantIdValue, sellerIdValue) {
        const db = await database();
        let variantId;
        let sellerId;
        try { variantId = parseId(variantIdValue, "variantId"); }
        catch { throw new InventoryError(400, "variantId must be a valid ID.", "INVALID_INPUT"); }
        if (sellerIdValue !== undefined) {
            try { sellerId = parseId(sellerIdValue, "sellerId"); }
            catch { throw new InventoryError(400, "sellerId must be a valid ID.", "INVALID_INPUT"); }
        }
        const timestamp = now();
        const batches = await db.collection("inventory_batches").find({
            variantId,
            ...(sellerId ? { sellerId } : {}),
            status: "active",
            $or: [
                { expiryDate: { $exists: false } },
                { expiryDate: null },
                { expiryDate: { $gt: timestamp } }
            ]
        }).toArray();
        const availableQuantity = batches.reduce((total, batch) => total + Math.max(0, batch.availableQuantity || 0), 0);
        return { variantId: String(variantId), availableQuantity };
    }

    async function planReservation(db, sellerIdValue, variantIdValue, requestedQuantity, session) {
        const sellerId = parseId(sellerIdValue, "sellerId");
        const variantId = parseId(variantIdValue, "variantId");
        quantity(requestedQuantity, "quantity");
        const filter = {
            sellerId, variantId, status: "active", availableQuantity: { $gt: 0 },
            $or: [{ expiryDate: { $exists: false } }, { expiryDate: null }, { expiryDate: { $gt: now() } }]
        };
        const cursor = db.collection("inventory_batches").find(filter, session ? { session } : undefined);
        const batches = await cursor.toArray();
        batches.sort((left, right) => {
            const leftExpiry = left.expiryDate instanceof Date ? left.expiryDate.getTime() : Number.MAX_SAFE_INTEGER;
            const rightExpiry = right.expiryDate instanceof Date ? right.expiryDate.getTime() : Number.MAX_SAFE_INTEGER;
            return leftExpiry - rightExpiry || left.createdAt - right.createdAt || String(left._id).localeCompare(String(right._id));
        });
        let remaining = requestedQuantity;
        const allocations = [];
        for (const batch of batches) {
            if (remaining === 0) break;
            const reserved = Math.min(remaining, batch.availableQuantity);
            allocations.push({ batchId: batch._id, sellerId, variantId, quantity: reserved, expectedVersion: batch.version || 0 });
            remaining -= reserved;
        }
        if (remaining > 0) throw new InventoryError(409, "Available inventory changed or is insufficient.", "INSUFFICIENT_STOCK");
        return allocations;
    }

    async function reserveAllocations(db, allocations, session) {
        for (const allocation of allocations) {
            const result = await db.collection("inventory_batches").updateOne({
                _id: allocation.batchId, sellerId: allocation.sellerId, variantId: allocation.variantId,
                status: "active", version: allocation.expectedVersion, availableQuantity: { $gte: allocation.quantity },
                $or: [{ expiryDate: { $exists: false } }, { expiryDate: null }, { expiryDate: { $gt: now() } }]
            }, { $inc: { availableQuantity: -allocation.quantity, reservedQuantity: allocation.quantity, version: 1 }, $set: { updatedAt: now() } }, session ? { session } : undefined);
            if (result.modifiedCount !== 1) throw new InventoryError(409, "Available inventory changed or is insufficient.", "INVENTORY_CONFLICT");
        }
    }

    async function releaseAllocations(db, allocations, session) {
        for (const allocation of allocations) {
            const batch = await db.collection("inventory_batches").findOne({
                _id: allocation.batchId, sellerId: allocation.sellerId, variantId: allocation.variantId
            }, session ? { session } : undefined);
            if (!batch || batch.reservedQuantity < allocation.quantity) throw new InventoryError(409, "Reserved inventory could not be reconciled.", "RESERVATION_INTEGRITY_ERROR");
            const canReturn = batch.status === "active" && (!(batch.expiryDate instanceof Date) || batch.expiryDate > now());
            const increments = { reservedQuantity: -allocation.quantity, version: 1, ...(canReturn ? { availableQuantity: allocation.quantity } : {}) };
            const result = await db.collection("inventory_batches").updateOne({
                _id: batch._id, sellerId: batch.sellerId, variantId: batch.variantId,
                version: batch.version || 0, reservedQuantity: { $gte: allocation.quantity }
            }, { $inc: increments, $set: { updatedAt: now() } }, session ? { session } : undefined);
            if (result.modifiedCount !== 1) throw new InventoryError(409, "Reserved inventory changed during release.", "RESERVATION_INTEGRITY_ERROR");
        }
    }

    return { createBatch, listSeller, listSellerVariants, listStocker, getSellerBatch, getStockerBatch, updateSellerBatch, updateStockerBatch, getVariantAvailability, planReservation, reserveAllocations, releaseAllocations };
}
