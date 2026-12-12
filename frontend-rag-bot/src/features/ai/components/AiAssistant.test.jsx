import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AiAssistantProvider, AiAssistantWidget } from "./AiAssistant.jsx";
import { AiAssistantPage } from "../pages/AiAssistantPage.jsx";
import { aiApi } from "../api/aiApi.js";
import { updateNutritionProfile } from "../../auth/api/authApi.js";

vi.mock("../api/aiApi.js", () => ({
  aiApi: {
    getConfig: vi.fn(),
    chat: vi.fn(),
    listConversations: vi.fn(),
    getMessages: vi.fn(),
    deleteConversation: vi.fn(),
  },
}));
vi.mock("../../auth/api/authApi.js", () => ({
  updateNutritionProfile: vi.fn(),
}));

afterEach(() => {
  cleanup();
  window.localStorage.removeItem("nutricart-ai-chat-size-v1");
  vi.resetAllMocks();
});

function renderWidget() {
  return render(<MemoryRouter><AiAssistantProvider><AiAssistantWidget /></AiAssistantProvider></MemoryRouter>);
}

describe("AI assistant surfaces", () => {
  it("only displays the floating widget when enabled by the server", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: false, fullPageAssistant: true }, memory: { enabled: false } });
    renderWidget();
    await waitFor(() => expect(aiApi.getConfig).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button", { name: "Open NutriCart AI" })).not.toBeInTheDocument();
  });

  it("resizes with the mouse and restores saved dimensions after remount", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: true, fullPageAssistant: true }, memory: { enabled: false } });
    const firstRender = renderWidget();
    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    const dialog = screen.getByRole("dialog", { name: "NutriCart AI chat" });
    const handle = screen.getByRole("button", { name: "Resize chat window" });
    const initialWidth = Number.parseInt(dialog.style.width, 10);
    const initialHeight = Number.parseInt(dialog.style.height, 10);

    expect(handle.className).toContain("cursor-nwse-resize");
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 200, clientY: 200 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 170, clientY: 180 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(Number.parseInt(dialog.style.width, 10)).toBe(initialWidth + 30);
    expect(Number.parseInt(dialog.style.height, 10)).toBe(initialHeight + 20);
    await waitFor(() => expect(window.localStorage.getItem("nutricart-ai-chat-size-v1")).toContain('"width"'));

    const savedWidth = dialog.style.width;
    const savedHeight = dialog.style.height;
    firstRender.unmount();
    renderWidget();
    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    expect(screen.getByRole("dialog", { name: "NutriCart AI chat" }).style.width).toBe(savedWidth);
    expect(screen.getByRole("dialog", { name: "NutriCart AI chat" }).style.height).toBe(savedHeight);
  });

  it("renders metadata cards from the response without fabricating products", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: true, fullPageAssistant: true }, memory: { enabled: false } });
    aiApi.chat.mockResolvedValue({
      conversationId: "conversation-1",
      response: { text: "One match found.", metadata: { products: [{ id: "p1", name: "Server product", priceLabel: "₹42", demoData: true }] } },
    });
    aiApi.listConversations.mockResolvedValue({ items: [] });
    renderWidget();

    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    expect(screen.getByText(/Memory is off/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Message NutriCart AI"), { target: { value: "Find a product" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("One match found.")).toBeInTheDocument();
    expect(screen.getByText("Server product")).toBeInTheDocument();
    expect(screen.getByText(/DEMO DATA ONLY: synthetic/)).toBeInTheDocument();
    expect(screen.queryByText("Suggested products")).not.toBeInTheDocument();
  });

  it("adds, updates, and removes cart items through validated chatbot actions", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: true, fullPageAssistant: true }, memory: { enabled: true } });
    aiApi.chat
      .mockResolvedValueOnce({
        conversationId: "conversation-cart",
        response: {
          text: "One verified option.",
          messageType: "products",
          metadata: {
            products: [{
              id: "product-1",
              name: "Oat Bar",
              brand: "Harvest",
              images: [{ url: "https://images.example.test/oat-bar.jpg", altText: "Oat Bar package" }],
              variants: [{ id: "variant-1", name: "Box", priceMinor: 1200, listingCurrency: "INR", availableQuantity: 4, availabilityStatus: "in_stock" }],
              nutrition: { verificationStatus: "verified", nutrients: [{ nutrient: "protein", amount: 12, unit: "g" }] },
              ingredientStatus: "verified",
              allergenStatus: "verified",
              allergens: [],
            }],
          },
        },
      })
      .mockResolvedValueOnce({
        conversationId: "conversation-cart",
        response: {
          text: "Added Oat Bar to your cart.",
          messageType: "cart",
          metadata: { cart: { items: [{
            itemId: "item-1",
            productId: "product-1",
            variantId: "variant-1",
            quantity: 1,
            product: { id: "product-1", name: "Oat Bar" },
            availabilityStatus: "available",
            currentPricing: { effectivePriceMinor: 1200, currency: "INR" },
          }], currencySubtotals: { INR: 1200 } } },
        },
      })
      .mockResolvedValueOnce({
        conversationId: "conversation-cart",
        response: { text: "Cart updated.", messageType: "cart", metadata: { cart: { items: [{
          itemId: "item-1",
          productId: "product-1",
          variantId: "variant-1",
          quantity: 2,
          product: { id: "product-1", name: "Oat Bar" },
          availabilityStatus: "available",
          currentPricing: { effectivePriceMinor: 1200, currency: "INR" },
        }], currencySubtotals: { INR: 2400 } } } },
      })
      .mockResolvedValueOnce({
        conversationId: "conversation-cart",
        response: { text: "Item removed.", messageType: "cart", metadata: { cart: { items: [], currencySubtotals: {} } } },
      });
    aiApi.listConversations.mockResolvedValue({ items: [] });
    renderWidget();
    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    fireEvent.change(screen.getByLabelText("Message NutriCart AI"), { target: { value: "Find an oat bar" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("img", { name: "Oat Bar package" })).toBeInTheDocument();
    expect(screen.getByText(/protein 12 g/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    await screen.findByText("Your cart");
    expect(aiApi.chat).toHaveBeenNthCalledWith(2, "Add Oat Bar to my cart.", "conversation-cart", {
      type: "add", productId: "product-1", variantId: "variant-1", quantity: 1,
    });

    fireEvent.change(screen.getByLabelText("Quantity for Oat Bar"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(aiApi.chat).toHaveBeenNthCalledWith(3, "Update Oat Bar quantity to 2.", "conversation-cart", {
      type: "update", itemId: "item-1", quantity: 2,
    }));

    const removeButtons = await screen.findAllByRole("button", { name: "Remove" });
    fireEvent.click(removeButtons[removeButtons.length - 1]);
    await waitFor(() => expect(aiApi.chat).toHaveBeenNthCalledWith(4, "Remove Oat Bar from my cart.", "conversation-cart", {
      type: "remove", itemId: "item-1",
    }));
  });

  it("renders comparison tables and structured order status cards", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: true, fullPageAssistant: true }, memory: { enabled: false } });
    aiApi.chat.mockResolvedValue({
      response: {
        text: "Your recent order and comparison.",
        messageType: "table",
        metadata: {
          comparisonTable: { title: "Product comparison", headers: ["Product", "Protein"], rows: [["Oat Bar", "12 g"]] },
          orders: [{
            id: "order-1",
            orderNumber: "NC-123",
            status: "shipped",
            createdAt: "2026-12-01T00:00:00.000Z",
            totalMinor: 1200,
            checkoutCurrency: "INR",
            deliveryInformation: { status: "In transit" },
            items: [{ title: "Oat Bar", quantity: 1 }],
          }],
          tracking: [{ orderId: "order-1", carrier: "Demo carrier", status: "In transit" }],
        },
      },
    });
    aiApi.listConversations.mockResolvedValue({ items: [] });
    renderWidget();
    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    fireEvent.change(screen.getByLabelText("Message NutriCart AI"), { target: { value: "Compare products and show my order" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByText("Product comparison")).toBeInTheDocument();
    expect(screen.getByText("NC-123")).toBeInTheDocument();
    expect(screen.getByText(/Oat Bar × 1/)).toBeInTheDocument();
    expect(screen.getByText(/Tracking: In transit/)).toBeInTheDocument();
  });

  it("only applies an AI nutrition proposal after explicit confirmation", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: true }, memory: { enabled: false } });
    aiApi.chat.mockResolvedValue({
      response: {
        text: "I can update your preferences.",
        metadata: { profileUpdateProposal: { age: 36, allergies: ["Peanuts", "Kiwi"] } },
      },
    });
    updateNutritionProfile.mockResolvedValue({ nutritionProfile: { age: 36 } });
    renderWidget();

    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    fireEvent.change(screen.getByLabelText("Message NutriCart AI"), { target: { value: "Please update my preferences" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByRole("region", { name: "Nutrition preference change proposal" })).toBeInTheDocument();
    expect(screen.getByText((_, element) => element?.tagName === "CODE" && element.textContent === '["Peanuts","Kiwi"]')).toBeInTheDocument();
    expect(updateNutritionProfile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(updateNutritionProfile).toHaveBeenCalledWith({
      age: 36,
      allergies: ["Peanuts", "Kiwi"],
    }));
    expect(await screen.findByRole("status")).toHaveTextContent("Nutrition preferences updated.");
  });

  it("does not apply an AI nutrition proposal when cancelled", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: true }, memory: { enabled: false } });
    aiApi.chat.mockResolvedValue({
      response: { text: "Suggested update.", metadata: { profileUpdateProposal: { nutritionGoals: ["High Protein"] } } },
    });
    renderWidget();

    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    fireEvent.change(screen.getByLabelText("Message NutriCart AI"), { target: { value: "Update my goals" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("region", { name: "Nutrition preference change proposal" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(updateNutritionProfile).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent("Proposal dismissed. No changes were saved.");
  });

  it("shows loading and an error when confirming a proposal fails", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: true }, memory: { enabled: false } });
    aiApi.chat.mockResolvedValue({
      response: { text: "Suggested update.", metadata: { profileUpdateProposal: { foodTypePreferences: "Solid" } } },
    });
    let rejectRequest;
    updateNutritionProfile.mockImplementation(() => new Promise((_, reject) => { rejectRequest = reject; }));
    renderWidget();

    fireEvent.click(await screen.findByRole("button", { name: "Open NutriCart AI" }));
    fireEvent.change(screen.getByLabelText("Message NutriCart AI"), { target: { value: "Update my food preferences" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByRole("region", { name: "Nutrition preference change proposal" });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("button", { name: "Saving…" })).toBeDisabled();
    rejectRequest(new Error("Profile service unavailable"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Profile service unavailable");
    expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  });

  it("shows memory-disabled behavior and conversation controls in the full page", async () => {
    aiApi.getConfig.mockResolvedValue({ enabled: true, ui: { floatingWidget: false, fullPageAssistant: true }, memory: { enabled: false } });
    aiApi.listConversations.mockResolvedValue({ items: [] });
    render(<MemoryRouter><AiAssistantProvider><AiAssistantPage /></AiAssistantProvider></MemoryRouter>);
    expect(await screen.findByRole("heading", { name: "AI assistant" })).toBeInTheDocument();
    expect(screen.getByText(/Memory is disabled/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New chat" })).toBeInTheDocument();
  });
});
