import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { getNutritionProfile, updateNutritionProfile } from "../api/authApi.js";
import { NutritionPreferencesPage } from "./NutritionPreferencesPage.jsx";

vi.mock("../api/authApi.js", () => ({
  getNutritionProfile: vi.fn(),
  updateNutritionProfile: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderPage() {
  return render(
    <MemoryRouter>
      <NutritionPreferencesPage />
    </MemoryRouter>,
  );
}

describe("NutritionPreferencesPage", () => {
  it("loads saved values and sends edited values without server-owned fields", async () => {
    const user = userEvent.setup();
    getNutritionProfile.mockResolvedValue({
      nutritionProfile: {
        age: 42,
        nutritionGoals: ["Daily Nutrition"],
        allergies: ["Sesame"],
        avoidedIngredients: ["Added sugar"],
        foodTypePreferences: "Liquid",
        texturePreferences: ["Soft"],
        tastePreferences: ["Neutral"],
        profileCompleted: true,
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    updateNutritionProfile.mockResolvedValue({ nutritionProfile: { age: 43 } });
    renderPage();

    expect(await screen.findByDisplayValue("42")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Daily Nutrition" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Sesame" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Liquid" })).toBeChecked();

    await user.clear(screen.getByLabelText(/Age/));
    await user.type(screen.getByLabelText(/Age/), "43");
    await user.click(screen.getByRole("checkbox", { name: "Muscle Building" }));
    await user.click(screen.getByRole("button", { name: "Save preferences" }));

    await waitFor(() => expect(updateNutritionProfile).toHaveBeenCalledOnce());
    expect(updateNutritionProfile).toHaveBeenCalledWith({
      age: 43,
      nutritionGoals: ["Daily Nutrition", "Muscle Building"],
      allergies: ["Sesame"],
      avoidedIngredients: ["Added sugar"],
      foodTypePreferences: "Liquid",
      texturePreferences: ["Soft"],
      tastePreferences: ["Neutral"],
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Nutrition preferences saved.");
  });

  it("saves empty arrays and null food type when clearing saved preferences", async () => {
    const user = userEvent.setup();
    getNutritionProfile.mockResolvedValue({
      nutritionProfile: { age: 30, allergies: ["Peanuts"], foodTypePreferences: "Solid" },
    });
    updateNutritionProfile.mockResolvedValue({ nutritionProfile: {} });
    renderPage();

    await screen.findByDisplayValue("30");
    await user.click(screen.getByRole("button", { name: "Clear saved preferences" }));

    await waitFor(() => expect(updateNutritionProfile).toHaveBeenCalledWith({
      age: null,
      nutritionGoals: [],
      allergies: [],
      avoidedIngredients: [],
      foodTypePreferences: null,
      texturePreferences: [],
      tastePreferences: [],
    }));
    expect(await screen.findByRole("status")).toHaveTextContent("Nutrition preferences saved.");
    expect(screen.getByLabelText(/Age/)).toHaveValue(null);
  });

  it("sends null age when the saved age is cleared", async () => {
    const user = userEvent.setup();
    getNutritionProfile.mockResolvedValue({
      nutritionProfile: { age: 30, nutritionGoals: ["Daily Nutrition"], foodTypePreferences: "Solid" },
    });
    updateNutritionProfile.mockResolvedValue({ nutritionProfile: {} });
    renderPage();

    await screen.findByDisplayValue("30");
    await user.clear(screen.getByLabelText(/Age/));
    await user.click(screen.getByRole("button", { name: "Save preferences" }));

    await waitFor(() => expect(updateNutritionProfile).toHaveBeenCalledWith({
      age: null,
      nutritionGoals: ["Daily Nutrition"],
      allergies: [],
      avoidedIngredients: [],
      foodTypePreferences: "Solid",
      texturePreferences: [],
      tastePreferences: [],
    }));
  });

  it("shows a retry action when loading fails", async () => {
    getNutritionProfile.mockRejectedValueOnce(new Error("Service unavailable"))
      .mockResolvedValueOnce({ nutritionProfile: null });
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("Service unavailable");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Nutrition Preferences" })).toBeInTheDocument();
    expect(getNutritionProfile).toHaveBeenCalledTimes(2);
  });

  it("rejects an age outside the supported range", async () => {
    const user = userEvent.setup();
    getNutritionProfile.mockResolvedValue({ nutritionProfile: null });
    renderPage();

    await screen.findByRole("heading", { name: "Nutrition Preferences" });
    await user.type(screen.getByLabelText(/Age/), "0");
    await user.click(screen.getByRole("button", { name: "Save preferences" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Age must be a whole number from 1 to 120");
    expect(updateNutritionProfile).not.toHaveBeenCalled();
  });
});
