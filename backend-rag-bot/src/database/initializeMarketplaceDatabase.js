import { MARKETPLACE_INDEXES } from "./indexes.js";
import { MARKETPLACE_COLLECTION_SCHEMAS, MARKETPLACE_COLLECTION_NAMES } from "./schemas.js";

async function collectionExists(db, name) {
    return (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
}

export async function initializeMarketplaceDatabase(db) {
    for (const name of MARKETPLACE_COLLECTION_NAMES) {
        const validator = MARKETPLACE_COLLECTION_SCHEMAS[name];

        if (!(await collectionExists(db, name))) {
            try {
                await db.createCollection(name, {
                    validator,
                    validationLevel: "strict",
                    validationAction: "error"
                });
            } catch (error) {
                if (error.code !== 48) throw error;
            }
        }

        await db.command({
            collMod: name,
            validator,
            validationLevel: "strict",
            validationAction: "error"
        });
        await db.collection(name).createIndexes(MARKETPLACE_INDEXES[name] || []);
    }

    return { collections: MARKETPLACE_COLLECTION_NAMES.length };
}
