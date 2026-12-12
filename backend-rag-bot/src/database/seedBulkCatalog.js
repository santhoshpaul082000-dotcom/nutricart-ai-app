import dotenv from "dotenv";
import { randomBytes } from "node:crypto";
import { ObjectId } from "mongodb";
import argon2 from "argon2";
import { closeDB, connectMarketplaceDB } from "../config/db.js";
import { ensureSeedSellerUser } from "./seedSellerUser.js";

dotenv.config();

const CATEGORIES = [
    { name: "Proteins & Amino Acids", slug: "proteins-amino-acids", seedKey: "cat_proteins" },
    { name: "Vitamins & Minerals", slug: "vitamins-minerals", seedKey: "cat_vitamins" },
    { name: "Organic Superfoods", slug: "organic-superfoods", seedKey: "cat_superfoods" },
    { name: "Healthy Snacks & Bars", slug: "healthy-snacks-bars", seedKey: "cat_snacks" },
    { name: "Hydration & Electrolytes", slug: "hydration-electrolytes", seedKey: "cat_hydration" },
    { name: "Gut Health & Probiotics", slug: "gut-health-probiotics", seedKey: "cat_gut_health" },
    { name: "Plant-Based Nutrition", slug: "plant-based-nutrition", seedKey: "cat_plant_based" },
    { name: "Omega & Healthy Fats", slug: "omega-healthy-fats", seedKey: "cat_omega" },
    { name: "Herbal Teas & Infusions", slug: "herbal-teas-infusions", seedKey: "cat_teas" },
    { name: "Sports & Recovery", slug: "sports-recovery", seedKey: "cat_recovery" }
];

const ADJECTIVES = ["Organic", "Raw", "Pure", "Cold-Pressed", "Grass-Fed", "Sprouted", "Plant-Powered", "Bioavailable", "Micronized", "Artisanal"];
const INGREDIENTS = ["Whey Isolate", "Pea Protein", "Chia Seeds", "Spirulina", "Ashwagandha", "Matcha", "MCT Oil", "Collagen Peptides", "Electrolyte Mix", "Turmeric Curcumin", "Omega-3", "Probiotic Blend", "Almond Butter", "Quinoa Crunch", "Green Tea", "Creatine Monohydrate", "Magnesium Glycinate", "Vitamin D3+K2", "Hemp Hearts", "Cacao Nibs"];
const BRANDS = ["NutriPure", "VitaRoot", "GreenHarvest", "ApexFuel", "BotaniCare"];
const SIZES = ["250g", "500g", "1kg", "60 Capsules", "30 Sachets"];

async function run() {
    const targetCount = Number(process.env.BULK_SEED_COUNT || 10000);
    const db = await connectMarketplaceDB();
    const now = new Date();
    const seedSellerPasswordHash = await argon2.hash(randomBytes(32).toString("hex"));

    const catIds = [];
    for (const cat of CATEGORIES) {
        const res = await db.collection("categories").findOneAndUpdate(
            { seedKey: cat.seedKey },
            { $setOnInsert: { ...cat, status: "active", createdAt: now, updatedAt: now } },
            { upsert: true, returnDocument: "after" }
        );
        catIds.push(res._id);
    }

    const sellerIds = [];
    for (let i = 0; i < BRANDS.length; i += 1) {
        const seedKey = `seed_seller_${i + 1}`;
        const res = await db.collection("seller_profiles").findOneAndUpdate(
            { seedKey },
            {
                $setOnInsert: {
                    seedKey,
                    userId: new ObjectId(),
                    companyName: BRANDS[i],
                    logo: { storageKey: `logos/brand-${i + 1}.png`, contentType: "image/png", sizeBytes: 1024 },
                    businessProfile: { legalName: `${BRANDS[i]} Pvt Ltd`, address: { countryCode: "IN" } },
                    contact: { name: `${BRANDS[i]} Support`, email: `support@${BRANDS[i].toLowerCase()}.example.com`, phone: "+919000000000" },
                    countryCode: "IN",
                    listingCurrency: "INR",
                    businessTimeZone: "Asia/Kolkata",
                    verificationStatus: "approved",
                    createdAt: now,
                    updatedAt: now
                }
            },
            { upsert: true, returnDocument: "after" }
        );
        await ensureSeedSellerUser(db, res, seedSellerPasswordHash, now);
        sellerIds.push(res._id);
    }

    const existingCount = await db.collection("products").countDocuments({});
    const toInsert = Math.max(0, targetCount - existingCount);
    console.log(`Existing products: ${existingCount}. Inserting: ${toInsert}...`);

    const batchSize = 1000;
    const expiresAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000);

    for (let offset = 0; offset < toInsert; offset += batchSize) {
        const currentBatch = Math.min(batchSize, toInsert - offset);
        const products = [];
        const variants = [];
        const batches = [];

        for (let j = 0; j < currentBatch; j += 1) {
            const idx = existingCount + offset + j + 1;
            const adj = ADJECTIVES[idx % ADJECTIVES.length];
            const ing = INGREDIENTS[(idx * 3) % INGREDIENTS.length];
            const brandIdx = idx % BRANDS.length;
            const catIdx = idx % catIds.length;
            const size = SIZES[idx % SIZES.length];
            const title = `${BRANDS[brandIdx]} ${adj} ${ing} (${size}) #${idx}`;
            const slug = `nutricart-${adj.toLowerCase()}-${ing.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${idx}`;
            const productId = new ObjectId();
            const variantId = new ObjectId();
            const sellerId = sellerIds[brandIdx];
            const priceMinor = 19900 + ((idx * 37) % 280000);

            products.push({
                _id: productId,
                sellerId,
                categoryId: catIds[catIdx],
                title,
                slug,
                brand: BRANDS[brandIdx],
                productType: "standard",
                description: `Lab-tested ${adj.toLowerCase()} ${ing.toLowerCase()} formulated for daily nutrition and clean energy.`,
                status: "published",
                approvalStatus: "approved",
                images: [
                    {
                        url: `https://picsum.photos/seed/nutricart-${idx}/400/400`,
                        storageKey: `products/nutricart-${idx}.jpg`,
                        contentType: "image/jpeg",
                        altText: title,
                        sortOrder: 0
                    }
                ],
                createdAt: now,
                updatedAt: now
            });

            variants.push({
                _id: variantId,
                productId,
                sellerId,
                sku: `NC-${brandIdx + 1}-${idx}`,
                title: size,
                priceMinor,
                listingCurrency: "INR",
                status: "active",
                createdAt: now,
                updatedAt: now
            });

            batches.push({
                _id: new ObjectId(),
                sellerId,
                productId,
                variantId,
                lotCode: `LOT-${idx}`,
                availableQuantity: 25 + (idx % 100),
                reservedQuantity: 0,
                status: "active",
                version: 1,
                expiresAt,
                createdAt: now,
                updatedAt: now
            });
        }

        await db.collection("products").insertMany(products, { ordered: false });
        await db.collection("product_variants").insertMany(variants, { ordered: false });
        await db.collection("inventory_batches").insertMany(batches, { ordered: false });
        console.log(`Inserted ${offset + currentBatch} / ${toInsert} products...`);
    }

    const finalCount = await db.collection("products").countDocuments({});
    console.log(`Done. Total products in DB: ${finalCount}`);
}

try {
    await run();
} catch (error) {
    console.error("Bulk seed failed:", error.message, JSON.stringify(error.errInfo || error.writeErrors?.[0]?.err?.errInfo || {}));
    process.exitCode = 1;
} finally {
    await closeDB();
}
