import { MARKETPLACE_COLLECTION_SCHEMAS } from "./schemas.js";

export const DEMO_CATALOG_LABEL_SOURCE_ID = "demo-synthetic-catalog-labels-v1";

const SCENARIOS = [
    { name: "peanut", ingredients: ["DEMO sample protein base", "DEMO sample peanut powder"], contains: ["Peanuts"] },
    { name: "tree_nut", ingredients: ["DEMO sample oat blend", "DEMO sample almond flour"], contains: ["Tree nuts"] },
    { name: "milk", ingredients: ["DEMO sample protein base", "DEMO sample milk powder"], contains: ["Milk"] },
    { name: "soy", ingredients: ["DEMO sample rice protein", "DEMO sample soy lecithin"], contains: ["Soy"] },
    { name: "gluten", ingredients: ["DEMO sample oat blend", "DEMO sample wheat flour"], mayContain: ["Gluten"] },
    { name: "egg", ingredients: ["DEMO sample protein base", "DEMO sample egg powder"], contains: ["Eggs"] },
    { name: "sesame", ingredients: ["DEMO sample seed blend", "DEMO sample sesame"], contains: ["Sesame"] },
    { name: "no_declaration", ingredients: ["DEMO sample protein base", "DEMO sample cocoa"], contains: [], mayContain: [] }
];

function sourceScenario(productId) {
    const key = String(productId);
    const hash = [...key].reduce((total, character) => total + character.charCodeAt(0), 0);
    return SCENARIOS[hash % SCENARIOS.length];
}

function hasIngredientInformation(product) {
    return product.ingredientStatus === "verified"
        || Boolean(product.ingredientLabel)
        || (Array.isArray(product.ingredients) && product.ingredients.length > 0);
}

function hasAllergenInformation(product) {
    return product.allergenStatus === "verified"
        || Boolean(product.allergenLabel)
        || (Array.isArray(product.allergens) && product.allergens.length > 0);
}

function isAlreadySeeded(product) {
    return product.demoData === true
        && product.ingredientLabel?.source?.sourceId?.startsWith(`${DEMO_CATALOG_LABEL_SOURCE_ID}:`)
        && product.allergenLabel?.source?.sourceId?.startsWith(`${DEMO_CATALOG_LABEL_SOURCE_ID}:`);
}

function buildSyntheticLabels(product, timestamp) {
    const scenario = sourceScenario(product._id);
    const source = {
        provider: "demo_synthetic",
        sourceId: `${DEMO_CATALOG_LABEL_SOURCE_ID}:${scenario.name}`,
        license: "Fictional demo data; not based on product packaging.",
        retrievedAt: timestamp,
        synthetic: true
    };
    const entries = scenario.ingredients.map((sourceTerm) => {
        const name = sourceTerm.replace(/^DEMO sample /i, "").toLowerCase();
        return { name, normalizedName: name, sourceTerm };
    });
    const allergens = [
        ...(scenario.contains || []).map((name) => ({
            name,
            status: "contains",
            sourceTerm: `DEMO ONLY: synthetic contains scenario for ${name}.`
        })),
        ...(scenario.mayContain || []).map((name) => ({
            name,
            status: "may_contain",
            sourceTerm: `DEMO ONLY: synthetic may-contain scenario for ${name}.`,
            crossContaminationInfo: "DEMO ONLY: fictional cross-contact example."
        }))
    ];
    const containsStatements = allergens.filter((entry) => entry.status === "contains").map((entry) => entry.sourceTerm);
    const mayContainStatements = allergens.filter((entry) => entry.status === "may_contain").map((entry) => entry.sourceTerm);
    const noDeclarationWarning = allergens.length
        ? []
        : ["DEMO ONLY: no synthetic allergen statement in this scenario; this does not mean allergen-free."];

    return {
        scenario: scenario.name,
        ingredientLabel: {
            originalText: `DEMO ONLY - fictional ${scenario.name} scenario; not based on this product's packaging: ${entries.map((entry) => entry.sourceTerm).join(", ")}.`,
            entries,
            source,
            evidenceReference: DEMO_CATALOG_LABEL_SOURCE_ID
        },
        ingredientStatus: "unverified",
        allergenLabel: {
            containsStatements,
            mayContainStatements,
            crossContactWarnings: [...mayContainStatements, ...noDeclarationWarning],
            source,
            evidenceReference: DEMO_CATALOG_LABEL_SOURCE_ID
        },
        allergens,
        allergenStatus: "unverified"
    };
}

export async function seedDemoCatalogLabels(db, {
    dryRun = true,
    limit = 1000,
    batchSize = 100,
    now = () => new Date(),
    writeBackup
} = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) {
        throw new RangeError("limit must be an integer from 1 to 10000.");
    }
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 500) {
        throw new RangeError("batchSize must be an integer from 1 to 500.");
    }

    const collection = db.collection("products");
    const totalProducts = await collection.countDocuments({});
    const products = await collection.find({}).sort({ _id: 1 }).limit(limit).toArray();
    const report = {
        generatedAt: now().toISOString(),
        dryRun,
        totalExistingProducts: totalProducts,
        scanned: products.length,
        notSelected: Math.max(0, totalProducts - products.length),
        wouldUpdate: 0,
        alreadySeeded: 0,
        preservedExistingData: 0,
        imported: 0,
        scenarioDistribution: {},
        preview: []
    };
    const changes = [];
    const timestamp = now();

    for (const product of products) {
        if (isAlreadySeeded(product)) {
            report.alreadySeeded += 1;
            continue;
        }
        if (hasIngredientInformation(product) || hasAllergenInformation(product)) {
            report.preservedExistingData += 1;
            continue;
        }
        const labels = buildSyntheticLabels(product, timestamp);
        changes.push({ product, labels });
        report.wouldUpdate += 1;
        report.scenarioDistribution[labels.scenario] = (report.scenarioDistribution[labels.scenario] || 0) + 1;
        if (report.preview.length < 20) {
            report.preview.push({
                productId: String(product._id),
                title: product.title,
                scenario: labels.scenario,
                ingredientCount: labels.ingredientLabel.entries.length,
                allergens: labels.allergens.map(({ name, status }) => ({ name, status }))
            });
        }
    }

    if (dryRun || !changes.length) return report;
    if (typeof writeBackup !== "function") {
        throw new Error("A durable pre-import backup writer is required before applying synthetic catalog labels.");
    }
    await writeBackup({
        formatVersion: 1,
        sourceId: DEMO_CATALOG_LABEL_SOURCE_ID,
        createdAt: timestamp,
        products: changes.map(({ product }) => product)
    });
    await db.command({
        collMod: "products",
        validator: MARKETPLACE_COLLECTION_SCHEMAS.products,
        validationLevel: "strict",
        validationAction: "error"
    });

    for (let offset = 0; offset < changes.length; offset += batchSize) {
        const batch = changes.slice(offset, offset + batchSize);
        const result = await collection.bulkWrite(batch.map(({ product, labels }) => ({
            updateOne: {
                filter: {
                    _id: product._id,
                    updatedAt: product.updatedAt === undefined ? { $exists: false } : product.updatedAt,
                    demoData: { $ne: true }
                },
                update: {
                    $set: {
                        ...labels,
                        demoData: true,
                        updatedAt: timestamp
                    }
                }
            }
        })), { ordered: true });
        report.imported += result.modifiedCount;
        if (result.matchedCount !== batch.length) {
            throw Object.assign(new Error("Catalog products changed during the demo import; restore from the backup before retrying."), {
                code: "DEMO_LABEL_SEED_CONFLICT"
            });
        }
    }
    return report;
}
