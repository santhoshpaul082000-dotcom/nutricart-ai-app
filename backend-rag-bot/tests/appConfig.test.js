import assert from "node:assert/strict";
import { test } from "node:test";
import { loadAppConfig } from "../src/config/appConfig.js";

test("uses a configurable 15-minute inventory reservation default", () => {
    assert.equal(loadAppConfig({}).inventoryReservationMinutes, 15);
    assert.equal(loadAppConfig({ INVENTORY_RESERVATION_MINUTES: "20" }).inventoryReservationMinutes, 20);
});

test("rejects invalid reservation and rate-limit configuration", () => {
    assert.throws(() => loadAppConfig({ INVENTORY_RESERVATION_MINUTES: "0" }), /positive integer/);
    assert.throws(() => loadAppConfig({ RATE_LIMIT_MAX: "-1" }), /positive integer/);
});

test("validates authentication token and cookie configuration", () => {
    const secret = "a-secure-authentication-secret-that-is-long-enough";
    const config = loadAppConfig({ AUTH_JWT_SECRET: secret });
    assert.equal(config.auth.jwtSecret, secret);
    assert.equal(config.auth.accessTokenMinutes, 10);
    assert.throws(() => loadAppConfig({ AUTH_JWT_SECRET: "short" }), /at least 32 bytes/);
    assert.throws(() => loadAppConfig({ AUTH_COOKIE_SAME_SITE: "none" }), /requires AUTH_COOKIE_SECURE/);
    assert.equal(loadAppConfig({ AUTH_COOKIE_SAME_SITE: "none", AUTH_COOKIE_SECURE: "true" }).auth.cookieSecure, true);
});
