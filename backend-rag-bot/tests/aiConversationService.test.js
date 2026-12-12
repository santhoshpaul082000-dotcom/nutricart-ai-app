import assert from "node:assert/strict";
import { test } from "node:test";
import { createAIConversationService } from "../src/features/ai/aiConversationService.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

test("persists isolated conversations, messages, and compact context summaries", async () => {
    const db = createMemoryAuthDatabase();
    let timestamp = 0;
    const service = createAIConversationService({
        getDb: async () => db,
        now: () => new Date(Date.UTC(2026, 11, 11, 0, 0, timestamp++))
    });
    const customerA = "64b000000000000000000001";
    const customerB = "64b000000000000000000002";
    const conversation = await service.createConversation(customerA);

    await service.saveMessage(customerA, conversation.id, { role: "user", content: "Where is my order?" });
    await service.saveMessage(customerA, conversation.id, { role: "assistant", content: "I can check an order you own." });
    await service.saveMessage(customerA, conversation.id, { role: "user", content: "Here is the order number." });
    await service.saveMessage(customerA, conversation.id, { role: "assistant", content: "The order is confirmed." });

    const summary = await service.summarizeConversation(customerA, conversation.id, {
        contextLimit: 2,
        summarize: async ({ messages }) => `Summarized ${messages.length} earlier messages.`
    });
    assert.equal(summary, "Summarized 2 earlier messages.");
    const context = await service.getRecentContext(customerA, conversation.id, 2);
    assert.equal(context.summary, summary);
    assert.deepEqual(context.messages.map(({ role }) => role), ["user", "assistant"]);
    assert.equal((await service.getConversations(customerA)).length, 1);
    assert.equal((await service.getConversations(customerB)).length, 0);
    assert.equal((await service.getConversationMessages(customerA, conversation.id)).length, 4);

    await assert.rejects(
        () => service.getConversation(customerB, conversation.id),
        (error) => error.status === 404 && error.code === "CONVERSATION_NOT_FOUND"
    );
    assert.deepEqual(await service.deleteConversation(customerA, conversation.id), { deleted: true });
    await assert.rejects(
        () => service.getConversationMessages(customerA, conversation.id),
        (error) => error.status === 404 && error.code === "CONVERSATION_NOT_FOUND"
    );
});
