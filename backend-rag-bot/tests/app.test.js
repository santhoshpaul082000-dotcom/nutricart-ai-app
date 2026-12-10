import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";

let server;
let baseUrl;

before(async () => {
    const app = createApp({
        config: { corsOrigin: "http://localhost:5173", rateLimitMax: 30 },
        healthHandler: (_req, res) => res.status(200).json({ status: "ok" }),
        askService: async ({ question }) => ({ ok: true, answer: `Echo: ${question}` })
    });
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("preserves the RAG health endpoint and returns a request ID", async () => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "ok");
    assert.ok(response.headers.get("x-request-id"));
});

test("preserves POST /api/ask request and response behavior", async () => {
    const response = await fetch(`${baseUrl}/api/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "What is in this product?" })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        success: true,
        question: "What is in this product?",
        answer: "Echo: What is in this product?"
    });
});

test("returns a problem response for an unknown route", async () => {
    const response = await fetch(`${baseUrl}/missing`);
    const body = await response.json();
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("content-type"), "application/problem+json; charset=utf-8");
    assert.equal(body.status, 404);
});
