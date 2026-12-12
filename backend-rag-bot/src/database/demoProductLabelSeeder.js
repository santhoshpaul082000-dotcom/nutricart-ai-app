import { ObjectId } from "mongodb";
import { MARKETPLACE_COLLECTION_SCHEMAS } from "./schemas.js";

export const DEMO_PRODUCT_LABEL_SEED_KEY = "demo-synthetic-product-labels-v1";

const DEMO_CATEGORY_SLUG = "proteins-amino-acids";

function demoSource(retrievedAt) {
    return {
        provider: "demo_synthetic",
        sourceId: DEMO_PRODUCT_LABEL_SEED_KEY,
        license: "Synthetic demonstration data; not a real product label.",
        retrievedAt,
        synthetic: true
    };
}

export async function seedDemoProductLabels(db, { apply = false, now = () => new Date() } = {}) {
    const products = db.collection("products");
    const existing = await products.findOne({ seedKey: DEMO_PRODUCT_LABEL_SEED_KEY });
    if (existing) {
        const variant = await db.collection("product_variants").findOne({
            productId: existing._id,
            sku: "DEMO-SYNTHETIC-PEA-500G"
        });
        return {
            dryRun: !apply,
            alreadySeeded: true,
            complete: Boolean(variant),
            productId: String(existing._id),
            title: existing.title,
            databaseWrites: 0
        };
    }

    const [seller, category] = await Promise.all([
        db.collection("seller_profiles").findOne(
            { verificationStatus: "approved" },
            { projection: { _id: 1, listingCurrency: 1 } }
        ),
        db.collection("categories").findOne(
            { slug: DEMO_CATEGORY_SLUG, status: "active" },
            { projection: { _id: 1 } }
        )
    ]);
    if (!seller || !/^[A-Z]{3}$/.test(seller.listingCurrency || "") || !category) {
        throw Object.assign(new Error("Approved seller and active demo category are required."), {
            code: "DEMO_SEED_PREREQUISITES_MISSING"
        });
    }

    const timestamp = now();
    const productId = new ObjectId();
    const source = demoSource(timestamp);
    const product = {
        _id: productId,
        seedKey: DEMO_PRODUCT_LABEL_SEED_KEY,
        sellerId: seller._id,
        categoryId: category._id,
        slug: `demo-synthetic-pea-protein-${String(productId).slice(-8)}`,
        title: "[DEMO ONLY] Synthetic Pea Protein Mix",
        description: "Synthetic demo record for AI allergy-filter testing. Not a real product; do not purchase or rely on its sample label.",
        brand: "DEMO ONLY",
        productType: "standard",
        status: "published",
        approvalStatus: "approved",
        demoData: true,
        locale: "en",
        netQuantity: { amount: 500, unit: "g" },
        servingSize: { amount: 30, unit: "g" },
        ingredientLabel: {
            originalText: "DEMO ONLY - pea protein, cocoa, soy lecithin.",
            entries: [
                { name: "pea protein", normalizedName: "pea protein", sourceTerm: "DEMO ONLY: pea protein" },
                { name: "cocoa", normalizedName: "cocoa", sourceTerm: "DEMO ONLY: cocoa" },
                { name: "soy lecithin", normalizedName: "soy lecithin", sourceTerm: "DEMO ONLY: soy lecithin" }
            ],
            source,
            evidenceReference: DEMO_PRODUCT_LABEL_SEED_KEY
        },
        ingredientStatus: "unverified",
        allergenStatus: "unverified",
        allergens: [
            { name: "Soy", status: "contains", sourceTerm: "DEMO ONLY: contains soy" },
            {
                name: "Peanuts",
                status: "may_contain",
                sourceTerm: "DEMO ONLY: may contain peanuts",
                crossContaminationInfo: "DEMO ONLY: synthetic cross-contact warning."
            }
        ],
        allergenLabel: {
            containsStatements: ["DEMO ONLY: contains soy"],
            mayContainStatements: ["DEMO ONLY: may contain peanuts"],
            crossContactWarnings: ["DEMO ONLY: synthetic cross-contact warning; not based on a real label."],
            source,
            evidenceReference: DEMO_PRODUCT_LABEL_SEED_KEY
        },
        verificationReviewStatus: "not_submitted",
        createdAt: timestamp,
        updatedAt: timestamp
    };
    const variant = {
        productId,
        sellerId: seller._id,
        sku: "DEMO-SYNTHETIC-PEA-500G",
        name: "Synthetic 500 g demo pack",
        listingCurrency: seller.listingCurrency,
        priceMinor: 1000,
        sellerDiscountMinor: 0,
        status: "active",
        attributes: { demoData: true },
        createdAt: timestamp,
        updatedAt: timestamp
    };

    const report = {
        dryRun: !apply,
        alreadySeeded: false,
        complete: true,
        productId: String(productId),
        title: product.title,
        ingredientStatus: product.ingredientStatus,
        allergenStatus: product.allergenStatus,
        databaseWrites: 0,
        rollback: {
            productSeedKey: DEMO_PRODUCT_LABEL_SEED_KEY,
            productId: String(productId),
            variantSku: variant.sku
        }
    };
    if (!apply) return report;

    await db.command({
        collMod: "products",
        validator: MARKETPLACE_COLLECTION_SCHEMAS.products,
        validationLevel: "strict",
        validationAction: "error"
    });

    const inserted = await products.insertOne(product);
    try {
        await db.collection("product_variants").insertOne(variant);
    } catch (error) {
        await products.deleteOne({ _id: inserted.insertedId, seedKey: DEMO_PRODUCT_LABEL_SEED_KEY });
        throw error;
    }

    return { ...report, databaseWrites: 2 };
}

export async function rollbackDemoProductLabels(db, productIdValue) {
    if (!ObjectId.isValid(productIdValue)) {
        throw Object.assign(new Error("A valid demo product ID is required for rollback."), {
            code: "INVALID_DEMO_PRODUCT_ID"
        });
    }
    const productId = new ObjectId(productIdValue);
    const products = db.collection("products");
    const product = await products.findOne({ _id: productId, seedKey: DEMO_PRODUCT_LABEL_SEED_KEY });
    if (!product) return { rolledBack: false, productId: String(productId), deletedVariants: 0 };

    const variants = await db.collection("product_variants").deleteMany({
        productId,
        sellerId: product.sellerId,
        sku: "DEMO-SYNTHETIC-PEA-500G"
    });
    const removed = await products.deleteOne({ _id: productId, seedKey: DEMO_PRODUCT_LABEL_SEED_KEY });
    if (removed.deletedCount !== 1) {
        throw Object.assign(new Error("Demo product changed during rollback."), {
            code: "DEMO_ROLLBACK_CONFLICT"
        });
    }
    return {
        rolledBack: true,
        productId: String(productId),
        deletedVariants: variants.deletedCount
    };
}
