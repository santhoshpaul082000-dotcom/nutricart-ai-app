import express from "express";
import { createAuthenticationMiddleware, requirePermission } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";
import { createCartRateLimit } from "../../http/middleware/cartRateLimit.js";
import { CheckoutError } from "./checkoutService.js";

function asyncRoute(handler) { return (req, res, next) => Promise.resolve(handler(req, res)).catch(next); }

function checkoutErrorHandler(error, req, res, next) {
    if (!(error instanceof CheckoutError)) return next(error);
    const title = error.status === 400 ? "Bad Request" : error.status === 404 ? "Not Found" : error.status === 409 ? "Conflict" : error.status === 429 ? "Too Many Requests" : "Service Unavailable";
    return res.status(error.status).type("application/problem+json").json({
        type: "about:blank", title, status: error.status, detail: error.message, code: error.code, instance: req.originalUrl
    });
}

export function createBuyerCheckoutRoutes({ authService, allowedOrigin, checkoutService }) {
    const router = express.Router();
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);
    router.use(requireAuth, requirePermission("cart:manage:own"), createCartRateLimit());
    router.post("/", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const result = await checkoutService.completeCheckout(req.user.id, req.body, req.get("Idempotency-Key"));
        return res.status(result.replayed ? 200 : 201).json(result);
    }));
    router.post("/:orderId/cancel", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        await checkoutService.cancelCheckout(req.user.id, req.params.orderId);
        return res.status(200).json({ checkout: await checkoutService.getCheckout(req.user.id, req.params.orderId) });
    }));
    router.get("/:orderId", asyncRoute(async (req, res) => res.status(200).json({ checkout: await checkoutService.getCheckout(req.user.id, req.params.orderId) })));
    router.use(checkoutErrorHandler);
    return router;
}
