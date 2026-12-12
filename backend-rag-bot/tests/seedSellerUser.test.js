import assert from "node:assert/strict";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { ensureSeedSellerUser } from "../src/database/seedSellerUser.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

test("creates an active seller user for an existing seeded profile", async () => {
    const db = createMemoryAuthDatabase();
    const userId = new ObjectId();
    const createdAt = new Date("2026-12-11T00:00:00.000Z");
    const sellerProfile = { userId, companyName: "Seed Seller" };

    const user = await ensureSeedSellerUser(db, sellerProfile, "test-password-hash", createdAt);

    assert.equal(user._id, userId);
    assert.equal(user.emailNormalized, `seed-seller-${userId.toHexString()}@seed.nutricart.invalid`);
    assert.deepEqual(user.roles, ["SELLER"]);
    assert.equal(user.status, "active");
    assert.equal(user.createdAt, createdAt);
    assert.equal(await db.collection("users").findOne({ _id: userId }), user);
});

test("preserves an existing seller user's status and credentials", async () => {
    const db = createMemoryAuthDatabase();
    const userId = new ObjectId();
    const existing = {
        _id: userId,
        emailNormalized: "seller@example.test",
        passwordHash: "existing-password-hash",
        roles: ["SELLER"],
        status: "suspended"
    };
    await db.collection("users").insertOne(existing);

    const user = await ensureSeedSellerUser(
        db,
        { userId, companyName: "Seed Seller" },
        "new-password-hash",
        new Date("2026-12-11T00:00:00.000Z")
    );

    assert.equal(user, existing);
    assert.equal(user.status, "suspended");
    assert.equal(user.passwordHash, "existing-password-hash");
});
