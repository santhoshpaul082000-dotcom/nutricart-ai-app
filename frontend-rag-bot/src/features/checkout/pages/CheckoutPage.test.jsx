import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { cartApi } from "../../cart/api/cartApi.js";
import { checkoutApi } from "../api/checkoutApi.js";
import { CheckoutPage } from "./CheckoutPage.jsx";

vi.mock("../../cart/api/cartApi.js", () => ({ cartApi: { getCart: vi.fn(), addItem: vi.fn(), updateItem: vi.fn(), removeItem: vi.fn(), clearCart: vi.fn() } }));
vi.mock("../api/checkoutApi.js", () => ({ checkoutApi: { create: vi.fn(), get: vi.fn(), cancel: vi.fn() } }));

const cart = { items: [{ itemId: "line", availabilityStatus: "available", priceChanged: false }], currencySubtotals: { INR: 1000 } };
const order = { id: "order-1", orderNumber: "NC-1", status: "pending_payment", reservationExpiresAt: "2026-05-01T00:15:00Z", items: [] };

function renderCheckout() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><CheckoutPage /></MemoryRouter></QueryClientProvider>);
}

afterEach(() => vi.clearAllMocks());

it("submits a buyer address with idempotency, displays reservation success, and permits release", async () => {
  cartApi.getCart.mockResolvedValue(cart);
  checkoutApi.create.mockResolvedValue({ replayed: false, order });
  checkoutApi.get.mockResolvedValue(order);
  checkoutApi.cancel.mockResolvedValue({ ...order, status: "cancelled" });
  renderCheckout();
  const recipientNameInput = await screen.findByLabelText("Recipient name");
  await userEvent.type(recipientNameInput, "Alex Buyer");
  await userEvent.type(screen.getByLabelText("Phone"), "+1 555 111 2222");
  await userEvent.type(screen.getByLabelText("Address lines"), "10 Main Street");
  await userEvent.type(screen.getByLabelText("City / locality"), "Toronto");
  await userEvent.type(screen.getByLabelText("Region / state"), "ON");
  await userEvent.type(screen.getByLabelText("Postal code"), "M5V 2T6");
  await userEvent.type(screen.getByLabelText("Country code"), "CA");
  await userEvent.click(screen.getByRole("button", { name: "Reserve and continue" }));
  await waitFor(() => expect(checkoutApi.create).toHaveBeenCalledWith(expect.objectContaining({
    checkoutCurrency: "INR",
    address: expect.objectContaining({ recipientName: "Alex Buyer", countryCode: "CA", addressLines: ["10 Main Street"] }),
  }), expect.any(String)));
  expect(await screen.findByText(/Checkout reserved/)).toBeTruthy();
  expect(screen.getByText(/Payment is not enabled yet/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Cancel checkout and release inventory" }));
  await waitFor(() => expect(checkoutApi.cancel).toHaveBeenCalled());
  expect(checkoutApi.cancel.mock.calls[0][0]).toBe("order-1");
  expect(await screen.findByText(/cancelled/)).toBeTruthy();
});

it("blocks checkout for unavailable or unacknowledged cart items", async () => {
  cartApi.getCart.mockResolvedValue({ ...cart, items: [{ ...cart.items[0], priceChanged: true }] });
  renderCheckout();
  expect(await screen.findByText(/Resolve unavailable items and acknowledge changed prices/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Reserve and continue" }).disabled).toBe(true);
  expect(checkoutApi.create).not.toHaveBeenCalled();
});
