import express from "express";
import { errorHandler } from "./http/middleware/errorHandler.js";
import { notFound } from "./http/middleware/notFound.js";
import { requestId } from "./http/middleware/requestId.js";
import { createCorsMiddleware } from "./http/middleware/cors.js";
import { createRagRateLimit } from "./http/middleware/ragRateLimit.js";
import { createRagRoutes } from "./routes/ragRoutes.js";
import { createAuthRoutes } from "./features/auth/authRoutes.js";
import { createAuthRateLimit } from "./http/middleware/authRateLimit.js";
import { createAuthService } from "./features/auth/authService.js";
import { createSellerRoutes, createAdminSellerRoutes } from "./features/seller/sellerRoutes.js";
import { createSellerProductRoutes, createPublicCatalogRoutes } from "./features/catalog/productRoutes.js";
import { createSellerInventoryRoutes, createStockerInventoryRoutes } from "./features/inventory/inventoryRoutes.js";
import { createBuyerCartRoutes } from "./features/cart/cartRoutes.js";
import { createBuyerCheckoutRoutes } from "./features/checkout/checkoutRoutes.js";
import { createCheckoutService } from "./features/checkout/checkoutService.js";
import { createBuyerPaymentRoutes, createPaymentWebhookRoutes } from "./features/payments/paymentRoutes.js";
import { createPaymentService, createRazorpayClient } from "./features/payments/paymentService.js";
import { createSellerAnalyticsRoutes, createAdminAnalyticsRoutes } from "./features/analytics/analyticsRoutes.js";

export function createApp({
    llm,
    embeddings,
    config = {},
    healthHandler,
    askService,
    getMarketplaceDb,
    quoteFx,
    razorpayClient,
    authConfig = config.auth
} = {}) {
    const app = express();
    app.disable("x-powered-by");
    app.use(requestId);
    app.use(createCorsMiddleware(config.corsOrigin || "http://localhost:5173"));
    let paymentService;
    if (typeof getMarketplaceDb === "function" && authConfig?.jwtSecret) {
        const resolvedRazorpayClient = razorpayClient || createRazorpayClient(config.razorpay);
        paymentService = createPaymentService({
            getDb: getMarketplaceDb,
            razorpayClient: resolvedRazorpayClient,
            reservationMinutes: config.inventoryReservationMinutes || 15
        });
        app.use("/api/webhooks", createPaymentWebhookRoutes({ paymentService }));
    }
    app.use(express.json({ limit: "10kb" }));
    if (typeof getMarketplaceDb === "function" && authConfig?.jwtSecret) {
        const authService = createAuthService({ getDb: getMarketplaceDb, config: authConfig });
        app.use("/api/auth", createAuthRateLimit({ max: authConfig.rateLimitMax || 10 }));
        app.use("/api/auth", createAuthRoutes({
            getDb: getMarketplaceDb,
            config: authConfig,
            allowedOrigin: config.corsOrigin || "http://localhost:5173",
            authService
        }));
        const sellerRouteOptions = {
            getDb: getMarketplaceDb,
            authService,
            allowedOrigin: config.corsOrigin || "http://localhost:5173"
        };
        const checkoutService = createCheckoutService({
            getDb: getMarketplaceDb,
            quoteFx,
            reservationMinutes: config.inventoryReservationMinutes || 15
        });
        app.locals.checkoutService = checkoutService;
        app.use("/api/seller/products", createSellerProductRoutes(sellerRouteOptions));
        app.use("/api/seller/inventory", createSellerInventoryRoutes(sellerRouteOptions));
        app.use("/api/seller/analytics", createSellerAnalyticsRoutes(sellerRouteOptions));
        app.use("/api/stocker/inventory", createStockerInventoryRoutes(sellerRouteOptions));
        app.use("/api/cart", createBuyerCartRoutes({
            getDb: getMarketplaceDb,
            authService,
            allowedOrigin: config.corsOrigin || "http://localhost:5173"
        }));
        app.use("/api/checkout", createBuyerCheckoutRoutes({
            authService,
            allowedOrigin: config.corsOrigin || "http://localhost:5173",
            checkoutService
        }));
        app.use("/api/payments", createBuyerPaymentRoutes({
            authService,
            allowedOrigin: config.corsOrigin || "http://localhost:5173",
            paymentService
        }));
        app.use("/api/seller", createSellerRoutes(sellerRouteOptions));
        app.use("/api/admin/sellers", createAdminSellerRoutes(sellerRouteOptions));
        app.use("/api/admin/analytics", createAdminAnalyticsRoutes(sellerRouteOptions));
        app.use("/api/catalog", createPublicCatalogRoutes({ getDb: getMarketplaceDb }));
    }
    app.use("/api/ask", createRagRateLimit({ max: config.rateLimitMax || 30 }));
    app.use("/", createRagRoutes({ llm, embeddings, healthHandler, askService }));
    app.use(notFound);
    app.use(errorHandler);
    return app;
}
