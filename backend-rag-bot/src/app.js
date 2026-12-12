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
import { createAdminProductLabelRoutes, createSellerProductRoutes, createPublicCatalogRoutes } from "./features/catalog/productRoutes.js";
import { createSellerInventoryRoutes, createStockerInventoryRoutes } from "./features/inventory/inventoryRoutes.js";
import { createBuyerCartRoutes } from "./features/cart/cartRoutes.js";
import { createCartService } from "./features/cart/cartService.js";
import { createBuyerCheckoutRoutes } from "./features/checkout/checkoutRoutes.js";
import { createCheckoutService } from "./features/checkout/checkoutService.js";
import { createBuyerPaymentRoutes, createPaymentWebhookRoutes } from "./features/payments/paymentRoutes.js";
import { createPaymentService, createRazorpayClient } from "./features/payments/paymentService.js";
import { createSellerAnalyticsRoutes, createAdminAnalyticsRoutes } from "./features/analytics/analyticsRoutes.js";
import { createAIConversationService } from "./features/ai/aiConversationService.js";
import { createAIAdminSettingsRoutes, createAIRoutes } from "./features/ai/aiRoutes.js";
import { createAIOrchestrator, AIError } from "./features/ai/aiOrchestrator.js";
import { createAgentRegistry } from "./features/ai/agentRegistry.js";
import { createAISettingsService } from "./features/ai/aiSettingsService.js";
import { createAIToolRegistry } from "./features/ai/aiToolRegistry.js";
import { createProductService } from "./features/catalog/productService.js";

export function createApp({
    llm,
    embeddings,
    config = {},
    healthHandler,
    askService,
    getMarketplaceDb,
    quoteFx,
    razorpayClient,
    createAIModel,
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
        const aiSettingsService = createAISettingsService({ getDb: getMarketplaceDb });
        const aiConversationService = createAIConversationService({ getDb: getMarketplaceDb });
        const productService = createProductService({ getDb: getMarketplaceDb });
        const cartService = createCartService({ getDb: getMarketplaceDb });
        const modelFactory = createAIModel || (llm
            ? () => llm
            : () => { throw new AIError(503, "Gemini model is not configured.", "AI_MODEL_UNAVAILABLE"); });
        const aiOrchestrator = createAIOrchestrator({
            settingsService: aiSettingsService,
            conversationService: aiConversationService,
            agentRegistry: createAgentRegistry(),
            toolRegistry: createAIToolRegistry({
                getDb: getMarketplaceDb,
                checkoutService,
                productService,
                getNutritionProfile: authService.getCustomerNutritionProfile,
                cartService
            }),
            modelFactory
        });
        app.use("/api/ai", createAIRoutes({
            authService,
            allowedOrigin: config.corsOrigin || "http://localhost:5173",
            aiSettingsService,
            aiConversationService,
            aiOrchestrator
        }));
        app.use("/api/admin/app-settings/ai-assistant", createAIAdminSettingsRoutes({
            authService,
            allowedOrigin: config.corsOrigin || "http://localhost:5173",
            aiSettingsService
        }));
        app.locals.checkoutService = checkoutService;
        app.use("/api/seller/products", createSellerProductRoutes(sellerRouteOptions));
        app.use("/api/admin/products", createAdminProductLabelRoutes(sellerRouteOptions));
        app.use("/api/seller/inventory", createSellerInventoryRoutes(sellerRouteOptions));
        app.use("/api/seller/analytics", createSellerAnalyticsRoutes(sellerRouteOptions));
        app.use("/api/stocker/inventory", createStockerInventoryRoutes(sellerRouteOptions));
        app.use("/api/cart", createBuyerCartRoutes({
            getDb: getMarketplaceDb,
            authService,
            allowedOrigin: config.corsOrigin || "http://localhost:5173",
            cartService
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
