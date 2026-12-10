import { afterEach, expect, it, vi } from "vitest";
import { apiRequest } from "../../../shared/api/apiClient.js";
import { cartApi } from "./cartApi.js";

vi.mock("../../../shared/api/apiClient.js", () => ({ apiRequest: vi.fn() }));

afterEach(() => vi.clearAllMocks());

it("uses the authenticated cart endpoints and returns normalized cart payloads", async () => {
  apiRequest.mockResolvedValue({ cart: { items: [] } });
  await cartApi.getCart();
  expect(apiRequest).toHaveBeenLastCalledWith("/api/cart", { signal: undefined });
  await cartApi.addItem({ productId: "p", variantId: "v", quantity: 1 });
  expect(apiRequest).toHaveBeenLastCalledWith("/api/cart/items", { method: "POST", body: { productId: "p", variantId: "v", quantity: 1 } });
  await cartApi.updateItem("line/1", { quantity: 2 });
  expect(apiRequest).toHaveBeenLastCalledWith("/api/cart/items/line%2F1", { method: "PATCH", body: { quantity: 2 } });
  await cartApi.removeItem("line-1");
  expect(apiRequest).toHaveBeenLastCalledWith("/api/cart/items/line-1", { method: "DELETE" });
  await cartApi.clearCart();
  expect(apiRequest).toHaveBeenLastCalledWith("/api/cart", { method: "DELETE" });
});
