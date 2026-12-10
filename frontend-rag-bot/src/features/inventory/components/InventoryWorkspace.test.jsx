import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { SellerInventoryPage } from "../pages/SellerInventoryPage.jsx";
import { StockerInventoryPage } from "../pages/StockerInventoryPage.jsx";

const mocks = vi.hoisted(() => ({
  useInventory: vi.fn(),
  useSellerVariants: vi.fn(),
  useCreateInventoryBatch: vi.fn(),
  useUpdateInventoryBatch: vi.fn(),
  createAsync: vi.fn(),
  updateAsync: vi.fn(),
}));

vi.mock("../hooks/useInventory.js", () => ({
  useInventory: mocks.useInventory,
  useSellerVariants: mocks.useSellerVariants,
  useCreateInventoryBatch: mocks.useCreateInventoryBatch,
  useUpdateInventoryBatch: mocks.useUpdateInventoryBatch,
}));

const batch = {
  id: "batch-1", variantId: "variant-1", lotCode: "LOT-1", receivedQuantity: 20,
  availableQuantity: 18, reservedQuantity: 2, status: "active", version: 3, expiryDate: null,
  permissions: ["inventory:read", "inventory:update"],
};

function setupPage(Page) {
  return render(<MemoryRouter><Page /></MemoryRouter>);
}

beforeEach(() => {
  mocks.useInventory.mockReturnValue({ data: { items: [batch], total: 1 }, isLoading: false, isError: false, refetch: vi.fn() });
  mocks.useSellerVariants.mockReturnValue({ data: { variants: [{ id: "variant-1", sku: "SKU-1", productTitle: "Oat Bar" }] }, isLoading: false, isError: false });
  mocks.useCreateInventoryBatch.mockReturnValue({ mutateAsync: mocks.createAsync, isPending: false, isSuccess: false, error: null });
  mocks.useUpdateInventoryBatch.mockReturnValue({ mutateAsync: mocks.updateAsync, isPending: false, isSuccess: false, error: null, reset: vi.fn() });
  mocks.createAsync.mockReset().mockResolvedValue({ batch });
  mocks.updateAsync.mockReset().mockResolvedValue({ batch });
});

afterEach(cleanup);

describe("inventory workspaces", () => {
  it("shows seller inventory and submits a validated new batch", async () => {
    const user = userEvent.setup();
    setupPage(SellerInventoryPage);
    expect(screen.getByRole("heading", { name: "Your batches" })).toBeInTheDocument();
    expect(screen.getByText("LOT-1")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Product variant/), "variant-1");
    await user.type(screen.getByLabelText("Lot code"), "LOT-NEW");
    await user.type(screen.getByLabelText("Received quantity"), "12");
    await user.click(screen.getByRole("button", { name: "Create batch" }));
    expect(mocks.createAsync).toHaveBeenCalledWith(expect.objectContaining({ variantId: "variant-1", lotCode: "LOT-NEW", receivedQuantity: 12 }));
  });

  it("shows only assigned inventory controls in the Stocker workspace", async () => {
    const user = userEvent.setup();
    setupPage(StockerInventoryPage);
    expect(screen.getByRole("heading", { name: "Assigned batches" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Create inventory batch" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Update" }));
    expect(screen.getByText(/Reserved quantity \(2\) is read-only\./)).toBeInTheDocument();
  });

  it("shows loading, empty, and conflict states accessibly", async () => {
    mocks.useInventory.mockReturnValueOnce({ isLoading: true, isError: false, refetch: vi.fn() });
    setupPage(StockerInventoryPage);
    expect(screen.getByRole("status")).toHaveTextContent("Loading inventory");
    cleanup();

    mocks.useInventory.mockReturnValueOnce({ data: { items: [], total: 0 }, isLoading: false, isError: false, refetch: vi.fn() });
    setupPage(StockerInventoryPage);
    expect(screen.getByText("No inventory batches yet.")).toBeInTheDocument();
    cleanup();

    mocks.useInventory.mockReturnValueOnce({ data: { items: [batch], total: 1 }, isLoading: false, isError: false, refetch: vi.fn() });
    mocks.useUpdateInventoryBatch.mockReturnValue({ mutateAsync: mocks.updateAsync, isPending: false, isSuccess: false, error: { status: 409, message: "Conflict" }, reset: vi.fn() });
    setupPage(StockerInventoryPage);
    await userEvent.setup().click(screen.getByRole("button", { name: "Update" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The batch changed or the requested quantity is unavailable.");
  });
});
