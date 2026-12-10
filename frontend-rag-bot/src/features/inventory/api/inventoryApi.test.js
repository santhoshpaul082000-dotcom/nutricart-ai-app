import { afterEach, describe, expect, it, vi } from "vitest";
import { inventoryApi } from "./inventoryApi.js";

afterEach(() => vi.unstubAllGlobals());

describe("inventoryApi", () => {
  it("uses seller-scoped paths and safely encodes batch IDs", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 })));
    vi.stubGlobal("fetch", fetchMock);
    await inventoryApi.listSeller({ status: "active", page: 2 });
    await inventoryApi.updateStockerBatch("batch/id", { expectedVersion: 1 });

    expect(fetchMock.mock.calls[0][0]).toContain("/api/seller/inventory?status=active&page=2");
    expect(fetchMock.mock.calls[1][0]).toContain("/api/stocker/inventory/batch%2Fid");
    expect(fetchMock.mock.calls[1][1].method).toBe("PATCH");
  });
});
