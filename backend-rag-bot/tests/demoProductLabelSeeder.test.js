import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { test } from "node:test";
import {
    seedDemoProductLabels,
    rollbackDemoProductLabels,
    DEMO_PRODUCT_LABEL_SEED_KEY
} from "../src/database/demoProductLabelSeeder.js";

function createMemoryDb() {
    const sellerId = new ObjectId();
    const categoryId = new ObjectId();
    const products = [];
    const variants = [];
    const commands = [];
    const database = {
        products,
        variants,
        commands,
        async command(command) {
            commands.push(command);
        },
        collection(name) {
            if (name === "seller_profiles") return {
                async findOne() { return { _id: sellerId, listingCurrency: "USD" }; }
            };
            if (name === "categories") return {
                async findOne() { return { _id: categoryId }; }
            };
            if (name === "products") return {
                async findOne(filter) { return products.find((entry) => entry.seedKey === filter.seedKey) || null; },
                async insertOne(document) {
                    products.push(document);
                    return { insertedId: document._id };
                },
                async deleteOne(filter) {
                    const index = products.findIndex((entry) => entry._id.equals(filter._id) && entry.seedKey === filter.seedKey);
                    if (index >= 0) products.splice(index, 1);
                    return { deletedCount: index >= 0 ? 1 : 0 };
                }
            };
            if (name === "product_variants") return {
                async findOne(filter) {
                    return variants.find((entry) => entry.productId.equals(filter.productId) && entry.sku === filter.sku) || null;
                },
                async insertOne(document) {
                    variants.push(document);
                    return { insertedId: new ObjectId() };
                },
                async deleteMany(filter) {
                    const matching = variants.filter((entry) =>
                        entry.productId.equals(filter.productId)
                        && entry.sellerId.equals(filter.sellerId)
                        && entry.sku === filter.sku
                    );
                    for (const entry of matching) variants.splice(variants.indexOf(entry), 1);
                    return { deletedCount: matching.length };
                }
            };
            throw new Error(`Unexpected collection: ${name}`);
        }
    };
    return database;
}

test("demo label seeding previews without writes, then adds one clearly synthetic product idempotently", async () => {
    const db = createMemoryDb();
    const now = () => new Date("2026-01-01T00:00:00Z");
    const preview = await seedDemoProductLabels(db, { now });
    assert.equal(preview.dryRun, true);
    assert.equal(preview.databaseWrites, 0);
    assert.equal(db.products.length, 0);
    assert.equal(db.variants.length, 0);
    assert.equal(db.commands.length, 0);

    const applied = await seedDemoProductLabels(db, { apply: true, now });
    assert.equal(applied.databaseWrites, 2);
    assert.equal(db.commands[0].collMod, "products");
    assert.equal(db.products.length, 1);
    assert.equal(db.variants.length, 1);
    assert.equal(db.products[0].seedKey, DEMO_PRODUCT_LABEL_SEED_KEY);
    assert.equal(db.products[0].demoData, true);
    assert.equal(db.products[0].ingredientLabel.source.provider, "demo_synthetic");
    assert.equal(db.products[0].ingredientStatus, "unverified");
    assert.equal(db.products[0].allergenStatus, "unverified");
    assert.match(db.products[0].title, /^\[DEMO ONLY\]/);

    const repeated = await seedDemoProductLabels(db, { apply: true, now });
    assert.equal(repeated.alreadySeeded, true);
    assert.equal(repeated.complete, true);
    assert.equal(repeated.databaseWrites, 0);
    assert.equal(db.products.length, 1);
    assert.equal(db.variants.length, 1);
    assert.equal(db.commands.length, 1);

    const rolledBack = await rollbackDemoProductLabels(db, applied.productId);
    assert.equal(rolledBack.rolledBack, true);
    assert.equal(rolledBack.deletedVariants, 1);
    assert.equal(db.products.length, 0);
    assert.equal(db.variants.length, 0);
});
