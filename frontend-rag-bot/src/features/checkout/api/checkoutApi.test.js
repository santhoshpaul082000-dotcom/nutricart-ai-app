import { afterEach, expect, it, vi } from "vitest";
import { apiRequest } from "../../../shared/api/apiClient.js";
import { checkoutApi } from "./checkoutApi.js";

vi.mock("../../../shared/api/apiClient.js", () => ({ apiRequest: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it("sends checkout idempotency and uses buyer checkout status/cancel routes", async () => {
  apiRequest.mockResolvedValueOnce({ replayed: false, order: { id: "o1" } });
  await checkoutApi.create({ address: {} }, "key-123456");
  expect(apiRequest).toHaveBeenCalledWith("/api/checkout", { method: "POST", body: { address: {} }, headers: { "Idempotency-Key": "key-123456" } });
  apiRequest.mockResolvedValueOnce({ checkout: { id: "o1" } });
  expect(await checkoutApi.get("o1")).toEqual({ id: "o1" });
  apiRequest.mockResolvedValueOnce({ checkout: { id: "o1", status: "cancelled" } });
  expect(await checkoutApi.cancel("o1")).toEqual({ id: "o1", status: "cancelled" });
});
