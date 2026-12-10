import { apiRequest } from "../../../shared/api/apiClient.js";

function queryString(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const value = search.toString();
  return value ? `?${value}` : "";
}

export const inventoryApi = {
  listSeller: (params, signal) => apiRequest(`/api/seller/inventory${queryString(params)}`, { signal }),
  listSellerVariants: (signal) => apiRequest("/api/seller/inventory/variants", { signal }),
  createBatch: (body) => apiRequest("/api/seller/inventory/batches", { method: "POST", body }),
  getSellerBatch: (batchId, signal) => apiRequest(`/api/seller/inventory/batches/${encodeURIComponent(batchId)}`, { signal }),
  updateSellerBatch: (batchId, body) => apiRequest(`/api/seller/inventory/batches/${encodeURIComponent(batchId)}`, { method: "PATCH", body }),
  listStocker: (params, signal) => apiRequest(`/api/stocker/inventory${queryString(params)}`, { signal }),
  getStockerBatch: (batchId, signal) => apiRequest(`/api/stocker/inventory/${encodeURIComponent(batchId)}`, { signal }),
  updateStockerBatch: (batchId, body) => apiRequest(`/api/stocker/inventory/${encodeURIComponent(batchId)}`, { method: "PATCH", body }),
};
