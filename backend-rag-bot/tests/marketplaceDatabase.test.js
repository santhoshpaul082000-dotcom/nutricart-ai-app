import assert from "node:assert/strict";
import { test } from "node:test";
import { MARKETPLACE_INDEXES } from "../src/database/indexes.js";
import { initializeMarketplaceDatabase } from "../src/database/initializeMarketplaceDatabase.js";
import { MARKETPLACE_COLLECTION_NAMES, MARKETPLACE_COLLECTION_SCHEMAS } from "../src/database/schemas.js";
import { seedMarketplaceCatalog } from "../src/database/seedMarketplaceCatalog.js";

function createMemoryDb() {
    const collections = new Map();
    const commands = [];
    return {
        collections,
        commands,
        listCollections({ name }) {
            return { toArray: async () => collections.has(name) ? [{ name }] : [] };
        },
        async createCollection(name, options) {
            collections.set(name, { validator: options.validator, indexes: new Map(), documents: new Map() });
            return this.collection(name);
        },
        async command(command) {
            commands.push(command);
            const collection = collections.get(command.collMod);
            collection.validator = command.validator;
        },
        collection(name) {
            if (!collections.has(name)) {
                collections.set(name, { indexes: new Map(), documents: new Map() });
            }
            const data = collections.get(name);
            return {
                async createIndexes(indexes) {
                    for (const spec of indexes) data.indexes.set(spec.name, spec);
                    return indexes.map((spec) => spec.name);
                },
                async updateOne(filter, update, options = {}) {
                    const key = filter.seedKey;
                    if (!data.documents.has(key) && options.upsert) {
                        data.documents.set(key, update.$setOnInsert);
                    }
                    return { upsertedCount: data.documents.has(key) ? 1 : 0 };
                },
                async findOne(filter) {
                    return [...data.documents.values()].find((document) => document._id === filter._id) || null;
                }
            };
        }
    };
}

test("initializes the marketplace schemas and indexes idempotently without touching RAG", async () => {
    const db = createMemoryDb();
    const first = await initializeMarketplaceDatabase(db);
    const createdNames = [...db.collections.keys()].sort();
    const firstIndexCounts = [...db.collections.values()].map((collection) => collection.indexes.size);

    const second = await initializeMarketplaceDatabase(db);

    assert.equal(first.collections, 29);
    assert.deepEqual(second, first);
    assert.equal(db.collections.size, 29);
    assert.deepEqual([...db.collections.keys()].sort(), createdNames);
    assert.deepEqual([...db.collections.values()].map((collection) => collection.indexes.size), firstIndexCounts);
    assert.equal(db.collections.has("rag_collection"), false);
    assert.equal(MARKETPLACE_COLLECTION_NAMES.includes("rag_collection"), false);
    assert.ok(db.commands.length >= 25);
});

test("declares unique constraints and validator requirements for identity and money", () => {
    assert.equal(MARKETPLACE_INDEXES.users.find((entry) => entry.name === "uq_users_email_normalized").unique, true);
    assert.equal(MARKETPLACE_INDEXES.payment_attempts.find((entry) => entry.name === "uq_payment_attempt_idempotency").unique, true);
    assert.equal(MARKETPLACE_INDEXES.seller_ledger.find((entry) => entry.name === "uq_ledger_reference").unique, true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.users.$jsonSchema.required.includes("passwordHash"), true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.seller_profiles.$jsonSchema.required.includes("logo"), true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.inventory_reservations.$jsonSchema.required.includes("expiresAt"), true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.inventory_batches.$jsonSchema.required.includes("version"), true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.carts.$jsonSchema.required.includes("buyerId"), true);
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.carts.$jsonSchema.properties.items.items.properties.itemId);
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.carts.$jsonSchema.properties.version);
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.product_image_assets.$jsonSchema.required.includes("sourceFingerprint"));
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.users.$jsonSchema.properties.nutritionProfile.properties.allergies);
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.users.$jsonSchema.properties.nutritionProfile.properties.updatedAt);
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.products.$jsonSchema.properties.ingredientLabel.properties.entries);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.products.$jsonSchema.properties.ingredientStatus.enum, ["verified", "unverified", "incomplete"]);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.products.$jsonSchema.properties.allergenStatus.enum, ["verified", "unverified", "incomplete"]);
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.products.$jsonSchema.properties.ingredientEvidenceIds);
    assert.equal(MARKETPLACE_INDEXES.product_image_assets.find((entry) => entry.name === "uq_product_image_source_fingerprint").unique, true);
    assert.equal(MARKETPLACE_INDEXES.carts.find((entry) => entry.name === "uq_cart_buyer").unique, true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.seller_monthly_statements.$jsonSchema.required.includes("currency"), true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.seller_payouts.$jsonSchema.required.includes("sourceCurrency"), true);
    assert.equal(MARKETPLACE_INDEXES.sessions.find((entry) => entry.name === "ttl_sessions_expiry").expireAfterSeconds, 0);
    assert.equal(MARKETPLACE_INDEXES.sessions.some((entry) => entry.name === "uq_sessions_one_active_per_user"), false);
    assert.ok(MARKETPLACE_INDEXES.sessions.find((entry) => entry.name === "ix_sessions_user_active_expiry"));
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.sessions.$jsonSchema.properties.usedRefreshTokenHashes);
    assert.ok(MARKETPLACE_COLLECTION_SCHEMAS.seller_profiles.$jsonSchema.required.includes("contact"));
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.ai_conversations.$jsonSchema.required.includes("customerId"), true);
    assert.deepEqual(MARKETPLACE_COLLECTION_SCHEMAS.ai_messages.$jsonSchema.required.includes("conversationId"), true);
    assert.equal(MARKETPLACE_INDEXES.app_settings.find((entry) => entry.name === "uq_app_settings_key").unique, true);
    assert.ok(MARKETPLACE_INDEXES.ai_messages.find((entry) => entry.name === "ix_ai_messages_conversation_created"));
    assert.equal(MARKETPLACE_INDEXES.stocker_assignments.some((entry) => entry.name === "ix_stocker_seller_status"), true);
    assert.equal(MARKETPLACE_INDEXES.seller_ledger.some((entry) => "expireAfterSeconds" in entry), false);
    assert.equal(MARKETPLACE_INDEXES.audit_logs.some((entry) => "expireAfterSeconds" in entry), false);
});

test("catalog seeds upsert only categories and products and honor configured counts", async () => {
    const db = createMemoryDb();
    const categories = [
        { seedKey: "category:a", slug: "a", name: "A", status: "active" },
        { seedKey: "category:b", slug: "b", name: "B", status: "active" },
        { seedKey: "category:c", slug: "c", name: "C", status: "active" }
    ];

    const first = await seedMarketplaceCatalog(db, { categories, categoryCount: 2, products: [], productCount: 0 });
    const second = await seedMarketplaceCatalog(db, { categories, categoryCount: 2, products: [], productCount: 0 });

    assert.deepEqual(first, { seededCategories: 2, seededProducts: 0 });
    assert.deepEqual(second, first);
    assert.equal(db.collections.get("categories").documents.size, 2);
    assert.equal(db.collections.get("products").documents.size, 0);
    assert.equal(db.collections.has("users"), false);
    assert.equal(db.collections.has("orders"), false);
});

test("rejects product seed rows without existing seller and category references", async () => {
    const db = createMemoryDb();
    await assert.rejects(
        seedMarketplaceCatalog(db, {
            categories: [],
            categoryCount: 0,
            products: [{ seedKey: "product:x" }],
            productCount: 1
        }),
        /existing seller and category/
    );
});

test("product seeds require existing seller and category and remain idempotent", async () => {
    const db = createMemoryDb();
    const sellerId = { id: "seller-1" };
    const categoryId = { id: "category-1" };
    db.collections.set("seller_profiles", { indexes: new Map(), documents: new Map([["seller", { _id: sellerId }]]) });
    db.collections.set("categories", { indexes: new Map(), documents: new Map([["category", { _id: categoryId }]]) });
    const products = [{ seedKey: "product:seed", sellerId, categoryId, status: "draft", approvalStatus: "pending" }];

    const first = await seedMarketplaceCatalog(db, { categories: [], categoryCount: 0, products, productCount: 1 });
    const second = await seedMarketplaceCatalog(db, { categories: [], categoryCount: 0, products, productCount: 1 });

    assert.deepEqual(first, { seededCategories: 0, seededProducts: 1 });
    assert.deepEqual(second, first);
    assert.equal(db.collections.get("products").documents.size, 1);
});
