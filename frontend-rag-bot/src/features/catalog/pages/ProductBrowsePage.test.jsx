import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ProductBrowsePage } from "./ProductBrowsePage.jsx";
import { catalogApi } from "../api/catalogApi.js";
import { cartApi } from "../../cart/api/cartApi.js";

vi.mock("../api/catalogApi.js", () => ({ catalogApi: { listProducts: vi.fn(), getProduct: vi.fn() } }));
vi.mock("../../cart/api/cartApi.js", () => ({
  cartApi: { getCart: vi.fn(), addItem: vi.fn(), updateItem: vi.fn(), removeItem: vi.fn(), clearCart: vi.fn() },
}));

it("browses published products and adds a selected variant to the cart", async () => {
  catalogApi.listProducts.mockResolvedValue({ items: [{
    id: "product-1", name: "Oat Bar", brand: "Harvest", seller: { companyName: "Green Seller" },
    variants: [{ id: "variant-1", name: "Box", listingCurrency: "INR", priceMinor: 1200, sellerDiscountMinor: 200 }],
  }] });
  cartApi.addItem.mockResolvedValue({ items: [], currencySubtotals: {} });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><MemoryRouter><ProductBrowsePage /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText("Oat Bar")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Add to cart" }));
  await vi.waitFor(() => expect(cartApi.addItem).toHaveBeenCalledWith({ productId: "product-1", variantId: "variant-1", quantity: 1 }, expect.any(Object)));
  expect(await screen.findByRole("status")).toHaveTextContent("Added to your cart.");
});
