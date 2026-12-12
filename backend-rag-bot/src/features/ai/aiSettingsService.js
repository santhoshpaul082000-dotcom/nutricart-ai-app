const ORDER_TOOLS = ["getCustomerOrders", "getOrderDetails", "getOrderStatus", "getTrackingInformation"];
const PRODUCT_TOOLS = ["searchProducts", "getProductDetails", "getProductNutrition", "getCustomerPreferences", "getNutritionHistory", "recommendProducts", "proposeNutritionProfileUpdate"];
const ALLERGY_TOOLS = ["searchProducts", "getProductDetails", "getCustomerPreferences", "recommendProducts"];
const CART_TOOLS = ["searchProducts", "getCart", "addProductToCart", "updateCartItem", "removeCartItem"];
const SETTING_KEYS = ["enabled", "ui", "memory", "model", "agents"];

export class AISettingsError extends Error {
    constructor(status, message, code = "AI_SETTINGS_ERROR") {
        super(message);
        this.name = "AISettingsError";
        this.status = status;
        this.code = code;
    }
}

export function defaultAISettings(env = process.env) {
    return {
        enabled: true,
        ui: { floatingWidget: true, fullPageAssistant: true },
        memory: { enabled: true, contextLimit: 20, summarizationEnabled: true },
        model: {
            provider: "gemini",
            model: env.LLM_MODEL || "gemini-2.0-flash",
            temperature: 0.4,
            maxTokens: 2048
        },
        agents: {
            order: {
                enabled: true,
                tools: {
                    getCustomerOrders: true,
                    getOrderDetails: true,
                    getOrderStatus: true,
                    getTrackingInformation: false
                }
            },
            productSuggestion: {
                enabled: true,
                tools: {
                    searchProducts: true,
                    getProductDetails: true,
                    getProductNutrition: true,
                    getCustomerPreferences: false,
                    getNutritionHistory: false,
                    recommendProducts: true,
                    proposeNutritionProfileUpdate: true
                }
            },
            allergyAware: {
                enabled: true,
                tools: Object.fromEntries(ALLERGY_TOOLS.map((toolId) => [toolId, true]))
            },
            cart: {
                enabled: true,
                tools: Object.fromEntries(CART_TOOLS.map((toolId) => [toolId, true]))
            }
        }
    };
}

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rejectUnknownKeys(value, allowed, label) {
    if (!isRecord(value)) throw new AISettingsError(400, `${label} must be an object.`, "INVALID_AI_SETTINGS");
    const unknown = Object.keys(value).find((key) => !allowed.includes(key));
    if (unknown) throw new AISettingsError(400, `${label}.${unknown} is not supported.`, "INVALID_AI_SETTINGS");
}

function mergeSection(base, input, allowed, label) {
    if (input === undefined) return { ...base };
    rejectUnknownKeys(input, allowed, label);
    return { ...base, ...input };
}

function requireBoolean(value, label) {
    if (typeof value !== "boolean") throw new AISettingsError(400, `${label} must be a boolean.`, "INVALID_AI_SETTINGS");
}

function mergeTools(base, input, allowed, label) {
    const tools = mergeSection(base, input, allowed, label);
    for (const [name, enabled] of Object.entries(tools)) requireBoolean(enabled, `${label}.${name}`);
    return tools;
}

export function validateAISettings(input, base = defaultAISettings()) {
    rejectUnknownKeys(input, SETTING_KEYS, "settings");
    const settings = { ...base };

    if (input.enabled !== undefined) settings.enabled = input.enabled;
    requireBoolean(settings.enabled, "enabled");

    if (input.ui !== undefined) {
        rejectUnknownKeys(input.ui, ["floatingWidget", "fullPageAssistant"], "ui");
        settings.ui = { ...base.ui, ...input.ui };
    }
    requireBoolean(settings.ui.floatingWidget, "ui.floatingWidget");
    requireBoolean(settings.ui.fullPageAssistant, "ui.fullPageAssistant");

    if (input.memory !== undefined) {
        rejectUnknownKeys(input.memory, ["enabled", "contextLimit", "summarizationEnabled"], "memory");
        settings.memory = { ...base.memory, ...input.memory };
    }
    requireBoolean(settings.memory.enabled, "memory.enabled");
    requireBoolean(settings.memory.summarizationEnabled, "memory.summarizationEnabled");
    if (!Number.isInteger(settings.memory.contextLimit) || settings.memory.contextLimit < 2 || settings.memory.contextLimit > 100) {
        throw new AISettingsError(400, "memory.contextLimit must be an integer from 2 to 100.", "INVALID_AI_SETTINGS");
    }

    if (input.model !== undefined) {
        rejectUnknownKeys(input.model, ["provider", "model", "temperature", "maxTokens"], "model");
        settings.model = { ...base.model, ...input.model };
    }
    if (settings.model.provider !== "gemini") throw new AISettingsError(400, "Only the Gemini provider is supported.", "INVALID_AI_SETTINGS");
    if (typeof settings.model.model !== "string" || !/^[A-Za-z0-9._:/-]{1,120}$/.test(settings.model.model)) {
        throw new AISettingsError(400, "model.model is invalid.", "INVALID_AI_SETTINGS");
    }
    if (typeof settings.model.temperature !== "number" || !Number.isFinite(settings.model.temperature)
        || settings.model.temperature < 0 || settings.model.temperature > 2) {
        throw new AISettingsError(400, "model.temperature must be between 0 and 2.", "INVALID_AI_SETTINGS");
    }
    if (!Number.isInteger(settings.model.maxTokens) || settings.model.maxTokens < 128 || settings.model.maxTokens > 8192) {
        throw new AISettingsError(400, "model.maxTokens must be an integer from 128 to 8192.", "INVALID_AI_SETTINGS");
    }

    if (input.agents !== undefined) rejectUnknownKeys(input.agents, ["order", "productSuggestion", "allergyAware", "cart"], "agents");
    settings.agents = structuredClone(base.agents);
    for (const [agentId, toolIds] of [
        ["order", ORDER_TOOLS],
        ["productSuggestion", PRODUCT_TOOLS],
        ["allergyAware", ALLERGY_TOOLS],
        ["cart", CART_TOOLS]
    ]) {
        const agentInput = input.agents?.[agentId];
        if (agentInput !== undefined) rejectUnknownKeys(agentInput, ["enabled", "tools"], `agents.${agentId}`);
        const agent = { ...base.agents[agentId], ...(agentInput || {}) };
        requireBoolean(agent.enabled, `agents.${agentId}.enabled`);
        agent.tools = mergeTools(base.agents[agentId].tools, agentInput?.tools, toolIds, `agents.${agentId}.tools`);
        settings.agents[agentId] = agent;
    }

    return settings;
}

export function publicAISettings(settings) {
    return {
        enabled: settings.enabled,
        ui: { ...settings.ui },
        memory: { enabled: settings.memory.enabled }
    };
}

export function createAISettingsService({ getDb, env = process.env, now = () => new Date(), cacheTtlMs = 2000 } = {}) {
    let cachedSettings;
    let cachedUntil = 0;

    async function database() {
        if (typeof getDb !== "function") throw new AISettingsError(503, "AI settings storage is unavailable.", "AI_SETTINGS_UNAVAILABLE");
        return getDb();
    }

    function cache(settings) {
        cachedSettings = structuredClone(settings);
        cachedUntil = Date.now() + cacheTtlMs;
        return structuredClone(cachedSettings);
    }

    async function getSettings({ forceRefresh = false } = {}) {
        if (!forceRefresh && cachedSettings && Date.now() < cachedUntil) return structuredClone(cachedSettings);
        const db = await database();
        const stored = await db.collection("app_settings").findOne({ key: "ai_assistant" });
        const defaults = defaultAISettings(env);
        if (!stored) return cache(defaults);
        try {
            return cache(validateAISettings(stored.value, defaults));
        } catch (error) {
            if (error instanceof AISettingsError) {
                throw new AISettingsError(503, "Stored AI settings are invalid. An administrator must reset them.", "INVALID_STORED_AI_SETTINGS");
            }
            throw error;
        }
    }

    async function saveSettings(input, { reset = false } = {}) {
        const db = await database();
        const defaults = defaultAISettings(env);
        const current = reset ? defaults : await getSettings({ forceRefresh: true });
        const settings = reset ? defaults : validateAISettings(input, current);
        const collection = db.collection("app_settings");
        const timestamp = now();
        const existing = await collection.findOne({ key: "ai_assistant" });
        if (existing) {
            await collection.updateOne({ _id: existing._id, key: "ai_assistant" }, { $set: { value: settings, updatedAt: timestamp } });
        } else {
            try {
                await collection.insertOne({ key: "ai_assistant", value: settings, createdAt: timestamp, updatedAt: timestamp });
            } catch (error) {
                if (error?.code !== 11000) throw error;
                await collection.updateOne({ key: "ai_assistant" }, { $set: { value: settings, updatedAt: timestamp } });
            }
        }
        return cache(settings);
    }

    return {
        getSettings,
        saveSettings,
        resetSettings: () => saveSettings(null, { reset: true }),
        getAvailableModels: async () => {
            const settings = await getSettings();
            return [settings.model.model];
        }
    };
}
