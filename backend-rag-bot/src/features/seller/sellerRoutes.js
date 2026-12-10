import express from "express";
import { createAuthenticationMiddleware, requirePermission, requireRoles } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";
import { createSellerService, SellerError } from "./sellerService.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function errorHandler(error, req, res, next) {
    if (error instanceof SellerError) {
        const title = error.status === 400 ? "Bad Request" : error.status === 404 ? "Not Found" : error.status === 409 ? "Conflict" : error.status === 401 ? "Unauthorized" : "Request Error";
        return res.status(error.status).type("application/problem+json").json({
            type: "about:blank",
            title,
            status: error.status,
            detail: error.message,
            code: error.code
        });
    }
    next(error);
}

export function createSellerRoutes({ getDb, authService, allowedOrigin }) {
    const router = express.Router();
    const service = createSellerService({ getDb });
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);

    router.use(requireAuth);
    router.get("/onboarding", asyncRoute(async (req, res) => res.status(200).json({ seller: await service.getApplication(req.user.id) })));
    router.post("/onboarding", sameOrigin, csrfProtection, requireRoles("BUYER"), asyncRoute(async (req, res) => {
        const result = await service.submitApplication(req.user.id, req.body, req.requestId);
        return res.status(result.created ? 201 : 200).json(result);
    }));

    router.get("/dashboard", requireRoles("SELLER"), asyncRoute(async (req, res) => res.status(200).json(await service.dashboard(req.user.id))));
    router.get("/stockers", requireRoles("SELLER"), asyncRoute(async (req, res) => res.status(200).json({ stockers: await service.listStockers(req.user.id) })));
    router.post("/stockers", sameOrigin, csrfProtection, requireRoles("SELLER"), asyncRoute(async (req, res) => {
        return res.status(201).json({ assignment: await service.assignStocker(req.user.id, req.body, req.requestId) });
    }));
    router.put("/stockers/:stockerUserId", sameOrigin, csrfProtection, requireRoles("SELLER"), asyncRoute(async (req, res) => {
        return res.status(200).json({ assignment: await service.updateStocker(req.user.id, req.params.stockerUserId, req.body, req.requestId) });
    }));
    router.delete("/stockers/:stockerUserId", sameOrigin, csrfProtection, requireRoles("SELLER"), asyncRoute(async (req, res) => {
        return res.status(200).json({ assignment: await service.revokeStocker(req.user.id, req.params.stockerUserId, req.requestId) });
    }));

    router.use(errorHandler);
    return router;
}

export function createAdminSellerRoutes({ getDb, authService, allowedOrigin }) {
    const router = express.Router();
    const service = createSellerService({ getDb });
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);

    router.use(requireAuth, requirePermission("sellers:review"));
    router.get("/", asyncRoute(async (req, res) => {
        return res.status(200).json({ sellers: await service.listApplications(req.query) });
    }));
    router.get("/:sellerId", asyncRoute(async (req, res) => {
        return res.status(200).json({ seller: await service.getApplicationById(req.params.sellerId) });
    }));
    router.post("/:sellerId/approve", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        return res.status(200).json({ seller: await service.review(req.params.sellerId, req.user.id, req.requestId, "approve") });
    }));
    router.post("/:sellerId/reject", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        return res.status(200).json({ seller: await service.review(req.params.sellerId, req.user.id, req.requestId, "reject", req.body) });
    }));
    router.post("/:sellerId/suspend", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        return res.status(200).json({ seller: await service.review(req.params.sellerId, req.user.id, req.requestId, "suspend", req.body) });
    }));
    router.post("/:sellerId/restore", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        return res.status(200).json({ seller: await service.review(req.params.sellerId, req.user.id, req.requestId, "restore") });
    }));

    router.use(errorHandler);
    return router;
}
