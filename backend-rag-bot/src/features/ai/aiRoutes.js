import express from "express";
import { createAuthenticationMiddleware, requirePermission } from "../../http/middleware/authentication.js";
import { createSameOriginMiddleware, csrfProtection } from "../../http/middleware/csrfProtection.js";
import { createRagRateLimit } from "../../http/middleware/ragRateLimit.js";
import { AIConversationError } from "./aiConversationService.js";
import { AIError } from "./aiOrchestrator.js";
import { AISettingsError, publicAISettings } from "./aiSettingsService.js";

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function errorHandler(error, req, res, next) {
    if (!(error instanceof AIConversationError) && !(error instanceof AIError) && !(error instanceof AISettingsError)) return next(error);
    const title = error.status === 400 ? "Bad Request"
        : error.status === 401 ? "Unauthorized"
            : error.status === 403 ? "Forbidden"
                : error.status === 404 ? "Not Found"
                    : error.status === 429 ? "Too Many Requests" : "AI Service Error";
    return res.status(error.status).type("application/problem+json").json({
        type: "about:blank",
        title,
        status: error.status,
        detail: error.message,
        code: error.code,
        instance: req.originalUrl
    });
}

export function createAIRoutes({ authService, allowedOrigin, aiSettingsService, aiConversationService, aiOrchestrator }) {
    const router = express.Router();
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);
    router.use(requireAuth, requirePermission("ai:use"));
    router.get("/config", asyncRoute(async (_req, res) => {
        const settings = await aiSettingsService.getSettings();
        return res.status(200).json(publicAISettings(settings));
    }));
    router.get("/conversations", asyncRoute(async (req, res) => {
        const settings = await aiSettingsService.getSettings();
        if (!settings.memory.enabled) return res.status(200).json({ items: [] });
        return res.status(200).json({ items: await aiConversationService.getConversations(req.user.id) });
    }));
    router.post("/conversations", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const settings = await aiSettingsService.getSettings();
        if (!settings.memory.enabled) {
            throw new AIConversationError(409, "Conversation memory is disabled.", "AI_MEMORY_DISABLED");
        }
        const conversation = await aiConversationService.createConversation(req.user.id, req.body?.title);
        return res.status(201).json({ conversation });
    }));
    router.get("/conversations/:conversationId", asyncRoute(async (req, res) => {
        const settings = await aiSettingsService.getSettings();
        if (!settings.memory.enabled) throw new AIConversationError(404, "Conversation was not found.", "CONVERSATION_NOT_FOUND");
        const conversation = await aiConversationService.getConversation(req.user.id, req.params.conversationId);
        return res.status(200).json({ conversation });
    }));
    router.get("/conversations/:conversationId/messages", asyncRoute(async (req, res) => {
        const settings = await aiSettingsService.getSettings();
        if (!settings.memory.enabled) return res.status(200).json({ items: [] });
        return res.status(200).json({
            items: await aiConversationService.getConversationMessages(req.user.id, req.params.conversationId, Number(req.query.limit || 100))
        });
    }));
    router.delete("/conversations/:conversationId", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const settings = await aiSettingsService.getSettings();
        if (!settings.memory.enabled) throw new AIConversationError(404, "Conversation was not found.", "CONVERSATION_NOT_FOUND");
        return res.status(200).json(await aiConversationService.deleteConversation(req.user.id, req.params.conversationId));
    }));
    router.post("/chat", sameOrigin, csrfProtection, createRagRateLimit({ max: 20 }), asyncRoute(async (req, res) => {
        const result = await aiOrchestrator.chat({
            customerId: req.user.id,
            user: req.user,
            message: req.body?.message,
            conversationId: req.body?.conversationId || null,
            cartAction: req.body?.cartAction || null,
            requestId: req.requestId
        });
        return res.status(200).json(result);
    }));
    router.use(errorHandler);
    return router;
}

export function createAIAdminSettingsRoutes({ authService, allowedOrigin, aiSettingsService }) {
    const router = express.Router();
    const { requireAuth } = createAuthenticationMiddleware(authService);
    const sameOrigin = createSameOriginMiddleware(allowedOrigin);
    router.use(requireAuth, requirePermission("ai:settings:manage"));

    router.get("/", asyncRoute(async (_req, res) => {
        const [settings, availableModels] = await Promise.all([
            aiSettingsService.getSettings(),
            aiSettingsService.getAvailableModels()
        ]);
        return res.status(200).json({ settings, availableModels });
    }));
    router.put("/", sameOrigin, csrfProtection, asyncRoute(async (req, res) => {
        const reset = req.body?.reset === true;
        const settings = reset
            ? await aiSettingsService.resetSettings()
            : await aiSettingsService.saveSettings(req.body?.settings);
        return res.status(200).json({ settings, availableModels: await aiSettingsService.getAvailableModels() });
    }));
    router.use(errorHandler);
    return router;
}
