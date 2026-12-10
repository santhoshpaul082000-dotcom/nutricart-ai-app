import { ObjectId } from "mongodb";
import { ACCESS_COOKIE } from "../../features/auth/authTokens.js";

export function readCookies(header = "") {
    const cookies = {};
    for (const part of header.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 1) continue;
        const key = part.slice(0, separator).trim();
        const value = part.slice(separator + 1).trim();
        try {
            cookies[key] = decodeURIComponent(value);
        } catch {
            cookies[key] = "";
        }
    }
    return cookies;
}

export function createAuthenticationMiddleware(authService) {
    const authenticate = async (req, _res, next) => {
        try {
            const token = readCookies(req.headers.cookie)[ACCESS_COOKIE];
            const identity = await authService.authenticate(token);
            if (!identity) return resUnauthorized(next);
            req.user = identity.user;
            req.userRecord = identity.userRecord;
            req.authSession = identity.session;
            next();
        } catch (error) {
            next(error);
        }
    };

    return {
        authenticate,
        requireAuth: authenticate
    };
}

function resUnauthorized(next) {
    const error = new Error("Authentication is required.");
    error.status = 401;
    error.code = "UNAUTHORIZED";
    next(error);
}

export function requireRoles(...allowedRoles) {
    return (req, res, next) => {
        if (!req.user) return res.status(401).json({ type: "about:blank", title: "Unauthorized", status: 401, detail: "Authentication is required." });
        if (allowedRoles.includes("ADMIN") && req.user?.roles?.includes("ADMIN")) {
            return res.status(403).json({ type: "about:blank", title: "Forbidden", status: 403, detail: "An explicit administrator permission is required." });
        }
        if (allowedRoles.some((role) => req.user?.roles?.includes(role))) return next();
        return res.status(403).json({ type: "about:blank", title: "Forbidden", status: 403, detail: "You do not have permission to perform this action." });
    };
}

export function requirePermission(permission) {
    return (req, res, next) => {
        if (!req.user) return res.status(401).json({ type: "about:blank", title: "Unauthorized", status: 401, detail: "Authentication is required." });
        if (req.user?.roles?.includes("ADMIN") && (req.user.permissions?.includes(permission) || req.user.permissions?.includes("*"))) {
            return next();
        }
        return res.status(403).json({ type: "about:blank", title: "Forbidden", status: 403, detail: "You do not have permission to perform this action." });
    };
}

export function requireOwner({ ownerIdParam = "userId", adminPermission } = {}) {
    return (req, res, next) => {
        if (!req.user) return res.status(401).json({ type: "about:blank", title: "Unauthorized", status: 401, detail: "Authentication is required." });
        const ownerId = req.params[ownerIdParam];
        const isOwner = req.user?.roles?.includes("BUYER") && ownerId === req.user.id;
        const isAuthorizedAdmin = adminPermission && req.user?.roles?.includes("ADMIN")
            && (req.user.permissions?.includes(adminPermission) || req.user.permissions?.includes("*"));
        if (isOwner || isAuthorizedAdmin) return next();
        return res.status(404).json({ type: "about:blank", title: "Not Found", status: 404, detail: "The requested resource was not found." });
    };
}

export function requireSellerScope({ getDb, sellerIdParam = "sellerId", permission, inventoryIdParam } = {}) {
    return async (req, res, next) => {
        try {
            if (!req.user) return res.status(401).json({ type: "about:blank", title: "Unauthorized", status: 401, detail: "Authentication is required." });
            const database = await getDb();
            const requestedSellerId = req.params[sellerIdParam];
            if (!ObjectId.isValid(requestedSellerId)) {
                return res.status(404).json({ type: "about:blank", title: "Not Found", status: 404, detail: "The requested resource was not found." });
            }
            const sellerId = new ObjectId(requestedSellerId);
            const userId = new ObjectId(req.user.id);

            if (req.user.roles.includes("ADMIN")) {
                const granted = req.user.permissions?.includes(permission) || req.user.permissions?.includes("*");
                if (granted) return next();
            } else if (req.user.roles.includes("SELLER")) {
                const profile = await database.collection("seller_profiles").findOne({ userId, _id: sellerId });
                if (profile) return next();
            } else if (req.user.roles.includes("STOCKER")) {
                const assignment = await database.collection("stocker_assignments").findOne({
                    sellerId,
                    stockerUserId: userId,
                    status: "active",
                    permissions: permission
                });
                if (assignment) {
                    const inventoryId = req.params[inventoryIdParam];
                    const inventoryScope = assignment.assignedInventoryIds;
                    if (!inventoryId || inventoryScope === undefined
                        || inventoryScope.some((id) => String(id) === inventoryId)) return next();
                }
            }

            return res.status(404).json({ type: "about:blank", title: "Not Found", status: 404, detail: "The requested resource was not found." });
        } catch (error) {
            next(error);
        }
    };
}
