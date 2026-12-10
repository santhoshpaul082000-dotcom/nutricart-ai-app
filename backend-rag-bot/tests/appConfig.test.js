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
