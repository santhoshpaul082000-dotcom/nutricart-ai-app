import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "../../../shared/api/apiClient.js";
import { aiApi } from "./aiApi.js";

vi.mock("../../../shared/api/apiClient.js", () => ({
  apiRequest: vi.fn(),
}));

afterEach(() => vi.clearAllMocks());

describe("AI API contract", () => {
  it("uses the public config, chat, and conversation routes with contract bodies", async () => {
    await aiApi.getConfig();
    await aiApi.chat("hello");
    await aiApi.chat("again", "conversation/1");
    await aiApi.chat("Add selected product.", "conversation/1", {
      type: "add", productId: "product-1", variantId: "variant-1", quantity: 2,
    });
    await aiApi.listConversations();
    await aiApi.createConversation();
    await aiApi.getMessages("conversation/1");
    await aiApi.deleteConversation("conversation/1");

    expect(apiRequest.mock.calls).toEqual([
      ["/api/ai/config"],
      ["/api/ai/chat", { method: "POST", body: { message: "hello" } }],
      ["/api/ai/chat", { method: "POST", body: { message: "again", conversationId: "conversation/1" } }],
      ["/api/ai/chat", { method: "POST", body: { message: "Add selected product.", conversationId: "conversation/1", cartAction: {
        type: "add", productId: "product-1", variantId: "variant-1", quantity: 2,
      } } }],
      ["/api/ai/conversations"],
      ["/api/ai/conversations", { method: "POST" }],
      ["/api/ai/conversations/conversation%2F1/messages"],
      ["/api/ai/conversations/conversation%2F1", { method: "DELETE" }],
    ]);
  });

  it("loads admin settings and updates them with the required settings wrapper", async () => {
    const settings = {
      enabled: true,
      ui: { floatingWidget: true, fullPageAssistant: false },
      memory: { enabled: false, contextLimit: 20, summarizationEnabled: true },
      model: { provider: "gemini", model: "model-a", temperature: 0.4, maxTokens: 2048 },
      agents: { order: { enabled: true, tools: { getCustomerOrders: true } } },
    };
    await aiApi.getAdminSettings();
    await aiApi.saveAdminSettings(settings);

    expect(apiRequest.mock.calls).toEqual([
      ["/api/admin/app-settings/ai-assistant"],
      ["/api/admin/app-settings/ai-assistant", { method: "PUT", body: { settings } }],
    ]);
  });
});
