import express from "express";
import { errorHandler } from "./http/middleware/errorHandler.js";
import { notFound } from "./http/middleware/notFound.js";
import { requestId } from "./http/middleware/requestId.js";
import { createCorsMiddleware } from "./http/middleware/cors.js";
import { createRagRateLimit } from "./http/middleware/ragRateLimit.js";
import { createRagRoutes } from "./routes/ragRoutes.js";
import { createAuthRoutes } from "./features/auth/authRoutes.js";
import { createAuthRateLimit } from "./http/middleware/authRateLimit.js";

export function createApp({
    llm,
    embeddings,
    config = {},
    healthHandler,
    askService,
    getMarketplaceDb,
    authConfig = config.auth
} = {}) {
    const app = express();
    app.disable("x-powered-by");
    app.use(requestId);
    app.use(createCorsMiddleware(config.corsOrigin || "http://localhost:5173"));
    app.use(express.json({ limit: "10kb" }));
    if (typeof getMarketplaceDb === "function" && authConfig?.jwtSecret) {
        app.use("/api/auth", createAuthRateLimit({ max: authConfig.rateLimitMax || 10 }));
        app.use("/api/auth", createAuthRoutes({
            getDb: getMarketplaceDb,
            config: authConfig,
            allowedOrigin: config.corsOrigin || "http://localhost:5173"
        }));
    }
    app.use("/api/ask", createRagRateLimit({ max: config.rateLimitMax || 30 }));
    app.use("/", createRagRoutes({ llm, embeddings, healthHandler, askService }));
    app.use(notFound);
    app.use(errorHandler);
    return app;
}
