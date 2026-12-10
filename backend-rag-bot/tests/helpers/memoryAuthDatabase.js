import { ObjectId } from "mongodb";

function valuesAt(value, parts) {
    if (parts.length === 0) return [value];
    if (Array.isArray(value)) return value.flatMap((entry) => valuesAt(entry, parts));
    if (value === null || value === undefined || typeof value !== "object") return [];
    return valuesAt(value[parts[0]], parts.slice(1));
}

function same(left, right) {
    if (left instanceof ObjectId && right instanceof ObjectId) return left.equals(right);
    if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime();
    return left === right;
}

function matches(document, filter) {
    return Object.entries(filter).every(([path, expected]) => {
        if (path === "$and") return expected.every((branch) => matches(document, branch));
        if (path === "$or") return expected.some((branch) => matches(document, branch));
        const values = valuesAt(document, path.split("."));
        if (expected instanceof RegExp) return values.some((value) => typeof value === "string" && expected.test(value));
        if (expected && typeof expected === "object" && !(expected instanceof Date) && !(expected instanceof ObjectId)) {
            return Object.entries(expected).every(([operator, operand]) => {
                if (operator === "$exists") return values.some((value) => value !== undefined) === operand;
                if (operator === "$gt") return values.some((value) => value > operand);
                if (operator === "$gte") return values.some((value) => value >= operand);
                if (operator === "$lte") return values.some((value) => value <= operand);
                if (operator === "$lt") return values.some((value) => value < operand);
                if (operator === "$in") return values.some((value) => operand.some((candidate) => same(value, candidate)));
                if (operator === "$ne") return values.every((value) => !same(value, operand));
                return false;
            });
        }
        return values.some((value) => same(value, expected) || (Array.isArray(value) && value.some((entry) => same(entry, expected))));
    });
}

function applyUpdate(document, update) {
    for (const [key, value] of Object.entries(update.$set || {})) document[key] = value;
    for (const [key, value] of Object.entries(update.$inc || {})) document[key] = (document[key] || 0) + value;
    for (const [key, value] of Object.entries(update.$push || {})) {
        if (!document[key]) document[key] = [];
        document[key].push(value);
    }
    for (const [key, value] of Object.entries(update.$addToSet || {})) {
        if (!document[key]) document[key] = [];
        if (!document[key].some((entry) => same(entry, value))) document[key].push(value);
    }
    for (const key of Object.keys(update.$unset || {})) delete document[key];
}

export function createMemoryAuthDatabase() {
    const stores = new Map();
    const collections = new Map();

    function getStore(name) {
        if (!stores.has(name)) stores.set(name, []);
        return stores.get(name);
    }

    return {
        stores,
        collection(name) {
            if (collections.has(name)) return collections.get(name);
            const store = getStore(name);
            const collection = {
                async insertOne(document) {
                    if (name === "users" && store.some((entry) => entry.emailNormalized === document.emailNormalized)) {
                        throw Object.assign(new Error("duplicate email"), { code: 11000 });
                    }
                    if (name === "carts" && store.some((entry) => entry.buyerId.equals(document.buyerId))) {
                        throw Object.assign(new Error("duplicate buyer cart"), { code: 11000 });
                    }
                    if (name === "orders" && (store.some((entry) => entry.buyerId.equals(document.buyerId) && entry.idempotencyKey === document.idempotencyKey)
                        || store.some((entry) => entry.orderNumber === document.orderNumber))) {
                        throw Object.assign(new Error("duplicate checkout order"), { code: 11000 });
                    }
                    if (name === "inventory_reservations" && store.some((entry) => entry.idempotencyKey === document.idempotencyKey)) {
                        throw Object.assign(new Error("duplicate reservation key"), { code: 11000 });
                    }
                    if (name === "seller_profiles" && store.some((entry) => entry.userId.equals(document.userId))) {
                        throw Object.assign(new Error("duplicate seller profile"), { code: 11000 });
                    }
                    if (name === "stocker_assignments" && store.some((entry) => entry.sellerId.equals(document.sellerId) && entry.stockerUserId.equals(document.stockerUserId))) {
                        throw Object.assign(new Error("duplicate stocker assignment"), { code: 11000 });
                    }
                    if (name === "inventory_batches" && store.some((entry) => entry.sellerId.equals(document.sellerId)
                        && entry.variantId.equals(document.variantId) && entry.lotCode === document.lotCode)) {
                        throw Object.assign(new Error("duplicate inventory lot"), { code: 11000 });
                    }
                    if (name === "products" && store.some((entry) => entry.sellerId.equals(document.sellerId) && entry.slug === document.slug)) {
                        throw Object.assign(new Error("duplicate product slug"), { code: 11000 });
                    }
                    if (name === "product_variants" && store.some((entry) => entry.sellerId.equals(document.sellerId) && entry.sku === document.sku)) {
                        throw Object.assign(new Error("duplicate seller SKU"), { code: 11000 });
                    }
                    if (name === "product_nutrition" && !document.variantId && store.some((entry) => entry.productId.equals(document.productId) && !entry.variantId)) {
                        throw Object.assign(new Error("duplicate product nutrition"), { code: 11000 });
                    }
                    if (name === "product_label_evidence" && store.some((entry) => entry.storageKey === document.storageKey)) {
                        throw Object.assign(new Error("duplicate evidence key"), { code: 11000 });
                    }
                    document._id ||= new ObjectId();
                    store.push(document);
                    return { insertedId: document._id };
                },
                async findOne(filter) {
                    return store.find((document) => matches(document, filter)) || null;
                },
                find(filter = {}) {
                    let selected = store.filter((document) => matches(document, filter));
                    const cursor = {
                        sort(sortSpec) {
                            const [[field, direction]] = Object.entries(sortSpec);
                            selected = [...selected].sort((left, right) => (left[field] > right[field] ? 1 : left[field] < right[field] ? -1 : 0) * direction);
                            return cursor;
                        },
                        skip(count) { selected = selected.slice(count); return cursor; },
                        limit(count) { selected = selected.slice(0, count); return cursor; },
                        async toArray() { return selected; }
                    };
                    return cursor;
                },
                async countDocuments(filter = {}) {
                    return store.filter((document) => matches(document, filter)).length;
                },
                async updateOne(filter, update) {
                    const document = store.find((entry) => matches(entry, filter));
                    if (!document) return { matchedCount: 0, modifiedCount: 0 };
                    applyUpdate(document, update);
                    return { matchedCount: 1, modifiedCount: 1 };
                },
                async updateMany(filter, update) {
                    const selected = store.filter((document) => matches(document, filter));
                    for (const document of selected) applyUpdate(document, update);
                    return { matchedCount: selected.length, modifiedCount: selected.length };
                },
                async deleteOne(filter) {
                    const index = store.findIndex((document) => matches(document, filter));
                    if (index < 0) return { deletedCount: 0 };
                    store.splice(index, 1);
                    return { deletedCount: 1 };
                },
                async deleteMany(filter) {
                    const before = store.length;
                    const remaining = store.filter((document) => !matches(document, filter));
                    store.splice(0, store.length, ...remaining);
                    return { deletedCount: before - store.length };
                }
            };
            collections.set(name, collection);
            return collection;
        }
    };
}
