import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "react-router-dom";
import App from "./App";

afterEach(cleanup);

describe.each([
  ["/buyer", "Buyer"],
  ["/seller", "Seller"],
  ["/stocker", "Stocker"],
  ["/admin", "Admin"],
])("%s role layout", (path, role) => {
  it("renders its role-specific workspace shell", () => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: "NutriCart AI setup" })).toBeInTheDocument();
    expect(screen.getByText(`${role} layout · Authentication is not configured yet`)).toBeInTheDocument();
  });
});
