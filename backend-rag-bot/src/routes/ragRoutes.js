import express from "express";
import {
    healthCheck,
    createAskQuestionController
} from "../controllers/ragController.js";

export function createRagRoutes({ llm, embeddings, healthHandler = healthCheck, askService }) {
    const router = express.Router();

    // Health Check API
    router.get("/", healthHandler);

    // Question API
    router.post("/api/ask", createAskQuestionController({ llm, embeddings, askService }));

    return router;
}
