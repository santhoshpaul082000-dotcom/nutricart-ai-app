import { apiRequest } from "../../../shared/api/apiClient.js";

export const checkoutApi = {
  create: (body, idempotencyKey) => apiRequest("/api/checkout", {
    method: "POST", body, headers: { "Idempotency-Key": idempotencyKey },
  }),
  get: async (orderId, signal) => (await apiRequest(`/api/checkout/${encodeURIComponent(orderId)}`, { signal })).checkout,
  cancel: async (orderId) => (await apiRequest(`/api/checkout/${encodeURIComponent(orderId)}/cancel`, { method: "POST", body: {} })).checkout,
};
