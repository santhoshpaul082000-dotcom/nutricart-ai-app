import express from "express";
import { errorHandler } from "./http/middleware/errorHandler.js";
import { notFound } from "./http/middleware/notFound.js";
import { requestId } from "./http/middleware/requestId.js";
import { createCorsMiddleware } from "./http/middleware/cors.js";
import { createRagRateLimit } from "./http/middleware/ragRateLimit.js";
import { createRagRoutes } from "./routes/ragRoutes.js";

export function createApp({
    llm,
    embeddings,
    config = {},
    healthHandler,
    askService
} = {}) {
    const app = express();
    app.disable("x-powered-by");
    app.use(requestId);
    app.use(createCorsMiddleware(config.corsOrigin || "http://localhost:5173"));
    app.use(express.json({ limit: "10kb" }));
    app.use("/api/ask", createRagRateLimit({ max: config.rateLimitMax || 30 }));
    app.use("/", createRagRoutes({ llm, embeddings, healthHandler, askService }));
    app.use(notFound);
    app.use(errorHandler);
    return app;
}
