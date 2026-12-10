import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { CartPage } from "./CartPage.jsx";
import { cartApi } from "../api/cartApi.js";

vi.mock("../api/cartApi.js", () => ({
  cartApi: {
    getCart: vi.fn(), addItem: vi.fn(), updateItem: vi.fn(), removeItem: vi.fn(), clearCart: vi.fn(),
  },
}));

const makeCart = (items = [], currencySubtotals = {}) => ({ items, currencySubtotals, version: 1 });
const sampleItem = {
  itemId: "line-1", product: { name: "Oat Bar" }, variant: { name: "Box" }, seller: { companyName: "Green Seller" },
  quantity: 2, availabilityStatus: "available", availabilityReason: "", availableQuantity: 8,
  snapshotUnitPriceMinor: 800, snapshotCurrency: "INR", priceChanged: true, priceChangeType: "increased",
  currentPricing: { originalPriceMinor: 1200, discountMinor: 100, effectivePriceMinor: 1100, currency: "INR", lineTotalMinor: 2200 },
};

function renderCart() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><MemoryRouter><CartPage /></MemoryRouter></QueryClientProvider>);
}

describe("CartPage", () => {
  afterEach(() => vi.clearAllMocks());

  it("renders currency grouped totals, stock warnings and price change acknowledgment", async () => {
    cartApi.getCart.mockResolvedValue(makeCart([{ ...sampleItem, availabilityStatus: "insufficient_stock", availabilityReason: "Only 1 currently available.", availableQuantity: 1 }], { INR: 2200, USD: 2500 }));
    cartApi.updateItem.mockResolvedValue(makeCart([{ ...sampleItem, priceChanged: false }], { INR: 2200, USD: 2500 }));
    renderCart();
    expect(await screen.findByText("Oat Bar")).toBeTruthy();
    expect(screen.getByText("INR")).toBeTruthy();
    expect(screen.getByText("USD")).toBeTruthy();
    expect(screen.getAllByRole("status").some((status) => status.textContent.includes("Stock is lower than your quantity"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge current price" }));
    await waitFor(() => expect(cartApi.updateItem).toHaveBeenCalledWith("line-1", {
      acknowledgePriceChange: true, expectedCurrentPriceMinor: 1100, expectedCurrentCurrency: "INR",
    }));
  });

  it("updates quantities, removes items and confirms clear-cart action", async () => {
    cartApi.getCart.mockResolvedValue(makeCart([sampleItem], { INR: 2200 }));
    cartApi.updateItem.mockResolvedValue(makeCart([sampleItem], { INR: 1100 }));
    cartApi.removeItem.mockResolvedValue(makeCart());
    cartApi.clearCart.mockResolvedValue(makeCart());
    renderCart();
    await screen.findByText("Oat Bar");
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity for Oat Bar" }));
    await waitFor(() => expect(cartApi.updateItem).toHaveBeenCalledWith("line-1", { quantity: 3 }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(cartApi.removeItem).toHaveBeenCalledWith("line-1", expect.any(Object)));
  });

  it("requires confirmation before clearing the cart", async () => {
    cartApi.getCart.mockResolvedValue(makeCart([sampleItem], { INR: 2200 }));
    cartApi.clearCart.mockResolvedValue(makeCart());
    renderCart();
    await screen.findByText("Oat Bar");
    fireEvent.click(screen.getByRole("button", { name: "Clear cart" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear cart" }));
    await waitFor(() => expect(cartApi.clearCart).toHaveBeenCalledWith(undefined, expect.any(Object)));
  });

  it("shows the empty state", async () => {
    cartApi.getCart.mockResolvedValueOnce(makeCart());
    renderCart();
    expect(await screen.findByText("Your cart is empty")).toBeTruthy();
  });

  it("shows cart API failures", async () => {
    cartApi.getCart.mockRejectedValue(new Error("Sign in is required."));
    renderCart();
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in is required.");
  });
});
