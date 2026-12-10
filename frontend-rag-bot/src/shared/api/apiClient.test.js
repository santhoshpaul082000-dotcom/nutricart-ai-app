import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./apiClient.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "nc_csrf=; Max-Age=0; path=/";
});

describe("apiRequest CSRF behavior", () => {
  it("sends the readable CSRF cookie as a header for mutations with credentials", async () => {
    document.cookie = "nc_csrf=token%2Bvalue; path=/";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/api/seller/inventory/batches", { method: "POST", body: { lotCode: "L1" } });
    const [, options] = fetchMock.mock.calls[0];
    expect(options.credentials).toBe("include");
    expect(options.headers.get("X-CSRF-Token")).toBe("token+value");
    expect(options.headers.has("X-Request-ID")).toBe(true);
  });

  it("does not add a CSRF header to safe requests or overwrite an explicit token", async () => {
    document.cookie = "nc_csrf=cookie-token; path=/";
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response("{}", { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);

    await apiRequest("/api/seller/inventory");
    expect(fetchMock.mock.calls[0][1].headers.has("X-CSRF-Token")).toBe(false);
    await apiRequest("/api/seller/inventory/batches", { method: "PATCH", headers: { "X-CSRF-Token": "explicit-token" }, body: {} });
    expect(fetchMock.mock.calls[1][1].headers.get("X-CSRF-Token")).toBe("explicit-token");
  });
});
