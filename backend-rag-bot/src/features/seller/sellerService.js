import { ObjectId } from "mongodb";

const STATUS_TO_API = { pending: "PENDING", approved: "APPROVED", rejected: "REJECTED", suspended: "SUSPENDED" };
const STATUS_TO_DB = Object.fromEntries(Object.entries(STATUS_TO_API).map(([database, api]) => [api, database]));
const LOGO_CONTENT_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const STOCKER_PERMISSIONS = new Set(["inventory:read", "inventory:update", "batches:manage"]);
const MAX_LOGO_SIZE = 2 * 1024 * 1024;

export class SellerError extends Error {
    constructor(status, message, code = "SELLER_ERROR") {
        super(message);
        this.name = "SellerError";
        this.status = status;
        this.code = code;
    }
}

function requiredText(value, field, maxLength) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
        throw new SellerError(400, `${field} is required and must be no longer than ${maxLength} characters.`, "INVALID_INPUT");
    }
    return value.trim();
}

function validateLogo(logo, userId) {
    if (!logo || typeof logo !== "object" || Array.isArray(logo)) {
        throw new SellerError(400, "A company logo is required.", "INVALID_LOGO");
    }
    const storageKey = requiredText(logo.storageKey, "logo.storageKey", 500);
    const prefix = `seller-logos/${userId}/`;
    if (!storageKey.startsWith(prefix) || storageKey.includes("..") || storageKey.includes("\\") || /[\u0000-\u001f]/.test(storageKey)) {
        throw new SellerError(400, "The logo must use a seller-scoped storage reference.", "INVALID_LOGO");
    }
    if (!LOGO_CONTENT_TYPES.has(logo.contentType)) {
        throw new SellerError(400, "The logo must be a PNG, JPEG, or WebP image.", "INVALID_LOGO");
    }
    if (!Number.isInteger(logo.sizeBytes) || logo.sizeBytes < 1 || logo.sizeBytes > MAX_LOGO_SIZE) {
        throw new SellerError(400, "The logo must be no larger than 2 MB.", "INVALID_LOGO");
    }
    return { storageKey, contentType: logo.contentType, sizeBytes: logo.sizeBytes };
}

function validateApplication(input, userId) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new SellerError(400, "Seller application details are required.", "INVALID_INPUT");
    }
    const companyName = requiredText(input.companyName, "companyName", 200);
    const business = input.businessProfile;
    if (!business || typeof business !== "object" || Array.isArray(business)) {
        throw new SellerError(400, "Business details are required.", "INVALID_INPUT");
    }
    const legalName = requiredText(business.legalName, "businessProfile.legalName", 200);
    const address = business.address;
    if (!address || typeof address !== "object" || Array.isArray(address)) {
        throw new SellerError(400, "A business address is required.", "INVALID_INPUT");
    }
    const countryCode = requiredText(input.countryCode, "countryCode", 2).toUpperCase();
    const addressCountryCode = requiredText(address.countryCode, "businessProfile.address.countryCode", 2).toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode) || countryCode !== addressCountryCode) {
        throw new SellerError(400, "Business country must be a two-letter code and match the address country.", "INVALID_INPUT");
    }
    if (!Array.isArray(address.lines) || address.lines.length < 1 || address.lines.length > 4
        || address.lines.some((line) => typeof line !== "string" || !line.trim() || line.length > 200)) {
        throw new SellerError(400, "At least one valid business address line is required.", "INVALID_INPUT");
    }
    const contactInput = input.contact;
    if (!contactInput || typeof contactInput !== "object" || Array.isArray(contactInput)) {
        throw new SellerError(400, "Business contact details are required.", "INVALID_INPUT");
    }
    const contact = {
        name: requiredText(contactInput.name, "contact.name", 100),
        email: requiredText(contactInput.email, "contact.email", 320).toLowerCase(),
        phone: requiredText(contactInput.phone, "contact.phone", 30).replace(/[\s()-]/g, "")
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email) || !/^\+?[1-9]\d{7,14}$/.test(contact.phone)) {
        throw new SellerError(400, "Enter a valid business contact email and phone number.", "INVALID_INPUT");
    }
    const listingCurrency = requiredText(input.listingCurrency, "listingCurrency", 3).toUpperCase();
    if (!/^[A-Z]{3}$/.test(listingCurrency)) throw new SellerError(400, "listingCurrency must be a three-letter currency code.", "INVALID_INPUT");
    const businessTimeZone = requiredText(input.businessTimeZone, "businessTimeZone", 100);
    try {
        new Intl.DateTimeFormat("en", { timeZone: businessTimeZone });
    } catch {
        throw new SellerError(400, "businessTimeZone must be a valid IANA timezone.", "INVALID_INPUT");
    }
    let website = "";
    if (business.website) {
        try {
            const url = new URL(business.website);
            if (url.protocol !== "https:") throw new Error("invalid protocol");
            website = url.toString();
        } catch {
            throw new SellerError(400, "Business website must be a valid HTTPS URL.", "INVALID_INPUT");
        }
    }

    const fssaiLicenseNumber = input.fssaiLicenseNumber !== undefined && input.fssaiLicenseNumber !== null && input.fssaiLicenseNumber !== ""
        ? requiredText(input.fssaiLicenseNumber, "fssaiLicenseNumber", 50)
        : undefined;
    return {
        companyName,
        logo: validateLogo(input.logo, userId),
        businessProfile: {
            legalName,
            registrationNumber: typeof business.registrationNumber === "string" ? business.registrationNumber.trim().slice(0, 100) : "",
            website,
            address: {
                countryCode,
                region: typeof address.region === "string" ? address.region.trim().slice(0, 100) : "",
                locality: typeof address.locality === "string" ? address.locality.trim().slice(0, 100) : "",
                postalCode: typeof address.postalCode === "string" ? address.postalCode.trim().slice(0, 32) : "",
                lines: address.lines.map((line) => line.trim())
            }
        },
        contact,
        countryCode,
        listingCurrency,
        businessTimeZone,
        ...(fssaiLicenseNumber ? { fssaiLicenseNumber } : {})
    };
}

function publicSeller(profile) {
    if (!profile) return null;
    const { _id, verificationStatus, ...fields } = profile;
    return { ...fields, id: String(_id), status: STATUS_TO_API[verificationStatus] || "PENDING" };
}

function parseSellerId(value) {
    if (!ObjectId.isValid(value)) throw new SellerError(404, "Seller profile not found.", "SELLER_NOT_FOUND");
    return new ObjectId(value);
}

function validateReason(reason, label = "reason") {
    if (typeof reason !== "string" || reason.trim().length < 5 || reason.trim().length > 500) {
        throw new SellerError(400, `${label} must contain 5 to 500 characters.`, "INVALID_INPUT");
    }
    return reason.trim();
}

function validateStockerPermissions(permissions) {
    if (!Array.isArray(permissions) || permissions.length < 1 || permissions.length > STOCKER_PERMISSIONS.size
        || permissions.some((permission) => !STOCKER_PERMISSIONS.has(permission))
        || new Set(permissions).size !== permissions.length) {
        throw new SellerError(400, "Provide one or more valid Stocker permissions.", "INVALID_PERMISSIONS");
    }
    return permissions;
}

async function audit(database, { actorId, requestId, action, targetType, targetId, changes = [], metadata = {} }) {
    await database.collection("audit_logs").insertOne({
        actorType: "user",
        actorId: new ObjectId(actorId),
        action,
        targetType,
        targetId: String(targetId),
        occurredAt: new Date(),
        requestId: requestId || "",
        changes,
        metadata
    });
}

export function createSellerService({ getDb, now = () => new Date() }) {
    async function database() {
        return getDb();
    }

    async function sellerForUser(userId, { approved = false } = {}) {
        const db = await database();
        const query = { userId: new ObjectId(userId) };
        if (approved) query.verificationStatus = "approved";
        const profile = await db.collection("seller_profiles").findOne(query);
        if (!profile) throw new SellerError(404, "Seller profile not found.", "SELLER_NOT_FOUND");
        if (approved && profile.verificationStatus !== "approved") {
            throw new SellerError(403, "Seller approval is required for this operation.", "SELLER_NOT_APPROVED");
        }
        return { db, profile };
    }

    async function getApplication(userId) {
        const db = await database();
        const profile = await db.collection("seller_profiles").findOne({ userId: new ObjectId(userId) });
        return publicSeller(profile);
    }

    async function submitApplication(userId, input, requestId) {
        const sellerData = validateApplication(input, userId);
        const db = await database();
        const profiles = db.collection("seller_profiles");
        const existing = await profiles.findOne({ userId: new ObjectId(userId) });
        const timestamp = now();
        if (!existing) {
            const profile = {
                userId: new ObjectId(userId),
                ...sellerData,
                verificationStatus: "pending",
                createdAt: timestamp,
                updatedAt: timestamp
            };
            try {
                const result = await profiles.insertOne(profile);
                await audit(db, { actorId: userId, requestId, action: "seller.onboarding.submitted", targetType: "seller_profile", targetId: result.insertedId, changes: [{ field: "verificationStatus", to: "pending" }] });
                return { created: true, seller: publicSeller({ ...profile, _id: result.insertedId }) };
            } catch (error) {
                if (error?.code === 11000) throw new SellerError(409, "A seller application already exists for this account.", "APPLICATION_EXISTS");
                throw error;
            }
        }
        if (existing.verificationStatus !== "rejected") {
            throw new SellerError(409, "An application already exists and cannot be resubmitted in its current status.", "APPLICATION_STATE_CONFLICT");
        }
        const result = await profiles.updateOne(
            { _id: existing._id, userId: new ObjectId(userId), verificationStatus: "rejected" },
            { $set: { ...sellerData, verificationStatus: "pending", submittedAt: timestamp, updatedAt: timestamp }, $unset: { rejectionReason: "", rejectedAt: "", reviewedAt: "", reviewedBy: "" } }
        );
        if (result.modifiedCount !== 1) throw new SellerError(409, "The application changed during this request. Please retry.", "APPLICATION_STATE_CONFLICT");
        await audit(db, { actorId: userId, requestId, action: "seller.onboarding.resubmitted", targetType: "seller_profile", targetId: existing._id, changes: [{ field: "verificationStatus", from: "rejected", to: "pending" }] });
        return { created: false, seller: publicSeller({ ...existing, ...sellerData, verificationStatus: "pending", submittedAt: timestamp, updatedAt: timestamp }) };
    }

    async function dashboard(userId) {
        const { db, profile } = await sellerForUser(userId, { approved: true });
        const sellerId = profile._id;
        const [products, pendingProducts, inventoryBatches, orders, activeStockers] = await Promise.all([
            db.collection("products").countDocuments({ sellerId }),
            db.collection("products").countDocuments({ sellerId, approvalStatus: "pending" }),
            db.collection("inventory_batches").countDocuments({ sellerId }),
            db.collection("orders").countDocuments({ "items.sellerId": sellerId }),
            db.collection("stocker_assignments").countDocuments({ sellerId, status: "active" })
        ]);
        return {
            seller: publicSeller(profile),
            counts: { products, pendingProducts, inventoryBatches, orders, activeStockers }
        };
    }

    async function validateInventoryScope(db, sellerId, inventoryIds) {
        if (!Array.isArray(inventoryIds) || inventoryIds.length > 500) {
            throw new SellerError(400, "assignedInventoryIds must be an array of at most 500 inventory IDs.", "INVALID_INVENTORY_SCOPE");
        }
        const uniqueIds = [...new Set(inventoryIds)];
        if (uniqueIds.some((id) => !ObjectId.isValid(id))) {
            throw new SellerError(400, "Every assigned inventory ID must be valid.", "INVALID_INVENTORY_SCOPE");
        }
        if (uniqueIds.length === 0) return [];
        const ids = uniqueIds.map((id) => new ObjectId(id));
        const found = await db.collection("inventory_batches").find({ sellerId, _id: { $in: ids } }).toArray();
        if (found.length !== ids.length) throw new SellerError(400, "Inventory scope may include only batches owned by this seller.", "INVALID_INVENTORY_SCOPE");
        return ids;
    }

    async function listStockers(userId) {
        const { db, profile } = await sellerForUser(userId, { approved: true });
        const assignments = await db.collection("stocker_assignments").find({ sellerId: profile._id, status: { $in: ["invited", "active"] } }).toArray();
        const stockerIds = assignments.map((assignment) => assignment.stockerUserId);
        const users = stockerIds.length ? await db.collection("users").find({ _id: { $in: stockerIds } }).toArray() : [];
        const byId = new Map(users.map((user) => [String(user._id), user]));
        return assignments.map((assignment) => {
            const user = byId.get(String(assignment.stockerUserId));
            return {
                stockerUserId: String(assignment.stockerUserId),
                email: user?.emailNormalized || "",
                displayName: user?.displayName || "",
                status: assignment.status,
                permissions: assignment.permissions,
                assignedInventoryIds: (assignment.assignedInventoryIds || []).map(String),
                createdAt: assignment.createdAt
            };
        });
    }

    async function assignStocker(userId, input, requestId) {
        const { db, profile } = await sellerForUser(userId, { approved: true });
        const stockerUserId = parseSellerId(input?.stockerUserId);
        if (stockerUserId.equals(profile.userId)) throw new SellerError(400, "A seller cannot assign their own account as a Stocker.", "INVALID_STOCKER");
        const stocker = await db.collection("users").findOne({ _id: stockerUserId, status: "active", roles: "STOCKER" });
        if (!stocker) throw new SellerError(404, "An active Stocker account was not found.", "STOCKER_NOT_FOUND");
        const permissions = validateStockerPermissions(input.permissions);
        const assignedInventoryIds = await validateInventoryScope(db, profile._id, input.assignedInventoryIds ?? []);
        const assignments = db.collection("stocker_assignments");
        const existing = await assignments.findOne({ sellerId: profile._id, stockerUserId });
        const timestamp = now();
        if (existing?.status === "active") throw new SellerError(409, "This Stocker is already assigned to the seller.", "ASSIGNMENT_EXISTS");
        if (existing) {
            const updateResult = await assignments.updateOne({ _id: existing._id, sellerId: profile._id, status: existing.status }, {
                $set: { status: "active", permissions, assignedInventoryIds, invitedBy: profile.userId, updatedAt: timestamp },
                $unset: { revokedAt: "" }
            });
            if (updateResult.modifiedCount !== 1) throw new SellerError(409, "The Stocker assignment changed during this request.", "ASSIGNMENT_STATE_CONFLICT");
        } else {
            try {
                await assignments.insertOne({
                    sellerId: profile._id,
                    stockerUserId,
                    status: "active",
                    permissions,
                    assignedInventoryIds,
                    invitedBy: profile.userId,
                    createdAt: timestamp,
                    updatedAt: timestamp
                });
            } catch (error) {
                if (error?.code === 11000) throw new SellerError(409, "This Stocker is already assigned to the seller.", "ASSIGNMENT_EXISTS");
                throw error;
            }
        }
        await audit(db, { actorId: userId, requestId, action: "seller.stocker.assigned", targetType: "stocker_assignment", targetId: `${profile._id}:${stockerUserId}`, changes: [{ field: "status", to: "active" }, { field: "permissions", to: permissions }] });
        return { stockerUserId: String(stockerUserId), status: "active", permissions, assignedInventoryIds: assignedInventoryIds.map(String) };
    }

    async function updateStocker(userId, stockerUserIdValue, input, requestId) {
        const { db, profile } = await sellerForUser(userId, { approved: true });
        const stockerUserId = parseSellerId(stockerUserIdValue);
        const assignment = await db.collection("stocker_assignments").findOne({ sellerId: profile._id, stockerUserId, status: "active" });
        if (!assignment) throw new SellerError(404, "Stocker assignment not found.", "ASSIGNMENT_NOT_FOUND");
        const permissions = validateStockerPermissions(input?.permissions);
        const assignedInventoryIds = await validateInventoryScope(db, profile._id, input.assignedInventoryIds ?? []);
        const timestamp = now();
        const result = await db.collection("stocker_assignments").updateOne(
            { _id: assignment._id, sellerId: profile._id, status: "active" },
            { $set: { permissions, assignedInventoryIds, updatedAt: timestamp } }
        );
        if (result.modifiedCount !== 1) throw new SellerError(409, "The Stocker assignment changed during this request.", "ASSIGNMENT_STATE_CONFLICT");
        await audit(db, { actorId: userId, requestId, action: "seller.stocker.updated", targetType: "stocker_assignment", targetId: `${profile._id}:${stockerUserId}`, changes: [{ field: "permissions", to: permissions }] });
        return { stockerUserId: String(stockerUserId), status: "active", permissions, assignedInventoryIds: assignedInventoryIds.map(String) };
    }

    async function revokeStocker(userId, stockerUserIdValue, requestId) {
        const { db, profile } = await sellerForUser(userId, { approved: true });
        const stockerUserId = parseSellerId(stockerUserIdValue);
        const timestamp = now();
        const result = await db.collection("stocker_assignments").updateOne(
            { sellerId: profile._id, stockerUserId, status: { $in: ["active", "invited"] } },
            { $set: { status: "revoked", revokedAt: timestamp, updatedAt: timestamp } }
        );
        if (result.modifiedCount !== 1) throw new SellerError(404, "Stocker assignment not found.", "ASSIGNMENT_NOT_FOUND");
        await audit(db, { actorId: userId, requestId, action: "seller.stocker.revoked", targetType: "stocker_assignment", targetId: `${profile._id}:${stockerUserId}`, changes: [{ field: "status", to: "revoked" }] });
        return { stockerUserId: String(stockerUserId), status: "revoked" };
    }

    async function listApplications({ status, limit = 50, page = 1 } = {}) {
        const db = await database();
        const filter = {};
        if (status) {
            if (!STATUS_TO_DB[status]) throw new SellerError(400, "status must be PENDING, APPROVED, REJECTED, or SUSPENDED.", "INVALID_STATUS");
            filter.verificationStatus = STATUS_TO_DB[status];
        }
        const safeLimit = Number(limit);
        const safePage = Number(page);
        if (!Number.isInteger(safeLimit) || safeLimit < 1 || safeLimit > 100 || !Number.isInteger(safePage) || safePage < 1) {
            throw new SellerError(400, "limit must be 1–100 and page must be a positive integer.", "INVALID_PAGINATION");
        }
        const profiles = await db.collection("seller_profiles").find(filter).sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).toArray();
        return profiles.map(publicSeller);
    }

    async function getApplicationById(sellerIdValue) {
        const db = await database();
        const profile = await db.collection("seller_profiles").findOne({ _id: parseSellerId(sellerIdValue) });
        if (!profile) throw new SellerError(404, "Seller profile not found.", "SELLER_NOT_FOUND");
        return publicSeller(profile);
    }

    async function review(sellerIdValue, actorId, requestId, action, input = {}) {
        const db = await database();
        const sellerId = parseSellerId(sellerIdValue);
        const profiles = db.collection("seller_profiles");
        const profile = await profiles.findOne({ _id: sellerId });
        if (!profile) throw new SellerError(404, "Seller profile not found.", "SELLER_NOT_FOUND");
        const timestamp = now();
        let from;
        let to;
        let set;
        let unset = {};
        if (action === "approve") {
            if (profile.verificationStatus !== "pending") throw new SellerError(409, "Only pending applications can be approved.", "INVALID_STATE_TRANSITION");
            const activeOwner = await db.collection("users").findOne({ _id: profile.userId, status: "active" });
            if (!activeOwner) throw new SellerError(409, "The seller account is not active.", "SELLER_ACCOUNT_INACTIVE");
            from = "pending"; to = "approved";
            set = { verificationStatus: to, approvedAt: timestamp, approvedBy: new ObjectId(actorId), reviewedAt: timestamp, reviewedBy: new ObjectId(actorId), updatedAt: timestamp };
            unset = { rejectionReason: "", rejectedAt: "", suspensionReason: "", suspendedAt: "", suspendedBy: "" };
        } else if (action === "reject") {
            if (profile.verificationStatus !== "pending") throw new SellerError(409, "Only pending applications can be rejected.", "INVALID_STATE_TRANSITION");
            from = "pending"; to = "rejected";
            set = { verificationStatus: to, rejectionReason: validateReason(input.reason), rejectedAt: timestamp, reviewedAt: timestamp, reviewedBy: new ObjectId(actorId), updatedAt: timestamp };
        } else if (action === "suspend") {
            if (profile.verificationStatus !== "approved") throw new SellerError(409, "Only approved sellers can be suspended.", "INVALID_STATE_TRANSITION");
            from = "approved"; to = "suspended";
            set = { verificationStatus: to, suspensionReason: validateReason(input.reason), suspendedAt: timestamp, suspendedBy: new ObjectId(actorId), reviewedAt: timestamp, reviewedBy: new ObjectId(actorId), updatedAt: timestamp };
        } else if (action === "restore") {
            if (profile.verificationStatus !== "suspended") throw new SellerError(409, "Only suspended sellers can be restored.", "INVALID_STATE_TRANSITION");
            from = "suspended"; to = "approved";
            set = { verificationStatus: to, reviewedAt: timestamp, reviewedBy: new ObjectId(actorId), updatedAt: timestamp };
            unset = { suspensionReason: "", suspendedAt: "", suspendedBy: "" };
        } else {
            throw new SellerError(400, "Unsupported seller review action.", "INVALID_ACTION");
        }

        const update = { $set: set };
        if (Object.keys(unset).length) update.$unset = unset;
        if (action === "approve") {
            const userUpdate = await db.collection("users").updateOne(
                { _id: profile.userId, status: "active" },
                { $addToSet: { roles: "SELLER" }, $set: { updatedAt: timestamp } }
            );
            if (userUpdate.matchedCount !== 1) throw new SellerError(409, "The seller account changed during approval.", "SELLER_ACCOUNT_INACTIVE");
        }
        const result = await profiles.updateOne({ _id: sellerId, verificationStatus: from }, update);
        if (result.modifiedCount !== 1) throw new SellerError(409, "The seller status changed during review. Please reload and retry.", "INVALID_STATE_TRANSITION");
        const auditAction = { approve: "seller.application.approved", reject: "seller.application.rejected", suspend: "seller.suspended", restore: "seller.restored" }[action];
        await audit(db, {
            actorId,
            requestId,
            action: auditAction,
            targetType: "seller_profile",
            targetId: sellerId,
            changes: [{ field: "verificationStatus", from, to }],
            metadata: action === "reject" ? { reason: set.rejectionReason } : action === "suspend" ? { reason: set.suspensionReason } : {}
        });
        return publicSeller({ ...profile, ...set, ...Object.fromEntries(Object.keys(unset).map((key) => [key, undefined])) });
    }

    return {
        getApplication,
        submitApplication,
        dashboard,
        listStockers,
        assignStocker,
        updateStocker,
        revokeStocker,
        listApplications,
        getApplicationById,
        review
    };
}
