import express from "express";
import { createAuthenticationMiddleware, requireRoles } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";
import { createInventoryService, InventoryError } from "./inventoryService.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function inventoryErrorHandler(error, req, res, next) {
    if (error instanceof InventoryError) {
        const title = error.status === 400 ? "Bad Request" : error.status === 404 ? "Not Found" : error.status === 409 ? "Conflict" : "Request Error";
        return res.status(error.status).type("application/problem+json").json({
            type: "about:blank", title, status: error.status, detail: error.message, code: error.code
        });
    }
    next(error);
}

export function createSellerInventoryRoutes({ getDb, authService, allowedOrigin }) {
    const router = express.Router();
    const service = createInventoryService({ getDb });
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);
    router.use(requireAuth, requireRoles("SELLER"));

    router.get("/", asyncRoute(async (req, res) => res.status(200).json(await service.listSeller(req.user.id, req.query))));
    router.get("/variants", asyncRoute(async (req, res) => res.status(200).json({ variants: await service.listSellerVariants(req.user.id) })));
    router.post("/batches", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const batch = await service.createBatch(req.user.id, req.body, req.requestId);
        return res.status(201).json({ batch });
    }));
    router.get("/batches/:batchId", asyncRoute(async (req, res) => res.status(200).json({ batch: await service.getSellerBatch(req.user.id, req.params.batchId) })));
    router.patch("/batches/:batchId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        return res.status(200).json({ batch: await service.updateSellerBatch(req.user.id, req.params.batchId, req.body, req.requestId) });
    }));

    router.use(inventoryErrorHandler);
    return router;
}

export function createStockerInventoryRoutes({ getDb, authService, allowedOrigin }) {
    const router = express.Router();
    const service = createInventoryService({ getDb });
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);
    router.use(requireAuth, requireRoles("STOCKER"));

    router.get("/", asyncRoute(async (req, res) => res.status(200).json(await service.listStocker(req.user.id, req.query))));
    router.get("/:batchId", asyncRoute(async (req, res) => res.status(200).json({ batch: await service.getStockerBatch(req.user.id, req.params.batchId) })));
    router.patch("/:batchId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        return res.status(200).json({ batch: await service.updateStockerBatch(req.user.id, req.params.batchId, req.body, req.requestId) });
    }));

    router.use(inventoryErrorHandler);
    return router;
}
