import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { test } from "node:test";
import { seedDemoCatalogLabels, DEMO_CATALOG_LABEL_SOURCE_ID } from "../src/database/demoCatalogLabelSeeder.js";

function createMemoryDb() {
    const products = [
        { _id: new ObjectId(), title: "Catalog Item A", updatedAt: new Date("2026-01-01T00:00:00Z") },
        {
            _id: new ObjectId(),
            title: "Catalog Item B",
            ingredientStatus: "verified",
            ingredientLabel: { originalText: "Existing verified label", entries: [], source: {} },
            updatedAt: new Date("2026-01-01T00:00:00Z")
        }
    ];
    const commands = [];
    return {
        products,
        commands,
        async command(command) { commands.push(command); },
        collection(name) {
            assert.equal(name, "products");
            return {
                async countDocuments() { return products.length; },
                find() {
                    return {
                        sort() { return this; },
                        limit() { return this; },
                        async toArray() { return products; }
                    };
                },
                async bulkWrite(operations) {
                    let matchedCount = 0;
                    let modifiedCount = 0;
                    for (const operation of operations) {
                        const { filter } = operation.updateOne;
                        const product = products.find((entry) => entry._id.equals(filter._id)
                            && entry.updatedAt.getTime() === filter.updatedAt.getTime()
                            && entry.demoData !== true);
                        if (!product) continue;
                        matchedCount += 1;
                        Object.assign(product, operation.updateOne.update.$set);
                        modifiedCount += 1;
                    }
                    return { matchedCount, modifiedCount };
                }
            };
        }
    };
}

test("demo catalog labels preview safely, preserve existing data, and apply idempotently after backup", async () => {
    const db = createMemoryDb();
    const now = () => new Date("2026-02-01T00:00:00Z");
    const preview = await seedDemoCatalogLabels(db, { limit: 2, now });

    assert.equal(preview.dryRun, true);
    assert.equal(preview.scanned, 2);
    assert.equal(preview.wouldUpdate, 1);
    assert.equal(preview.preservedExistingData, 1);
    assert.equal(preview.imported, 0);
    assert.equal(db.products[0].ingredientLabel, undefined);
    assert.equal(db.commands.length, 0);

    let backupCount = 0;
    const applied = await seedDemoCatalogLabels(db, {
        limit: 2,
        batchSize: 1,
        dryRun: false,
        now,
        writeBackup: async (snapshot) => {
            backupCount += 1;
            assert.equal(snapshot.products.length, 1);
            assert.equal(snapshot.products[0]._id.toHexString(), db.products[0]._id.toHexString());
            assert.equal(db.products[0].ingredientLabel, undefined);
        }
    });

    assert.equal(applied.imported, 1);
    assert.equal(backupCount, 1);
    assert.equal(db.commands[0].collMod, "products");
    assert.equal(db.products[0].demoData, true);
    assert.equal(db.products[0].ingredientLabel.source.provider, "demo_synthetic");
    assert.equal(db.products[0].ingredientLabel.source.sourceId.startsWith(DEMO_CATALOG_LABEL_SOURCE_ID), true);
    assert.equal(db.products[0].ingredientStatus, "unverified");
    assert.equal(db.products[0].allergenStatus, "unverified");
    assert.match(db.products[0].ingredientLabel.originalText, /DEMO ONLY/);
    assert.equal(db.products[1].ingredientLabel.originalText, "Existing verified label");

    const repeated = await seedDemoCatalogLabels(db, { limit: 2, dryRun: false, now });
    assert.equal(repeated.alreadySeeded, 1);
    assert.equal(repeated.preservedExistingData, 1);
    assert.equal(repeated.imported, 0);
    assert.equal(backupCount, 1);
});

test("demo catalog apply requires a durable backup before writes", async () => {
    const db = createMemoryDb();
    await assert.rejects(
        () => seedDemoCatalogLabels(db, { dryRun: false, limit: 1 }),
        /durable pre-import backup writer/
    );
    assert.equal(db.products[0].demoData, undefined);
    assert.equal(db.commands.length, 0);
});
