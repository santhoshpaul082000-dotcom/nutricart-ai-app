import { apiRequest } from "../../../shared/api/apiClient.js";

export const aiApi = {
  getConfig: () => apiRequest("/api/ai/config"),
  chat: (message, conversationId, cartAction = null) => apiRequest("/api/ai/chat", {
    method: "POST",
    body: { message, ...(conversationId ? { conversationId } : {}), ...(cartAction ? { cartAction } : {}) },
  }),
  listConversations: () => apiRequest("/api/ai/conversations"),
  createConversation: () => apiRequest("/api/ai/conversations", { method: "POST" }),
  getMessages: (conversationId) => apiRequest(`/api/ai/conversations/${encodeURIComponent(conversationId)}/messages`),
  deleteConversation: (conversationId) => apiRequest(`/api/ai/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" }),
  getAdminSettings: () => apiRequest("/api/admin/app-settings/ai-assistant"),
  saveAdminSettings: (settings) => apiRequest("/api/admin/app-settings/ai-assistant", { method: "PUT", body: { settings } }),
};
