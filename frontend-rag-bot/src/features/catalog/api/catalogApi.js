import { apiRequest } from "../../../shared/api/apiClient.js";

export const catalogApi = {
  listProducts: (params = {}, signal) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
    }
    const suffix = query.size ? `?${query}` : "";
    return apiRequest(`/api/catalog/products${suffix}`, { signal });
  },
  getProduct: async (productId, signal) => {
    const result = await apiRequest(`/api/catalog/products/${encodeURIComponent(productId)}`, { signal });
    return result.product;
  },
};
