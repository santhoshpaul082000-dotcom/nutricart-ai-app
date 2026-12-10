import { CATEGORY_SEEDS, PRODUCT_SEEDS } from "./seeds/catalogSeeds.js";

function readCount(value, fallback, name) {
    if (value === undefined || value === "") return fallback;
    const count = Number(value);
    if (!Number.isInteger(count) || count < 0) {
        throw new Error(`${name} must be a non-negative integer`);
    }
    return count;
}

export async function seedMarketplaceCatalog(db, {
    categories = CATEGORY_SEEDS,
    products = PRODUCT_SEEDS,
    categoryCount = readCount(process.env.MARKETPLACE_SEED_CATEGORY_COUNT, categories.length, "MARKETPLACE_SEED_CATEGORY_COUNT"),
    productCount = readCount(process.env.MARKETPLACE_SEED_PRODUCT_COUNT, products.length, "MARKETPLACE_SEED_PRODUCT_COUNT")
} = {}) {
    const categoryCollection = db.collection("categories");
    const productCollection = db.collection("products");
    const sellerCollection = db.collection("seller_profiles");
    let seededCategories = 0;
    let seededProducts = 0;

    for (const category of categories.slice(0, categoryCount)) {
        if (!category.seedKey) throw new Error("Every seeded category requires a stable seedKey");
        await categoryCollection.updateOne(
            { seedKey: category.seedKey },
            { $setOnInsert: { ...category, createdAt: new Date(), updatedAt: new Date() } },
            { upsert: true }
        );
        seededCategories += 1;
    }

    for (const product of products.slice(0, productCount)) {
        if (!product.seedKey) throw new Error("Every seeded product requires a stable seedKey");
        if (!product.sellerId || !product.categoryId) {
            throw new Error("Seeded products must reference an existing seller and category");
        }
        const seller = await sellerCollection.findOne({ _id: product.sellerId });
        const category = await categoryCollection.findOne({ _id: product.categoryId });
        if (!seller || !category) {
            throw new Error("Seeded products must reference an existing seller and category");
        }
        await productCollection.updateOne(
            { seedKey: product.seedKey },
            { $setOnInsert: { ...product, createdAt: new Date(), updatedAt: new Date() } },
            { upsert: true }
        );
        seededProducts += 1;
    }

    return { seededCategories, seededProducts };
}
