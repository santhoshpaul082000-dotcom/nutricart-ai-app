import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { test } from "node:test";
import {
    ALLERGEN_TAXONOMY,
    matchProductIdentity,
    normalizeAllergenName,
    normalizeIngredientName,
    parseOpenFoodFactsRecord,
    seedProductIngredients,
    serializeProductLabelBackup
} from "../src/database/productIngredientSeeder.js";

const productId = new ObjectId();
const gtin = "0000000000000";

const product = () => ({
    _id: productId,
    title: "Demo Pea Protein Mix",
    brand: "Demo Brand",
    netQuantity: { amount: 500, unit: "g" },
    ingredients: []
});

const sourceRecord = () => ({
    code: gtin,
    product_name: "Demo Pea Protein Mix",
    brands: "Demo Brand",
    quantity: "500 g",
    ingredients_text_en: "Pea protein, cocoa",
    ingredients: [{ text: "Pea protein" }, { text: "Cocoa" }],
    allergens: "en:milk",
    allergens_tags: ["en:milk"],
    traces: "May contain peanuts",
    traces_tags: ["en:peanuts"]
});

function createMemoryDb(products = [product()]) {
    let updateCount = 0;
    const variants = [{ productId, barcode: gtin, title: "500g" }];
    return {
        products,
        get updateCount() { return updateCount; },
        collection(name) {
            if (name === "products") return {
                async countDocuments() { return products.length; },
                find() {
                    return {
                        sort() { return this; },
                        async toArray() { return products; }
                    };
                },
                async updateOne(filter, update) {
                    const target = products.find((entry) => entry._id.equals(filter._id));
                    if (!target) return { matchedCount: 0, modifiedCount: 0 };
                    Object.assign(target, update.$set || {});
                    for (const key of Object.keys(update.$unset || {})) delete target[key];
                    updateCount += 1;
                    return { matchedCount: 1, modifiedCount: 1 };
                }
            };
            if (name === "product_variants") return {
                find(filter) {
                    return {
                        async toArray() {
                            return variants.filter((entry) => filter.productId.$in.some((id) => id.equals(entry.productId)));
                        }
                    };
                }
            };
            throw new Error(`Unexpected collection: ${name}`);
        }
    };
}

test("normalizes ingredient names and maps supported allergen taxonomy", () => {
    assert.equal(normalizeIngredientName("en:PEA-protein"), "pea protein");
    assert.equal(normalizeAllergenName("en:tree-nuts"), "Tree nuts");
    const sourceTags = [
        "en:peanuts", "en:nuts", "en:milk", "en:eggs", "en:soybeans",
        "en:wheat", "en:gluten", "en:fish", "en:crustaceans", "en:molluscs",
        "en:sesame-seeds", "en:mustard", "en:celery", "en:lupin",
        "en:sulphur-dioxide-and-sulphites"
    ];
    assert.deepEqual(sourceTags.map(normalizeAllergenName), ALLERGEN_TAXONOMY);
});

test("matches only exact GTIN or exact brand, product name, and package size", () => {
    const item = product();
    assert.deepEqual(matchProductIdentity(item, sourceRecord(), { barcode: gtin }), { matched: true, method: "gtin" });
    assert.equal(matchProductIdentity(item, { ...sourceRecord(), code: "4006381333932" }, { barcode: gtin }).matched, false);
    assert.equal(matchProductIdentity(item, { ...sourceRecord(), product_name: "Bioavailable Pea Protein Powder" }, {}).matched, false);
    assert.equal(matchProductIdentity(item, { ...sourceRecord(), quantity: "250 g" }, {}).matched, false);
    assert.deepEqual(matchProductIdentity(item, sourceRecord(), {}), { matched: true, method: "exact_brand_name_package" });
});

test("preserves source label text and distinguishes declarations from cross-contact", () => {
    const parsed = parseOpenFoodFactsRecord(sourceRecord(), new Date("2026-01-01T00:00:00Z"));
    assert.equal(parsed.ingredientLabel.originalText, "Pea protein, cocoa");
    assert.deepEqual(parsed.ingredientLabel.entries.map((entry) => entry.name), ["pea protein", "cocoa"]);
    assert.deepEqual(parsed.allergens.map(({ name, status }) => ({ name, status })), [
        { name: "Milk", status: "contains" },
        { name: "Peanuts", status: "may_contain" }
    ]);
    assert.equal(parsed.ingredientStatus, "unverified");
    assert.equal(parsed.allergenStatus, "unverified");
});

test("normalizes allergens from plain cross-contact statements without discarding source wording", () => {
    const parsed = parseOpenFoodFactsRecord({
        ...sourceRecord(),
        allergens: "",
        allergens_tags: [],
        traces: "May contain traces of peanuts and milk",
        traces_tags: []
    });
    assert.deepEqual(parsed.allergens.map(({ name, status }) => ({ name, status })), [
        { name: "Peanuts", status: "may_contain" },
        { name: "Milk", status: "may_contain" }
    ]);
    assert.deepEqual(parsed.allergenLabel.crossContactWarnings, ["May contain traces of peanuts and milk"]);
});

test("serializes product backups with MongoDB Extended JSON", () => {
    const serialized = serializeProductLabelBackup({
        createdAt: new Date("2026-01-01T00:00:00Z"),
        products: [{ _id: new ObjectId() }]
    });
    assert.match(serialized, /"\$oid"/);
    assert.match(serialized, /"\$date"/);
});

test("dry-run previews matched labels without writing to MongoDB", async () => {
    const db = createMemoryDb();
    const report = await seedProductIngredients(db, {
        dryRun: true,
        now: () => new Date("2026-01-01T00:00:00Z"),
        sourceClient: { findForProduct: async () => ({ record: sourceRecord(), match: { method: "gtin" } }) }
    });

    assert.equal(report.totalExistingProducts, 1);
    assert.equal(report.matched, 1);
    assert.equal(report.productsWithImportedIngredients, 0);
    assert.equal(report.productsWithAllergenInformation, 0);
    assert.equal(report.wouldImportIngredients, 1);
    assert.equal(report.wouldImportAllergenInformation, 1);
    assert.equal(report.wouldUpdate, 1);
    assert.equal(report.imported, 0);
    assert.equal(db.updateCount, 0);
    assert.equal(db.products[0].ingredientLabel, undefined);
});

test("applies idempotently after requiring a backup and does not replace verified data", async () => {
    const db = createMemoryDb();
    let backups = 0;
    const dependencies = {
        dryRun: false,
        now: () => new Date("2026-01-01T00:00:00Z"),
        sourceClient: { findForProduct: async () => ({ record: sourceRecord() }) },
        writeBackup: async (snapshot) => {
            backups += 1;
            assert.equal(snapshot.products.length, 1);
            assert.equal(snapshot.products[0].ingredientLabel, undefined);
        }
    };
    const first = await seedProductIngredients(db, dependencies);
    const second = await seedProductIngredients(db, dependencies);

    assert.equal(first.imported, 1);
    assert.equal(first.productsWithImportedIngredients, 1);
    assert.equal(first.productsWithAllergenInformation, 1);
    assert.equal(second.imported, 0);
    assert.equal(backups, 1);
    assert.equal(db.updateCount, 1);
    assert.equal(db.products[0].ingredientStatus, "unverified");
    assert.equal(db.products[0].allergens[1].status, "may_contain");

    const verified = {
        ...product(),
        ingredientStatus: "verified",
        allergenStatus: "verified",
        ingredientLabel: { originalText: "Manually verified", entries: [], source: {} },
        allergens: [{ name: "Milk", status: "contains" }]
    };
    const verifiedDb = createMemoryDb([verified]);
    const preserved = await seedProductIngredients(verifiedDb, {
        dryRun: true,
        onlyMissing: false,
        sourceClient: { findForProduct: async () => ({ record: sourceRecord() }) }
    });
    assert.equal(verifiedDb.updateCount, 0);
    assert.equal(verified.ingredientLabel.originalText, "Manually verified");
    assert.deepEqual(verified.allergens, [{ name: "Milk", status: "contains" }]);
    assert.equal(preserved.preservedVerifiedRecords, 1);
});

test("records failed imports only after backup and retries them explicitly", async () => {
    const db = createMemoryDb();
    const backups = [];
    const first = await seedProductIngredients(db, {
        dryRun: false,
        sourceClient: {
            findForProduct: async () => {
                throw Object.assign(new Error("provider unavailable"), { code: "OFF_HTTP_503" });
            }
        },
        writeBackup: async (snapshot) => backups.push(snapshot)
    });
    assert.equal(first.failed, 1);
    assert.equal(db.products[0].ingredientSeedState.status, "failed");
    assert.equal(backups.length, 1);

    const retried = await seedProductIngredients(db, {
        dryRun: false,
        retryFailed: true,
        sourceClient: { findForProduct: async () => ({ record: sourceRecord() }) },
        writeBackup: async (snapshot) => backups.push(snapshot)
    });
    assert.equal(retried.scanned, 1);
    assert.equal(retried.imported, 1);
    assert.equal(db.products[0].ingredientSeedState, undefined);
    assert.equal(backups.length, 2);
});
