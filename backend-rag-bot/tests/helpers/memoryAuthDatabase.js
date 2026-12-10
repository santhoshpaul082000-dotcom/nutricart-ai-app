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
        const values = valuesAt(document, path.split("."));
        if (expected && typeof expected === "object" && !(expected instanceof Date) && !(expected instanceof ObjectId)) {
            return Object.entries(expected).every(([operator, operand]) => {
                if (operator === "$exists") return values.some((value) => value !== undefined) === operand;
                if (operator === "$gt") return values.some((value) => value > operand);
                if (operator === "$in") return values.some((value) => operand.some((candidate) => same(value, candidate)));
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
                    if (name === "sessions" && document.active && store.some((entry) => entry.userId.equals(document.userId) && entry.active)) {
                        throw Object.assign(new Error("duplicate active session"), { code: 11000 });
                    }
                    document._id ||= new ObjectId();
                    store.push(document);
                    return { insertedId: document._id };
                },
                async findOne(filter) {
                    return store.find((document) => matches(document, filter)) || null;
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
                }
            };
            collections.set(name, collection);
            return collection;
        }
    };
}
