import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createAskQuestionController } from "../src/controllers/ragController.js";

function createMockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        }
    };
}

describe("createAskQuestionController", () => {
    it("returns 400 when question is missing", async () => {
        const controller = createAskQuestionController({
            llm: {},
            embeddings: {},
            askService: async () => ({ ok: true, status: 200, answer: "unused" })
        });
        const res = createMockRes();

        await controller({ body: {} }, res);

        assert.equal(res.statusCode, 400);
        assert.equal(res.body.success, false);
        assert.equal(res.body.message, "Question is required");
    });

    it("returns service error status when question is rejected or not found", async () => {
        const controller = createAskQuestionController({
            llm: {},
            embeddings: {},
            askService: async () => ({
                ok: false,
                status: 403,
                message: "Question is outside the allowed domain"
            })
        });
        const res = createMockRes();

        await controller({ body: { question: "unrelated topic" } }, res);

        assert.equal(res.statusCode, 403);
        assert.equal(res.body.success, false);
        assert.equal(res.body.message, "Question is outside the allowed domain");
    });

    it("returns 200 with trimmed question and answer on success", async () => {
        const controller = createAskQuestionController({
            llm: {},
            embeddings: {},
            askService: async ({ question }) => ({
                ok: true,
                status: 200,
                answer: `Answer for: ${question}`
            })
        });
        const res = createMockRes();

        await controller({ body: { question: "  What is RAG?  " } }, res);

        assert.equal(res.statusCode, 200);
        assert.deepEqual(res.body, {
            success: true,
            question: "What is RAG?",
            answer: "Answer for: What is RAG?"
        });
    });

    it("returns 500 when service throws an unexpected error", async () => {
        const controller = createAskQuestionController({
            llm: {},
            embeddings: {},
            askService: async () => {
                throw new Error("DB down");
            }
        });
        const res = createMockRes();

        await controller({ body: { question: "What is RAG?" } }, res);

        assert.equal(res.statusCode, 500);
        assert.equal(res.body.success, false);
        assert.equal(res.body.message, "Internal server error");
    });
});
