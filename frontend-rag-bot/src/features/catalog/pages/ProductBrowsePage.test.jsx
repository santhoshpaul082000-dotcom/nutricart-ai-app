import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ProductBrowsePage } from "./ProductBrowsePage.jsx";
import { ProductDetailPage } from "./ProductDetailPage.jsx";
import { catalogApi } from "../api/catalogApi.js";
import { cartApi } from "../../cart/api/cartApi.js";
import { BuyerLayout } from "../../../shared/layouts/BuyerLayout.jsx";

vi.mock("../api/catalogApi.js", () => ({
  catalogApi: { listCategories: vi.fn(), listProducts: vi.fn(), getProduct: vi.fn() },
}));
vi.mock("../../cart/api/cartApi.js", () => ({
  cartApi: { getCart: vi.fn(), addItem: vi.fn(), updateItem: vi.fn(), removeItem: vi.fn(), clearCart: vi.fn() },
}));

function renderBrowsePage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/buyer"]}>
        <Routes>
          <Route element={<BuyerLayout />} path="/buyer">
            <Route element={<ProductBrowsePage />} index />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function renderProductDetailPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/buyer/products/product-1"]}>
        <Routes>
          <Route element={<ProductDetailPage />} path="/buyer/products/:productId" />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function mockEmptyCart() {
  cartApi.getCart.mockResolvedValue({ items: [], currencySubtotals: {} });
}

it("warns buyers when product detail has synthetic labels", async () => {
  catalogApi.getProduct.mockResolvedValue({
    id: "product-1",
    name: "Oat Bar",
    demoData: true,
    variants: [],
  });

  renderProductDetailPage();

  expect(await screen.findByRole("note")).toHaveTextContent(
    "DEMO DATA ONLY: ingredient and allergen labels are synthetic",
  );
});

it("browses published products and adds a selected variant to the cart", async () => {
  catalogApi.listCategories.mockResolvedValue([]);
  catalogApi.listProducts.mockResolvedValue({ items: [{
    id: "product-1", name: "Oat Bar", brand: "Harvest", categoryId: "category-1", netQuantity: { amount: 4, unit: "count" }, demoData: true,
    seller: { companyName: "Green Seller" },
    variants: [{ id: "variant-1", name: "Box", listingCurrency: "INR", priceMinor: 1200, sellerDiscountMinor: 200 }],
  }] });
  mockEmptyCart();
  cartApi.addItem.mockResolvedValue({
    items: [{ itemId: "item-1", quantity: 1, product: { id: "product-1" }, variant: { id: "variant-1" } }],
    currencySubtotals: { INR: 1000 },
  });

  renderBrowsePage();
  expect(await screen.findByText("Oat Bar")).toBeTruthy();
  expect(screen.getByText("DEMO DATA ONLY")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Add to cart" }));
  await vi.waitFor(() => expect(cartApi.addItem).toHaveBeenCalledWith(
    { productId: "product-1", variantId: "variant-1", quantity: 1 },
    expect.any(Object),
  ));
  expect(await screen.findByRole("status")).toHaveTextContent("Added to your cart.");
  expect(await screen.findByTestId("quantity-product-1")).toHaveTextContent("1");
});

it("debounces grocery searches before requesting matching products", async () => {
  catalogApi.listCategories.mockResolvedValue([]);
  catalogApi.listProducts.mockResolvedValue({ items: [], total: 0 });
  mockEmptyCart();

  renderBrowsePage();
  const search = screen.getByRole("searchbox", { name: "Search groceries" });
  await userEvent.type(search, "oat");

  await vi.waitFor(() => expect(catalogApi.listProducts).toHaveBeenLastCalledWith({ q: "oat" }, expect.any(Object)), { timeout: 2000 });
});

it("filters products using the selected live catalog category", async () => {
  catalogApi.listCategories.mockResolvedValue([{ _id: "category-plant", name: "Plant-Based Nutrition" }]);
  catalogApi.listProducts.mockResolvedValue({ items: [], total: 0 });
  mockEmptyCart();

  renderBrowsePage();
  await userEvent.click(await screen.findByRole("button", { name: /Plant-Based Nutrition/ }));

  await vi.waitFor(() => expect(catalogApi.listProducts).toHaveBeenLastCalledWith(
    { categoryId: "category-plant" },
    expect.any(Object),
  ));
});

it("rolls back the optimistic cart count when adding a product fails", async () => {
  catalogApi.listCategories.mockResolvedValue([]);
  catalogApi.listProducts.mockResolvedValue({ items: [{
    id: "product-1", name: "Oat Bar", variants: [{ id: "variant-1", listingCurrency: "INR", priceMinor: 1200 }],
  }] });
  mockEmptyCart();
  let rejectAdd;
  cartApi.addItem.mockImplementation(() => new Promise((_, reject) => {
    rejectAdd = reject;
  }));

  renderBrowsePage();
  expect(await screen.findByText("Oat Bar")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Add to cart" }));
  expect(screen.getByRole("link", { name: /Cart, 1 item/ })).toBeTruthy();

  await act(async () => rejectAdd(new Error("Stock is unavailable.")));
  expect(await screen.findByRole("alert")).toHaveTextContent("Stock is unavailable.");
  await waitFor(() => expect(screen.getByRole("link", { name: /Cart, 0 items/ })).toBeTruthy());
});
