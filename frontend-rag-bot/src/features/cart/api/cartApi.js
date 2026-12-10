import { apiRequest } from "../../../shared/api/apiClient.js";

export const cartApi = {
  getCart: async (signal) => (await apiRequest("/api/cart", { signal })).cart,
  addItem: async (body) => (await apiRequest("/api/cart/items", { method: "POST", body })).cart,
  updateItem: async (itemId, body) => (await apiRequest(`/api/cart/items/${encodeURIComponent(itemId)}`, { method: "PATCH", body })).cart,
  removeItem: async (itemId) => (await apiRequest(`/api/cart/items/${encodeURIComponent(itemId)}`, { method: "DELETE" })).cart,
  clearCart: async () => (await apiRequest("/api/cart", { method: "DELETE" })).cart,
};
