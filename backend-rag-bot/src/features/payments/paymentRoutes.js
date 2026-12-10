import express from "express";
import { createAuthenticationMiddleware, requirePermission } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";
import { createCartRateLimit } from "../../http/middleware/cartRateLimit.js";
import { PaymentError } from "./paymentService.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
}

function paymentErrorHandler(error, req, res, next) {
    if (!(error instanceof PaymentError)) return next(error);
    const title =
        error.status === 400 ? "Bad Request"
        : error.status === 404 ? "Not Found"
        : error.status === 409 ? "Conflict"
        : error.status === 502 ? "Bad Gateway"
        : "Service Unavailable";
    return res.status(error.status).type("application/problem+json").json({
        type: "about:blank",
        title,
        status: error.status,
        detail: error.message,
        code: error.code,
        instance: req.originalUrl
    });
}

export function createBuyerPaymentRoutes({ authService, allowedOrigin, paymentService }) {
    const router = express.Router();
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);

    router.use(requireAuth, requirePermission("cart:manage:own"), createCartRateLimit());

    router.post("/razorpay/order", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const result = await paymentService.initiateRazorpayOrder(
            req.user.id,
            req.body || {},
            req.get("Idempotency-Key")
        );
        return res.status(result.replayed ? 200 : 201).json(result);
    }));

    router.post("/razorpay/verify", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const result = await paymentService.verifyPayment(req.user.id, req.body || {});
        return res.status(200).json(result);
    }));

    router.use(paymentErrorHandler);
    return router;
}

export function createPaymentWebhookRoutes({ paymentService }) {
    const router = express.Router();

    router.post(
        "/razorpay",
        express.raw({ type: "application/json", limit: "64kb" }),
        asyncRoute(async (req, res) => {
            const result = await paymentService.handleWebhook({
                rawBody: req.body,
                signature: req.get("X-Razorpay-Signature"),
                eventId: req.get("X-Razorpay-Event-Id")
            });
            return res.status(200).json(result);
        })
    );

    router.use(paymentErrorHandler);
    return router;
}
