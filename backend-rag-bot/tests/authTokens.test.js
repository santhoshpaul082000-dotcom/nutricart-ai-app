import assert from "node:assert/strict";
import { test } from "node:test";
import { signAccessToken, verifyAccessToken } from "../src/features/auth/authTokens.js";

const config = {
    jwtSecret: "test-only-signing-secret-which-is-long-enough",
    issuer: "nutricart-api",
    audience: "nutricart-web",
    accessTokenMinutes: 10
};

test("validates access-token signature, issuer, audience, and expiration", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    const token = signAccessToken({ userId: "507f1f77bcf86cd799439011", sessionId: "507f1f77bcf86cd799439012", authVersion: 2, config, now });
    assert.equal(verifyAccessToken(token, config, now).ver, 2);
    assert.equal(verifyAccessToken(token, { ...config, issuer: "other-issuer" }, now), null);
    assert.equal(verifyAccessToken(token, { ...config, audience: "other-client" }, now), null);
    assert.equal(verifyAccessToken(token, { ...config, jwtSecret: "different-signing-secret-which-is-long" }, now), null);
    assert.equal(verifyAccessToken(token, config, new Date(now.getTime() + 11 * 60_000)), null);
});
