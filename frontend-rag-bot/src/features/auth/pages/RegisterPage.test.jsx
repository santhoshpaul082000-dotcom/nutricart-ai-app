import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { register } from "../api/authApi.js";
import { RegisterPage } from "./RegisterPage.jsx";

vi.mock("../api/authApi.js", () => ({ register: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderRegistration() {
  return render(
    <MemoryRouter initialEntries={["/register"]}>
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function enterAccountDetails(user) {
  await user.type(screen.getByLabelText("Display name"), "Asha");
  await user.type(screen.getByLabelText("Email"), "asha@example.com");
  await user.type(screen.getByLabelText("Password"), "password1234");
  await user.click(screen.getByRole("button", { name: "Continue" }));
}

describe("RegisterPage nutrition preferences", () => {
  it("omits nutritionProfile when the optional step is skipped", async () => {
    const user = userEvent.setup();
    register.mockResolvedValue({});
    renderRegistration();

    await enterAccountDetails(user);
    await user.click(screen.getByRole("button", { name: "Skip" }));

    await waitFor(() => expect(register).toHaveBeenCalledWith({
      displayName: "Asha",
      email: "asha@example.com",
      password: "password1234",
    }));
    expect(await screen.findByText("Login page")).toBeInTheDocument();
  });

  it("submits selected preferences without server-owned fields", async () => {
    const user = userEvent.setup();
    register.mockResolvedValue({});
    renderRegistration();

    await enterAccountDetails(user);
    await user.type(screen.getByLabelText(/Age/), "34");
    await user.click(screen.getByRole("checkbox", { name: "High Protein" }));
    await user.click(screen.getByRole("checkbox", { name: "Peanuts" }));
    await user.type(screen.getByLabelText("Add a custom allergy"), "Kiwi");
    await user.click(screen.getByRole("button", { name: "Add allergy" }));
    await user.click(screen.getByRole("radio", { name: "Solid" }));
    await user.click(screen.getByRole("checkbox", { name: "Chewy / Biteable" }));
    await user.click(screen.getByRole("checkbox", { name: "Fruity" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(register).toHaveBeenCalledOnce());
    const payload = register.mock.calls[0][0];
    expect(payload.nutritionProfile).toEqual({
      age: 34,
      nutritionGoals: ["High Protein"],
      allergies: ["Peanuts", "Kiwi"],
      avoidedIngredients: [],
      foodTypePreferences: "Solid",
      texturePreferences: ["Chewy / Biteable"],
      tastePreferences: ["Fruity"],
    });
    expect(payload.nutritionProfile).not.toHaveProperty("profileCompleted");
    expect(payload.nutritionProfile).not.toHaveProperty("updatedAt");
  });

  it("requires account details before advancing", async () => {
    renderRegistration();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Please enter a display name");
    expect(register).not.toHaveBeenCalled();
  });

  it("enforces the backend 12-character password minimum", async () => {
    const user = userEvent.setup();
    renderRegistration();

    await user.type(screen.getByLabelText("Display name"), "Asha");
    await user.type(screen.getByLabelText("Email"), "asha@example.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Password must be at least 12 characters");
    expect(register).not.toHaveBeenCalled();
  });

  it("keeps No Preference exclusive from other taste selections", async () => {
    const user = userEvent.setup();
    renderRegistration();

    await enterAccountDetails(user);
    await user.click(screen.getByRole("checkbox", { name: "No Preference" }));
    await user.click(screen.getByRole("checkbox", { name: "Fruity" }));

    expect(screen.getByRole("checkbox", { name: "No Preference" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Fruity" })).toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: "No Preference" }));
    expect(screen.getByRole("checkbox", { name: "No Preference" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Fruity" })).not.toBeChecked();
  });
});
