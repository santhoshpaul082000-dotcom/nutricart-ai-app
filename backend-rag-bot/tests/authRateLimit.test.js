import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthRateLimit } from "../src/http/middleware/authRateLimit.js";

test("limits repeated authentication attempts by client and normalized account identifier", async () => {
    const limiter = createAuthRateLimit({ max: 1, windowMs: 60_000 });
    const invoke = (ip, email) => new Promise((resolve) => {
        const req = { ip, body: { email } };
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this; },
            type() { return this; },
            setHeader() {},
            json(body) { resolve({ status: this.statusCode, body }); }
        };
        limiter(req, res, () => resolve({ status: 200 }));
    });
    assert.equal((await invoke("127.0.0.1", "Buyer@Example.com")).status, 200);
    assert.equal((await invoke("127.0.0.2", "buyer@example.com")).status, 429);
    assert.equal((await invoke("127.0.0.1", "different@example.com")).status, 429);
});
