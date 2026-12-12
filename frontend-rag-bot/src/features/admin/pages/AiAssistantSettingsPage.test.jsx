import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiAssistantSettingsPage } from "./AiAssistantSettingsPage.jsx";
import { aiApi } from "../../ai/api/aiApi.js";

vi.mock("../../ai/api/aiApi.js", () => ({
  aiApi: {
    getAdminSettings: vi.fn(),
    saveAdminSettings: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AI assistant admin settings", () => {
  it("loads server values and saves toggles and limits with feedback", async () => {
    aiApi.getAdminSettings.mockResolvedValue({
      settings: {
        enabled: false,
        ui: { floatingWidget: true, fullPageAssistant: false },
        memory: { enabled: false, contextLimit: 8, summarizationEnabled: true },
        model: { provider: "gemini", model: "model-a", temperature: 0.3, maxTokens: 512 },
        agents: { catalog: { enabled: true, tools: { search: true } } },
      },
      availableModels: ["model-a", "model-b"],
    });
    aiApi.saveAdminSettings.mockResolvedValue({ settings: {} });

    render(<AiAssistantSettingsPage />);
    expect(await screen.findByRole("heading", { name: "AI assistant settings" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Enable AI assistant" }));
    fireEvent.change(screen.getByLabelText("Max tokens"), { target: { value: "700" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "catalog · search" }));
    fireEvent.click(screen.getByRole("button", { name: "Save AI settings" }));

    await waitFor(() => expect(aiApi.saveAdminSettings).toHaveBeenCalledOnce());
    const saved = aiApi.saveAdminSettings.mock.calls[0][0];
    expect(saved.enabled).toBe(true);
    expect(saved.model.maxTokens).toBe(700);
    expect(saved.agents.catalog.tools.search).toBe(false);
    expect(await screen.findByRole("status")).toHaveTextContent("AI assistant settings saved.");
  });
});
