import assert from "node:assert/strict";
import express from "express";
import { after, before, test } from "node:test";
import { createAIConversationService } from "../src/features/ai/aiConversationService.js";
import { createAIAdminSettingsRoutes, createAIRoutes } from "../src/features/ai/aiRoutes.js";
import { createAISettingsService } from "../src/features/ai/aiSettingsService.js";
import { ACCESS_COOKIE } from "../src/features/auth/authTokens.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

const db = createMemoryAuthDatabase();
const customerId = "64b000000000000000000001";
const otherCustomerId = "64b000000000000000000002";
const identities = {
    buyer: { user: { id: customerId, roles: ["BUYER"], permissions: [] } },
    otherBuyer: { user: { id: otherCustomerId, roles: ["BUYER"], permissions: [] } },
    admin: { user: { id: "64b000000000000000000003", roles: ["ADMIN"], permissions: [] } },
    settingsAdmin: { user: { id: "64b000000000000000000004", roles: ["ADMIN"], permissions: ["ai:settings:manage"] } }
};
const authService = { authenticate: async (token) => identities[token] || null };
const settingsService = createAISettingsService({ getDb: async () => db, env: { LLM_MODEL: "gemini-test" } });
const conversationService = createAIConversationService({ getDb: async () => db });
let server;
let baseUrl;
let lastChatRequest;

function headers(token, csrf = false) {
    return {
        Cookie: `${ACCESS_COOKIE}=${token}${csrf ? "; nc_csrf=test-csrf" : ""}`,
        Origin: "http://localhost:5173",
        ...(csrf ? { "X-CSRF-Token": "test-csrf" } : {})
    };
}

before(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/ai", createAIRoutes({
        authService,
        allowedOrigin: "http://localhost:5173",
        aiSettingsService: settingsService,
        aiConversationService: conversationService,
        aiOrchestrator: {
            chat: async (request) => {
                lastChatRequest = request;
                return {
                    conversationId: null,
                    response: { text: `Answer for ${request.customerId}: ${request.message}`, messageType: "text", metadata: {} }
                };
            }
        }
    }));
    app.use("/api/admin/app-settings/ai-assistant", createAIAdminSettingsRoutes({
        authService,
        allowedOrigin: "http://localhost:5173",
        aiSettingsService: settingsService
    }));
    app.use((error, _req, res, _next) => res.status(error.status || 500).json({ detail: error.message, code: error.code }));
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
});

test("customer AI routes require authentication and expose no model credentials", async () => {
    const unauthorized = await fetch(`${baseUrl}/api/ai/config`);
    assert.equal(unauthorized.status, 401);

    const configResponse = await fetch(`${baseUrl}/api/ai/config`, { headers: headers("buyer") });
    assert.equal(configResponse.status, 200);
    const config = await configResponse.json();
    assert.equal(config.enabled, true);
    assert.equal(Object.hasOwn(config, "model"), false);
    assert.equal(JSON.stringify(config).includes("apiKey"), false);
});

test("chat mutations enforce same-origin CSRF and use the authenticated customer identity", async () => {
    const blocked = await fetch(`${baseUrl}/api/ai/chat`, {
        method: "POST",
        headers: { Cookie: `${ACCESS_COOKIE}=buyer`, "Content-Type": "application/json", Origin: "http://localhost:5173" },
        body: JSON.stringify({ message: "Show my orders." })
    });
    assert.equal(blocked.status, 403);

    const response = await fetch(`${baseUrl}/api/ai/chat`, {
        method: "POST",
        headers: { ...headers("buyer", true), "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Show my orders." })
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.response.text, `Answer for ${customerId}: Show my orders.`);
});

test("chat route forwards cart actions with the authenticated buyer identity", async () => {
    const cartAction = {
        type: "add",
        productId: "64b000000000000000000010",
        variantId: "64b000000000000000000011",
        quantity: 2
    };
    const response = await fetch(`${baseUrl}/api/ai/chat`, {
        method: "POST",
        headers: { ...headers("buyer", true), "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Add this product.", cartAction })
    });

    assert.equal(response.status, 200);
    assert.equal(lastChatRequest.customerId, customerId);
    assert.deepEqual(lastChatRequest.cartAction, cartAction);
});

test("conversation endpoints isolate customer data", async () => {
    const createdResponse = await fetch(`${baseUrl}/api/ai/conversations`, {
        method: "POST",
        headers: { ...headers("buyer", true), "Content-Type": "application/json" },
        body: JSON.stringify({ title: "My private conversation" })
    });
    assert.equal(createdResponse.status, 201);
    const { conversation } = await createdResponse.json();

    const own = await fetch(`${baseUrl}/api/ai/conversations/${conversation.id}`, { headers: headers("buyer") });
    const other = await fetch(`${baseUrl}/api/ai/conversations/${conversation.id}`, { headers: headers("otherBuyer") });
    assert.equal(own.status, 200);
    assert.equal(other.status, 404);
});

test("admin AI settings require the explicit settings permission", async () => {
    const denied = await fetch(`${baseUrl}/api/admin/app-settings/ai-assistant`, { headers: headers("admin") });
    assert.equal(denied.status, 403);

    const allowed = await fetch(`${baseUrl}/api/admin/app-settings/ai-assistant`, { headers: headers("settingsAdmin") });
    assert.equal(allowed.status, 200);
    const body = await allowed.json();
    assert.equal(body.settings.model.model, "gemini-test");
    assert.equal(JSON.stringify(body).includes("GOOGLE_API_KEY"), false);

    const updated = await fetch(`${baseUrl}/api/admin/app-settings/ai-assistant`, {
        method: "PUT",
        headers: { ...headers("settingsAdmin", true), "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { ui: { floatingWidget: false } } })
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).settings.ui.floatingWidget, false);
});
