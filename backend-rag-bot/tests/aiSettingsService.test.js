import assert from "node:assert/strict";
import { test } from "node:test";
import { createAISettingsService, publicAISettings } from "../src/features/ai/aiSettingsService.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

test("loads defaults, persists validated settings, and returns a sanitized public view", async () => {
    const db = createMemoryAuthDatabase();
    const service = createAISettingsService({ getDb: async () => db, env: { LLM_MODEL: "gemini-test" } });

    const defaults = await service.getSettings();
    assert.equal(defaults.model.model, "gemini-test");
    assert.equal(defaults.agents.allergyAware.enabled, true);
    assert.equal(defaults.agents.cart.tools.addProductToCart, true);
    const saved = await service.saveSettings({
        enabled: false,
        memory: { enabled: false, contextLimit: 12 },
        agents: {
            order: { tools: { getOrderStatus: false } },
            cart: { tools: { addProductToCart: false } }
        }
    });

    assert.equal(saved.enabled, false);
    assert.equal(saved.memory.enabled, false);
    assert.equal(saved.memory.contextLimit, 12);
    assert.equal(saved.agents.order.tools.getOrderStatus, false);
    assert.equal(saved.agents.order.tools.getOrderDetails, true);
    assert.equal(saved.agents.cart.tools.addProductToCart, false);
    assert.equal(saved.agents.allergyAware.enabled, true);
    const publicSettings = publicAISettings(saved);
    assert.deepEqual(publicSettings, { enabled: false, ui: { floatingWidget: true, fullPageAssistant: true }, memory: { enabled: false } });
    assert.equal(Object.hasOwn(publicSettings, "model"), false);

    const reloaded = createAISettingsService({ getDb: async () => db, env: { LLM_MODEL: "gemini-test" } });
    assert.equal((await reloaded.getSettings()).enabled, false);
});

test("rejects invalid model settings and supports restoring defaults", async () => {
    const db = createMemoryAuthDatabase();
    const service = createAISettingsService({ getDb: async () => db, env: { LLM_MODEL: "gemini-test" } });

    await assert.rejects(
        () => service.saveSettings({ model: { provider: "other-provider" } }),
        (error) => error.status === 400 && error.code === "INVALID_AI_SETTINGS"
    );
    await assert.rejects(
        () => service.saveSettings({ agents: { order: { tools: { getOrderStatus: "false" } } } }),
        (error) => error.status === 400 && error.code === "INVALID_AI_SETTINGS"
    );

    await service.saveSettings({ enabled: false });
    const reset = await service.resetSettings();
    assert.equal(reset.enabled, true);
    assert.equal(reset.model.provider, "gemini");
});
