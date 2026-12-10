import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { vi } from "vitest";
import App from "./App";

vi.mock("../features/catalog/api/catalogApi.js", () => ({ catalogApi: { listProducts: vi.fn().mockResolvedValue({ items: [] }), getProduct: vi.fn() } }));

afterEach(cleanup);

describe.each([
  ["/buyer", "Buyer"],
  ["/seller", "Seller"],
  ["/stocker", "Stocker"],
  ["/admin", "Admin"],
])("%s role layout", (path, role) => {
  it("renders its role-specific workspace shell", () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    if (role === "Buyer") expect(screen.getByRole("heading", { name: "Shop products" })).toBeInTheDocument();
    else expect(screen.getByRole("heading", { name: "NutriCart AI setup" })).toBeInTheDocument();
    expect(screen.getByText(`${role} layout · Authentication is not configured yet`)).toBeInTheDocument();
  });
});
