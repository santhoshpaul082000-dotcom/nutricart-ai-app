import express from "express";
import { createAuthenticationMiddleware, requirePermission } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";
import { createCartRateLimit } from "../../http/middleware/cartRateLimit.js";
import { CartError, createCartService } from "./cartService.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function cartErrorHandler(error, req, res, next) {
    if (!(error instanceof CartError)) return next(error);
    const title = error.status === 400 ? "Bad Request" : error.status === 404 ? "Not Found" : error.status === 409 ? "Conflict" : error.status >= 500 ? "Service Unavailable" : "Request Error";
    return res.status(error.status).type("application/problem+json").json({
        type: "about:blank", title, status: error.status, detail: error.message, code: error.code, instance: req.originalUrl
    });
}

export function createBuyerCartRoutes({ getDb, authService, allowedOrigin, cartService }) {
    const router = express.Router();
    const service = cartService || createCartService({ getDb });
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);
    router.use(requireAuth, requirePermission("cart:manage:own"), createCartRateLimit());

    router.get("/", asyncRoute(async (req, res) => res.status(200).json({ cart: await service.getCart(req.user.id) })));
    router.post("/items", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ cart: await service.addItem(req.user.id, req.body) })));
    router.patch("/items/:itemId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const cart = await service.updateItem(req.user.id, req.params.itemId, req.body);
        const item = cart.items.find((entry) => entry.itemId === req.params.itemId);
        return res.status(200).json({ cart, item: item || null });
    }));
    router.delete("/items/:itemId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ cart: await service.removeItem(req.user.id, req.params.itemId) })));
    router.delete("/", sameOrigin, csrfProtection, asyncRoute(async (req, res) => res.status(200).json({ cart: await service.clearCart(req.user.id) })));
    router.use(cartErrorHandler);
    return router;
}
