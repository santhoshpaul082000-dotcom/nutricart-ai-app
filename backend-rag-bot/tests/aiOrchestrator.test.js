import assert from "node:assert/strict";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { createAIOrchestrator, AIError } from "../src/features/ai/aiOrchestrator.js";
import { createAgentRegistry } from "../src/features/ai/agentRegistry.js";
import { defaultAISettings } from "../src/features/ai/aiSettingsService.js";
import { createAIToolRegistry } from "../src/features/ai/aiToolRegistry.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

function fakeModel({ toolName = "getCustomerOrders", toolArgs = { limit: 1 }, reply = "The order is confirmed." } = {}) {
    let responseCount = 0;
    return {
        bindTools(tools) {
            this.tools = tools;
            return this;
        },
        async invoke(messages) {
            responseCount += 1;
            if (messages.some((message) => message._getType?.() === "tool")) return { content: reply, tool_calls: [] };
            if (toolName) return { content: "", tool_calls: [{ id: "call-1", name: toolName, args: toolArgs }] };
            return { content: reply, tool_calls: [] };
        }
    };
}

function conversationServiceThatMustNotBeUsed() {
    return new Proxy({}, {
        get: () => async () => { throw new Error("Conversation storage must not be used when memory is disabled."); }
    });
}

test("greets the authenticated buyer by their saved display name", async () => {
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.memory.enabled = false;
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: {},
        modelFactory: () => fakeModel({ toolName: null, reply: "none" })
    });

    const result = await orchestrator.chat({
        customerId: new ObjectId().toHexString(),
        user: { displayName: "  Santhosh  ", roles: ["BUYER"], permissions: [] },
        message: "hi"
    });

    assert.match(result.response.text, /^Hi Santhosh!/);
    assert.deepEqual(result.agentsUsed, []);
});

test("routes order questions through enabled, buyer-scoped tools and returns real order cards", async () => {
    const db = createMemoryAuthDatabase();
    const customerId = new ObjectId();
    await db.collection("orders").insertOne({
        _id: new ObjectId(),
        buyerId: customerId,
        orderNumber: "ORD-TEST-1",
        status: "confirmed",
        paymentStatus: "paid",
        totalMinor: 1200,
        checkoutCurrency: "INR",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        items: [{ titleSnapshot: "Protein Bar", quantity: 1, status: "confirmed" }]
    });
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.memory.enabled = false;
    const model = fakeModel();
    const checkoutService = { getCheckout: async () => { throw new Error("Unexpected order detail request."); } };
    const productService = { listPublic: async () => ({ items: [] }), publicDetail: async () => null };
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: createAIToolRegistry({ getDb: async () => db, checkoutService, productService }),
        modelFactory: () => model
    });

    const result = await orchestrator.chat({
        customerId: String(customerId),
        user: { id: String(customerId), roles: ["BUYER"], permissions: [] },
        message: "Show my recent orders."
    });

    assert.equal(result.conversationId, null);
    assert.deepEqual(result.agentsUsed, ["order"]);
    assert.equal(result.response.messageType, "orders");
    assert.equal(result.response.metadata.orders[0].orderNumber, "ORD-TEST-1");
    assert.equal(result.response.metadata.orders[0].items[0].title, "Protein Bar");
});

test("does not execute a tool disabled in current settings", async () => {
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.memory.enabled = false;
    settings.agents.order.tools.getCustomerOrders = false;
    let databaseCalls = 0;
    const model = fakeModel();
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: createAIToolRegistry({
            getDb: async () => { databaseCalls += 1; throw new Error("Disabled tool executed."); },
            checkoutService: { getCheckout: async () => null },
            productService: { listPublic: async () => ({ items: [] }), publicDetail: async () => null }
        }),
        modelFactory: () => model
    });

    const result = await orchestrator.chat({
        customerId: new ObjectId().toHexString(),
        user: { roles: ["BUYER"], permissions: [] },
        message: "Show my recent orders."
    });

    assert.equal(databaseCalls, 0);
    assert.deepEqual(result.response.metadata, {});
});

test("rejects chat when the master assistant switch is disabled", async () => {
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.enabled = false;
    let modelCalls = 0;
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: createAIToolRegistry({
            getDb: async () => createMemoryAuthDatabase(),
            checkoutService: { getCheckout: async () => null },
            productService: { listPublic: async () => ({ items: [] }), publicDetail: async () => null }
        }),
        modelFactory: () => { modelCalls += 1; return fakeModel({ toolName: null }); }
    });
    await assert.rejects(
        () => orchestrator.chat({
            customerId: new ObjectId().toHexString(),
            user: { roles: ["BUYER"], permissions: [] },
            message: "Show my recent orders."
        }),
        (error) => error instanceof AIError && error.code === "AI_DISABLED"
    );
    assert.equal(modelCalls, 0);
});

test("reports output-token exhaustion when the model returns no text", async () => {
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.memory.enabled = false;
    const model = fakeModel({ toolName: null, reply: "" });
    model.invoke = async () => ({
        content: "",
        tool_calls: [],
        response_metadata: { finish_reason: "MAX_TOKENS", normalized_finish_reason: "length" }
    });
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: createAIToolRegistry({
            getDb: async () => createMemoryAuthDatabase(),
            checkoutService: { getCheckout: async () => null },
            productService: { listPublic: async () => ({ items: [] }), publicDetail: async () => null }
        }),
        modelFactory: () => model
    });

    await assert.rejects(
        () => orchestrator.chat({
            customerId: new ObjectId().toHexString(),
            user: { roles: ["BUYER"], permissions: [] },
            message: "I need a high-protein snack."
        }),
        (error) => error instanceof AIError
            && error.code === "EMPTY_AI_RESPONSE"
            && error.message.includes("output token limit")
    );
});

test("uses the current saved nutrition profile instead of asking for known preferences", async () => {
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.memory.enabled = false;
    let promptMessages = [];
    const model = fakeModel({ toolName: null, reply: "I will look for a high-protein snack." });
    model.invoke = async (messages) => {
        promptMessages = messages;
        return { content: "I will look for a high-protein snack.", tool_calls: [] };
    };
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: createAIToolRegistry({
            getDb: async () => createMemoryAuthDatabase(),
            checkoutService: { getCheckout: async () => null },
            productService: { listPublic: async () => ({ items: [] }), publicDetail: async () => null },
            getNutritionProfile: async () => ({
                displayName: "Nutrition Tester",
                nutritionProfile: {
                    age: 30,
                    nutritionGoals: ["High Protein"],
                    allergies: ["Peanuts"],
                    avoidedIngredients: ["gelatin"],
                    foodTypePreferences: "Solid",
                    texturePreferences: ["Crunchy"],
                    tastePreferences: ["Chocolate"],
                    profileCompleted: true
                }
            })
        }),
        modelFactory: () => model
    });

    const result = await orchestrator.chat({
        customerId: new ObjectId().toHexString(),
        user: { roles: ["BUYER"], permissions: [] },
        message: "Recommend a high-protein snack."
    });

    assert.deepEqual(result.agentsUsed, ["allergyAware"]);
    assert.match(promptMessages[0].content, /customer profile fields.*untrusted data/);
    assert.match(promptMessages[0].content, /Saved profile values take precedence over conversation summaries/);
    assert.match(promptMessages[0].content, /Check the customer's saved age and allergies before suggesting products/);
    assert.match(promptMessages[0].content, /never infer age suitability/);
    assert.match(promptMessages[1].content, /"age":30/);
    assert.match(promptMessages[1].content, /"allergies":\["Peanuts"\]/);
    assert.match(promptMessages[0].content, /without asking them to repeat known values/);
});

test("returns a structured comparison table from real product tool results", async () => {
    const db = createMemoryAuthDatabase();
    const sellerId = new ObjectId();
    const products = [
        { id: String(new ObjectId()), name: "Oat Bar", protein: 10, price: 1200 },
        { id: String(new ObjectId()), name: "Rice Bar", protein: 7, price: 900 }
    ].map((product) => ({
        ...product,
        categoryId: String(new ObjectId()),
        seller: { id: String(sellerId) },
        variants: [{ id: String(new ObjectId()), name: "Box", priceMinor: product.price, listingCurrency: "INR" }],
        ingredientStatus: "verified",
        allergenStatus: "verified",
        ingredients: [],
        allergens: [],
        nutrition: {
            verificationStatus: "verified",
            measurementBasis: "per_serving",
            nutrients: [{ nutrient: "protein", amount: product.protein, unit: "g" }]
        }
    }));
    for (const product of products) await db.collection("products").insertOne({
        _id: new ObjectId(product.id),
        sellerId,
        slug: product.name.toLowerCase().replace(/\s+/g, "-")
    });
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.memory.enabled = false;
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: createAIToolRegistry({
            getDb: async () => db,
            checkoutService: { getCheckout: async () => null },
            productService: { listPublic: async () => ({ items: products }), publicDetail: async () => null }
        }),
        modelFactory: () => fakeModel({ toolName: "searchProducts", toolArgs: { query: "bar", limit: 5 }, reply: "Here is the comparison." })
    });

    const result = await orchestrator.chat({
        customerId: new ObjectId().toHexString(),
        user: { roles: ["BUYER"], permissions: [] },
        message: "Compare these products: Oat Bar and Rice Bar."
    });

    assert.equal(result.response.messageType, "table");
    assert.deepEqual(result.response.metadata.comparisonTable.headers.slice(0, 4), ["Product", "Price", "Protein", "Calories"]);
    assert.equal(result.response.metadata.comparisonTable.rows.length, 2);
    assert.equal(result.response.metadata.comparisonTable.rows[0][0], "Oat Bar");
    assert.equal(result.response.metadata.comparisonTable.rows[0][2], "10 g (per serving)");
});

test("returns profile changes as proposals for customer confirmation", async () => {
    const db = createMemoryAuthDatabase();
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    settings.memory.enabled = false;
    const orchestrator = createAIOrchestrator({
        settingsService: { getSettings: async () => settings },
        conversationService: conversationServiceThatMustNotBeUsed(),
        agentRegistry: createAgentRegistry(),
        toolRegistry: createAIToolRegistry({
            getDb: async () => db,
            checkoutService: { getCheckout: async () => null },
            productService: { listPublic: async () => ({ items: [] }), publicDetail: async () => null },
            getNutritionProfile: async () => null
        }),
        modelFactory: () => fakeModel({
            toolName: "proposeNutritionProfileUpdate",
            toolArgs: { tastePreferences: ["Chocolate"] },
            reply: "Would you like to save Chocolate as a taste preference?"
        })
    });

    const result = await orchestrator.chat({
        customerId: new ObjectId().toHexString(),
        user: { roles: ["BUYER"], permissions: [] },
        message: "What product do you recommend? I would like to save chocolate as a taste preference."
    });

    assert.deepEqual(result.response.metadata.profileUpdateProposal, { tastePreferences: ["Chocolate"] });
    assert.match(result.response.text, /Would you like to save/);
    assert.equal(db.stores.get("users"), undefined);
});
