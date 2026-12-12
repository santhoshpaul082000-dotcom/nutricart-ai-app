import { ObjectId } from "mongodb";

const PRODUCT_STATUSES = new Set(["draft", "pending_approval", "published", "rejected", "archived"]);
const APPROVAL_STATUSES = new Set(["pending", "approved", "rejected"]);
const NUTRIENTS = {
    energy: ["kcal", "kJ"],
    protein: ["g"],
    carbohydrate: ["g"],
    total_fat: ["g"],
    saturated_fat: ["g"],
    trans_fat: ["g"],
    dietary_fiber: ["g"],
    total_sugars: ["g"],
    added_sugars: ["g"],
    sodium: ["mg"],
    cholesterol: ["mg"],
    potassium: ["mg"],
    calcium: ["mg"],
    iron: ["mg"],
    vitamin_a: ["mcg"],
    vitamin_c: ["mg"],
    vitamin_d: ["mcg"],
    vitamin_e: ["mg"]
};
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const EVIDENCE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

export class ProductError extends Error {
    constructor(status, message, code = "PRODUCT_ERROR") {
        super(message);
        this.name = "ProductError";
        this.status = status;
        this.code = code;
    }
}

function text(value, field, { min = 1, max = 500 } = {}) {
    if (typeof value !== "string" || value.trim().length < min || value.trim().length > max) {
        throw new ProductError(400, `${field} must be ${min}–${max} characters.`, "INVALID_INPUT");
    }
    return value.trim();
}

function positiveAmount(value, field, max = 1_000_000) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > max) {
        throw new ProductError(400, `${field} must be a positive finite number no greater than ${max}.`, "INVALID_INPUT");
    }
    return value;
}

function nonNegativeAmount(value, field, max = 10_000_000) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
        throw new ProductError(400, `${field} must be a non-negative finite number no greater than ${max}.`, "INVALID_INPUT");
    }
    return value;
}

function validObjectId(value, field) {
    if (!ObjectId.isValid(value)) throw new ProductError(400, `${field} must be a valid ID.`, "INVALID_INPUT");
    return new ObjectId(value);
}

function safeStorageKey(key, prefix) {
    return typeof key === "string" && key.startsWith(prefix) && key.length <= 500
        && !key.includes("..") && !key.includes("\\") && !/[\u0000-\u001f]/.test(key);
}

function validateImages(images, sellerId) {
    if (!Array.isArray(images) || images.length < 1 || images.length > 10) {
        throw new ProductError(400, "Provide between 1 and 10 product images.", "INVALID_IMAGES");
    }
    return images.map((image, index) => {
        const prefix = `product-images/${sellerId}/`;
        if (!image || !safeStorageKey(image.storageKey, prefix) || !IMAGE_TYPES.has(image.contentType)) {
            throw new ProductError(400, `Image ${index + 1} must use a valid seller-scoped image reference.`, "INVALID_IMAGES");
        }
        return {
            storageKey: image.storageKey,
            contentType: image.contentType,
            altText: text(image.altText, `images[${index}].altText`, { max: 200 }),
            sortOrder: Number.isInteger(image.sortOrder) && image.sortOrder >= 0 ? image.sortOrder : index
        };
    });
}

function validateNetQuantity(value) {
    if (!value || typeof value !== "object") throw new ProductError(400, "netQuantity is required.", "INVALID_INPUT");
    const amount = positiveAmount(value.amount, "netQuantity.amount");
    if (!["g", "kg", "ml", "l", "count"].includes(value.unit)) throw new ProductError(400, "netQuantity.unit is invalid.", "INVALID_INPUT");
    return { amount, unit: value.unit };
}

function validateServingSize(value) {
    if (!value || typeof value !== "object") throw new ProductError(400, "servingSize is required.", "INVALID_INPUT");
    const amount = positiveAmount(value.amount, "servingSize.amount", 100_000);
    if (!["g", "ml", "count"].includes(value.unit)) throw new ProductError(400, "servingSize.unit must be g, ml, or count.", "INVALID_INPUT");
    return { amount, unit: value.unit };
}

function validateShelfLife(value) {
    if (!value || typeof value !== "object" || !Number.isInteger(value.days) || value.days < 1 || value.days > 3650) {
        throw new ProductError(400, "shelfLife.days must be an integer from 1 to 3650.", "INVALID_INPUT");
    }
    const result = { days: value.days };
    if (value.afterOpeningDays !== undefined) {
        if (!Number.isInteger(value.afterOpeningDays) || value.afterOpeningDays < 1 || value.afterOpeningDays > value.days) {
            throw new ProductError(400, "shelfLife.afterOpeningDays must be between 1 and shelfLife.days.", "INVALID_INPUT");
        }
        result.afterOpeningDays = value.afterOpeningDays;
    }
    if (value.storageInstructions !== undefined) result.storageInstructions = text(value.storageInstructions, "shelfLife.storageInstructions", { max: 1000 });
    return result;
}

async function validateIngredients(database, ingredients) {
    if (!Array.isArray(ingredients) || ingredients.length < 1 || ingredients.length > 100) {
        throw new ProductError(400, "Provide between 1 and 100 ingredients.", "INVALID_INGREDIENTS");
    }
    const ids = ingredients.map((entry) => validObjectId(entry?.ingredientId, "ingredientId"));
    if (new Set(ids.map(String)).size !== ids.length) throw new ProductError(400, "Ingredients cannot be repeated.", "INVALID_INGREDIENTS");
    const found = await database.collection("ingredients").find({ _id: { $in: ids }, verificationStatus: { $ne: "rejected" } }).toArray();
    if (found.length !== ids.length) throw new ProductError(400, "Every ingredient must reference an available ingredient record.", "INVALID_INGREDIENTS");
    const byId = new Map(found.map((ingredient) => [String(ingredient._id), ingredient]));
    return ids.map((ingredientId, position) => ({
        ingredientId,
        position,
        labelName: byId.get(String(ingredientId)).displayName || byId.get(String(ingredientId)).normalizedName
    }));
}

async function validateProductFields(database, sellerId, input, { currentAllergens = [] } = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new ProductError(400, "Product details are required.", "INVALID_INPUT");
    const categoryId = validObjectId(input.categoryId, "categoryId");
    const category = await database.collection("categories").findOne({ _id: categoryId, status: "active" });
    if (!category) throw new ProductError(400, "An active product category is required.", "INVALID_CATEGORY");
    const name = text(input.name, "name", { max: 240 });
    const description = text(input.description, "description", { min: 0, max: 5000 });
    const brand = text(input.brand, "brand", { max: 200 });
    const netQuantity = validateNetQuantity(input.netQuantity);
    const servingSize = validateServingSize(input.servingSize);
    const servingsPerPack = positiveAmount(input.servingsPerPack, "servingsPerPack", 10_000);
    if (!Number.isFinite(servingsPerPack)) throw new ProductError(400, "servingsPerPack is invalid.", "INVALID_INPUT");
    if (input.measurementBasis === "per_100g" && !["g", "kg"].includes(netQuantity.unit)) {
        throw new ProductError(400, "per_100g nutrition requires a net quantity in g or kg.", "INVALID_MEASUREMENT_BASIS");
    }
    if (input.measurementBasis === "per_100ml" && !["ml", "l"].includes(netQuantity.unit)) {
        throw new ProductError(400, "per_100ml nutrition requires a net quantity in ml or l.", "INVALID_MEASUREMENT_BASIS");
    }
    if (!["per_100g", "per_100ml", "per_serving"].includes(input.measurementBasis)) {
        throw new ProductError(400, "measurementBasis must be per_100g, per_100ml, or per_serving.", "INVALID_MEASUREMENT_BASIS");
    }
function validateFlavour(flavour) {
    if (flavour === undefined || flavour === null) return undefined;
    if (typeof flavour === "string") {
        const trimmed = flavour.trim();
        if (!trimmed || trimmed.length > 100) throw new ProductError(400, "flavour must be 1-100 characters.", "INVALID_FLAVOUR");
        return trimmed;
    }
    if (Array.isArray(flavour)) {
        return flavour.map((f) => {
            if (typeof f !== "string" || !f.trim() || f.trim().length > 100) {
                throw new ProductError(400, "Each flavour must be 1-100 characters.", "INVALID_FLAVOUR");
            }
            return f.trim();
        });
    }
    throw new ProductError(400, "flavour must be a string or array of strings.", "INVALID_FLAVOUR");
}

function validateAllergens(allergens) {
    if (!Array.isArray(allergens)) {
        throw new ProductError(400, "Allergen declarations array is required.", "INVALID_ALLERGENS");
    }
    return allergens.map((entry) => {
        const name = typeof entry?.name === "string" ? entry.name.trim() : "";
        const status = entry?.status;
        if (!name || name.length > 100) throw new ProductError(400, "Allergen name is required.", "INVALID_ALLERGENS");
        if (!["contains", "may_contain"].includes(status)) {
            throw new ProductError(400, "Allergen status must be contains or may_contain.", "INVALID_ALLERGENS");
        }
        const crossContaminationInfo = typeof entry?.crossContaminationInfo === "string"
            ? entry.crossContaminationInfo.trim().slice(0, 500)
            : undefined;
        const sourceTerm = typeof entry?.sourceTerm === "string" && entry.sourceTerm.trim()
            ? entry.sourceTerm.trim().slice(0, 500)
            : name;
        const sourceUrl = typeof entry?.sourceUrl === "string" && entry.sourceUrl.trim()
            ? entry.sourceUrl.trim().slice(0, 2000)
            : undefined;
        return {
            name,
            status,
            sourceTerm,
            ...(sourceUrl ? { sourceUrl } : {}),
            ...(crossContaminationInfo ? { crossContaminationInfo } : {})
        };
    });
}

    if (input.isOrganic !== undefined && typeof input.isOrganic !== "boolean") {
        throw new ProductError(400, "isOrganic must be a boolean.", "INVALID_IS_ORGANIC");
    }
    const packagingType = input.packagingType !== undefined
        ? (typeof input.packagingType === "string" && input.packagingType.trim() ? input.packagingType.trim().slice(0, 100) : (() => { throw new ProductError(400, "packagingType must be a non-empty string.", "INVALID_PACKAGING_TYPE"); })())
        : undefined;
    const countryOfOrigin = input.countryOfOrigin !== undefined
        ? (typeof input.countryOfOrigin === "string" && input.countryOfOrigin.trim().length >= 2 ? input.countryOfOrigin.trim().slice(0, 100) : (() => { throw new ProductError(400, "countryOfOrigin must be at least 2 characters.", "INVALID_COUNTRY_OF_ORIGIN"); })())
        : undefined;
    const flavour = validateFlavour(input.flavour);
    const allergens = validateAllergens(input.allergens === undefined ? currentAllergens : input.allergens);
    const ingredientLabelText = input.ingredientLabelText === undefined
        ? undefined
        : text(input.ingredientLabelText, "ingredientLabelText", { min: 0, max: 10000 });
    return {
        title: name,
        description,
        brand,
        categoryId,
        productType: "standard",
        locale: typeof input.locale === "string" ? input.locale.trim().slice(0, 20) : "en",
        isOrganic: input.isOrganic ?? false,
        ...(flavour !== undefined ? { flavour } : {}),
        ...(packagingType !== undefined ? { packagingType } : {}),
        ...(countryOfOrigin !== undefined ? { countryOfOrigin } : {}),
        allergens,
        ingredients: await validateIngredients(database, input.ingredients),
        ...(ingredientLabelText !== undefined ? { ingredientLabelText } : {}),
        netQuantity,
        servingSize,
        servingsPerPack,
        measurementBasis: input.measurementBasis,
        images: validateImages(input.images, sellerId),
        shelfLife: validateShelfLife(input.shelfLife)
    };
}

function normalizedIngredientName(value) {
    return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
        .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function sellerIngredientLabel(originalText, ingredients, timestamp) {
    return {
        originalText,
        entries: ingredients.map((ingredient) => ({
            name: ingredient.labelName,
            normalizedName: normalizedIngredientName(ingredient.labelName),
            sourceTerm: ingredient.labelName
        })),
        source: { provider: "seller_provided", retrievedAt: timestamp }
    };
}

function sellerAllergenLabel(allergens, timestamp) {
    return {
        containsStatements: allergens.filter((entry) => entry.status === "contains").map((entry) => entry.sourceTerm || entry.name),
        mayContainStatements: allergens.filter((entry) => entry.status === "may_contain").map((entry) => entry.sourceTerm || entry.name),
        crossContactWarnings: allergens.map((entry) => entry.crossContaminationInfo).filter(Boolean),
        source: { provider: "seller_provided", retrievedAt: timestamp }
    };
}

function sameAllergenDeclarations(current, next) {
    const projection = (entries) => (Array.isArray(entries) ? entries : []).map((entry) => ({
        name: entry.name,
        status: entry.status,
        crossContaminationInfo: entry.crossContaminationInfo || ""
    }));
    return JSON.stringify(projection(current)) === JSON.stringify(projection(next));
}

function createSlug(name, productId) {
    const base = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 120) || "product";
    return `${base}-${String(productId).slice(-8)}`;
}

function normalizeListingQuery(query = {}) {
    const limit = Number(query.limit ?? 20);
    const page = Number(query.page ?? 1);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(page) || page < 1) {
        throw new ProductError(400, "limit must be 1–100 and page must be a positive integer.", "INVALID_PAGINATION");
    }
    return { limit, page, skip: (page - 1) * limit };
}

function escapedSearch(value) {
    if (typeof value !== "string" || value.trim().length < 2 || value.trim().length > 100) {
        throw new ProductError(400, "Search query must contain 2–100 characters.", "INVALID_SEARCH");
    }
    return new RegExp(value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

function mapLegacyFacts(nutrients) {
    const facts = {};
    const map = {
        protein: ["proteinGrams", "g"], carbohydrate: ["carbohydrateGrams", "g"], total_fat: ["fatGrams", "g"],
        sodium: ["sodiumMilligrams", "mg"]
    };
    for (const entry of nutrients) {
        if (entry.nutrient === "energy") facts.energyKcal = entry.unit === "kJ" ? entry.amount / 4.184 : entry.amount;
        if (map[entry.nutrient]) facts[map[entry.nutrient][0]] = entry.amount;
    }
    return facts;
}

function validateNutrients(input) {
    if (!input || !Array.isArray(input.nutrients) || input.nutrients.length < 1 || input.nutrients.length > 40) {
        throw new ProductError(400, "Provide between 1 and 40 nutrient rows.", "INVALID_NUTRITION");
    }
    const seen = new Set();
    const nutrients = input.nutrients.map((row) => {
        if (!row || !Object.hasOwn(NUTRIENTS, row.nutrient) || !NUTRIENTS[row.nutrient].includes(row.unit)) {
            throw new ProductError(400, "A nutrient name or unit is unsupported.", "INVALID_NUTRIENT_UNIT");
        }
        if (seen.has(row.nutrient)) throw new ProductError(400, "Each nutrient may appear only once.", "DUPLICATE_NUTRIENT");
        seen.add(row.nutrient);
        return { nutrient: row.nutrient, amount: nonNegativeAmount(row.amount, `${row.nutrient}.amount`), unit: row.unit };
    });
    if (!seen.has("energy")) throw new ProductError(400, "An energy row is required.", "INVALID_NUTRITION");
    if (!["per_100g", "per_100ml", "per_serving"].includes(input.measurementBasis)) {
        throw new ProductError(400, "measurementBasis must be per_100g, per_100ml, or per_serving.", "INVALID_MEASUREMENT_BASIS");
    }
    return nutrients;
}

function nutritionServing(measurementBasis, product) {
    if (measurementBasis === "per_100g") return { quantity: 100, unit: "g" };
    if (measurementBasis === "per_100ml") return { quantity: 100, unit: "ml" };
    return { quantity: product.servingSize.amount, unit: product.servingSize.unit };
}

function projectPublicProduct(product) {
    return {
        id: String(product._id),
        name: product.title,
        description: product.description,
        brand: product.brand,
        categoryId: String(product.categoryId),
        ingredients: product.ingredients,
        ingredientLabel: product.ingredientLabel ?? null,
        ingredientStatus: product.ingredientStatus || (product.ingredients?.length ? "unverified" : "incomplete"),
        allergens: Array.isArray(product.allergens) ? product.allergens : null,
        allergenLabel: product.allergenLabel ?? null,
        allergenStatus: product.allergenStatus || (product.allergens?.length ? "unverified" : "incomplete"),
        demoData: product.demoData === true,
        verificationSource: product.verificationSource ?? null,
        verifiedAt: product.verifiedAt ?? null,
        verificationMethod: product.verificationMethod ?? null,
        flavour: product.flavour ?? null,
        netQuantity: product.netQuantity,
        servingSize: product.servingSize,
        servingsPerPack: product.servingsPerPack,
        images: product.images,
        shelfLife: product.shelfLife,
        slug: product.slug
    };
}

export function createProductService({ getDb, now = () => new Date() }) {
    async function db() { return getDb(); }

    async function sellerContext(userId) {
        const database = await db();
        const seller = await database.collection("seller_profiles").findOne({ userId: new ObjectId(userId), verificationStatus: "approved" });
        if (!seller) throw new ProductError(403, "An approved seller profile is required.", "SELLER_NOT_APPROVED");
        return { database, seller, sellerId: seller._id };
    }

    async function ownedProduct(database, sellerId, value) {
        if (!ObjectId.isValid(value)) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const product = await database.collection("products").findOne({ _id: new ObjectId(value), sellerId });
        if (!product) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        return product;
    }

    async function audit(database, actorId, requestId, action, productId, changes = []) {
        await database.collection("audit_logs").insertOne({
            actorType: "user", actorId: new ObjectId(actorId), action, targetType: "product",
            targetId: String(productId), occurredAt: now(), requestId: requestId || "", changes, metadata: {}
        });
    }

    async function create(userId, input, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const fields = await validateProductFields(database, sellerId, input);
        const { ingredientLabelText, ...productFields } = fields;
        const timestamp = now();
        const productId = new ObjectId();
        const product = {
            _id: productId,
            sellerId,
            ...productFields,
            ...(ingredientLabelText !== undefined ? { ingredientLabel: sellerIngredientLabel(ingredientLabelText, fields.ingredients, timestamp) } : {}),
            allergenLabel: sellerAllergenLabel(fields.allergens, timestamp),
            ingredientStatus: fields.ingredients.length ? "unverified" : "incomplete",
            allergenStatus: fields.allergens.length ? "unverified" : "incomplete",
            verificationReviewStatus: "not_submitted",
            slug: createSlug(productFields.title, productId),
            status: "draft",
            approvalStatus: "pending",
            createdAt: timestamp,
            updatedAt: timestamp
        };
        await database.collection("products").insertOne(product);
        await audit(database, userId, requestId, "product.created", productId, [{ field: "status", to: "draft" }]);
        return product;
    }

    async function list(userId, query = {}) {
        const { database, sellerId } = await sellerContext(userId);
        const pagination = normalizeListingQuery(query);
        const filter = { sellerId };
        if (query.categoryId) filter.categoryId = validObjectId(query.categoryId, "categoryId");
        if (query.status) {
            if (!PRODUCT_STATUSES.has(query.status)) throw new ProductError(400, "Invalid product status filter.", "INVALID_STATUS");
            filter.status = query.status;
        }
        if (query.approvalStatus) {
            if (!APPROVAL_STATUSES.has(query.approvalStatus)) throw new ProductError(400, "Invalid approval status filter.", "INVALID_STATUS");
            filter.approvalStatus = query.approvalStatus;
        }
        if (query.brand) filter.brand = new RegExp(`^${escapedSearch(query.brand).source}$`, "i");
        if (query.q) {
            const search = escapedSearch(query.q);
            filter.$or = [{ title: search }, { brand: search }, { description: search }];
        }
        const productsCollection = database.collection("products");
        const [items, total] = await Promise.all([
            productsCollection.find(filter).sort({ updatedAt: -1, _id: 1 }).skip(pagination.skip).limit(pagination.limit).toArray(),
            productsCollection.countDocuments(filter)
        ]);
        return { items, page: pagination.page, limit: pagination.limit, total, pages: Math.ceil(total / pagination.limit) };
    }

    async function detail(userId, productIdValue) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        const [variants, nutrition] = await Promise.all([
            database.collection("product_variants").find({ productId: product._id, sellerId, status: "active" }).sort({ sku: 1 }).toArray(),
            database.collection("product_nutrition").findOne({ productId: product._id, variantId: { $exists: false } })
        ]);
        let evidence = [];
        if (nutrition?.evidenceIds?.length) evidence = await database.collection("product_label_evidence").find({ _id: { $in: nutrition.evidenceIds }, productId: product._id }).toArray();
        const ingredientEvidence = product.ingredientEvidenceIds?.length
            ? await database.collection("product_label_evidence").find({
                _id: { $in: product.ingredientEvidenceIds },
                productId: product._id,
                evidenceType: "ingredient_label"
            }).toArray()
            : [];
        return { ...product, variants, nutrition, nutritionEvidence: evidence, ingredientEvidence };
    }

    async function update(userId, productIdValue, input, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") throw new ProductError(409, "Archived products cannot be edited.", "PRODUCT_ARCHIVED");
        const fields = await validateProductFields(database, sellerId, input, { currentAllergens: product.allergens || [] });
        const { ingredientLabelText, ...productFields } = fields;
        const ingredientDataChanged = JSON.stringify(product.ingredients || []) !== JSON.stringify(productFields.ingredients)
            || (ingredientLabelText !== undefined && ingredientLabelText !== product.ingredientLabel?.originalText);
        const allergenDataChanged = !sameAllergenDeclarations(product.allergens, productFields.allergens);
        const timestamp = now();
        const set = {
            ...productFields,
            status: "draft",
            approvalStatus: "pending",
            updatedAt: timestamp
        };
        if (!allergenDataChanged) delete set.allergens;
        const unset = { submittedAt: "", approvedAt: "", approvedBy: "", rejectionReason: "" };
        if (ingredientDataChanged) set.ingredientLabel = sellerIngredientLabel(ingredientLabelText ?? "", productFields.ingredients, timestamp);
        if (allergenDataChanged) {
            set.allergenLabel = sellerAllergenLabel(productFields.allergens, timestamp);
        }
        if (ingredientDataChanged || allergenDataChanged) {
            set.ingredientStatus = productFields.ingredients.length ? "unverified" : "incomplete";
            set.allergenStatus = productFields.allergens.length ? "unverified" : "incomplete";
            set.verificationReviewStatus = "not_submitted";
            unset.verifiedAt = "";
            unset.verifiedBy = "";
            unset.verificationSource = "";
            unset.verificationMethod = "";
        }
        const result = await database.collection("products").updateOne(
            { _id: product._id, sellerId, status: { $ne: "archived" } },
            { $set: set, $unset: unset }
        );
        if (result.modifiedCount !== 1) throw new ProductError(409, "Product changed during this request.", "PRODUCT_STATE_CONFLICT");
        await audit(database, userId, requestId, "product.updated", product._id, [{ field: "status", from: product.status, to: "draft" }]);
        return { ...product, ...set, ...((ingredientDataChanged || allergenDataChanged) ? { verifiedAt: undefined, verifiedBy: undefined, verificationSource: undefined, verificationMethod: undefined } : {}) };
    }

    async function addIngredientEvidence(userId, productIdValue, input, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") throw new ProductError(409, "Archived products cannot receive evidence.", "PRODUCT_ARCHIVED");
        const prefix = `product-evidence/${sellerId}/${product._id}/`;
        if (!input || !safeStorageKey(input.storageKey, prefix) || !EVIDENCE_TYPES.has(input.contentType)) {
            throw new ProductError(400, "Evidence must use a seller- and product-scoped image or PDF reference.", "INVALID_EVIDENCE");
        }
        if (typeof input.checksum !== "string" || !/^[a-fA-F0-9]{64}$/.test(input.checksum)) {
            throw new ProductError(400, "Evidence checksum must be a SHA-256 hex digest.", "INVALID_EVIDENCE");
        }
        if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > 10 * 1024 * 1024) {
            throw new ProductError(400, "Evidence must be no larger than 10 MB.", "INVALID_EVIDENCE");
        }
        const timestamp = now();
        const evidence = {
            productId: product._id,
            storageKey: input.storageKey,
            contentType: input.contentType,
            checksum: input.checksum.toLowerCase(),
            evidenceType: "ingredient_label",
            sizeBytes: input.sizeBytes,
            status: "pending",
            submittedBy: new ObjectId(userId),
            createdAt: timestamp
        };
        try {
            const inserted = await database.collection("product_label_evidence").insertOne(evidence);
            evidence._id = inserted.insertedId;
        } catch (error) {
            if (error?.code === 11000) throw new ProductError(409, "This evidence storage reference is already in use.", "EVIDENCE_EXISTS");
            throw error;
        }
        await database.collection("products").updateOne({ _id: product._id, sellerId }, {
            $addToSet: { ingredientEvidenceIds: evidence._id },
            $set: { verificationReviewStatus: "pending", updatedAt: timestamp }
        });
        await audit(database, userId, requestId, "product.ingredient_evidence_submitted", product._id, [{ field: "evidence", to: "ingredient_label" }]);
        return evidence;
    }

    async function submitIngredientData(userId, productIdValue, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") throw new ProductError(409, "Archived products cannot be submitted for label verification.", "PRODUCT_ARCHIVED");
        if (!product.ingredientEvidenceIds?.length) {
            throw new ProductError(409, "Upload ingredient-label evidence before submitting this data for verification.", "INGREDIENT_EVIDENCE_REQUIRED");
        }
        const timestamp = now();
        await database.collection("products").updateOne({ _id: product._id, sellerId }, {
            $set: { verificationReviewStatus: "pending", updatedAt: timestamp }
        });
        await audit(database, userId, requestId, "product.ingredient_data_submitted", product._id, [{ field: "verificationReviewStatus", to: "pending" }]);
        return { id: String(product._id), verificationReviewStatus: "pending" };
    }

    async function getAdminIngredientData(productIdValue) {
        if (!ObjectId.isValid(productIdValue)) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const database = await db();
        const product = await database.collection("products").findOne({ _id: new ObjectId(productIdValue) });
        if (!product) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const evidence = await database.collection("product_label_evidence").find({
            productId: product._id,
            evidenceType: "ingredient_label"
        }).sort({ createdAt: -1 }).toArray();
        return { product, evidence };
    }

    async function listAdminIngredientData(query = {}) {
        const database = await db();
        const pagination = normalizeListingQuery(query);
        const status = query.status || "pending";
        if (!["pending", "reviewed", "rejected", "not_submitted"].includes(status)) {
            throw new ProductError(400, "Invalid ingredient review status.", "INVALID_REVIEW_STATUS");
        }
        const filter = { verificationReviewStatus: status };
        const [items, total] = await Promise.all([
            database.collection("products").find(filter).sort({ updatedAt: -1, _id: 1 })
                .skip(pagination.skip).limit(pagination.limit).toArray(),
            database.collection("products").countDocuments(filter)
        ]);
        return { items, page: pagination.page, limit: pagination.limit, total, pages: Math.ceil(total / pagination.limit) };
    }

    async function reviewAdminIngredientData(productIdValue, reviewerId, input, requestId) {
        if (!ObjectId.isValid(productIdValue)) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const database = await db();
        const product = await database.collection("products").findOne({ _id: new ObjectId(productIdValue) });
        if (!product) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const statuses = ["verified", "unverified", "incomplete"];
        const ingredientStatus = input?.ingredientStatus;
        const allergenStatus = input?.allergenStatus;
        if (!statuses.includes(ingredientStatus) || !statuses.includes(allergenStatus)) {
            throw new ProductError(400, "Provide valid ingredientStatus and allergenStatus values.", "INVALID_VERIFICATION_STATUS");
        }
        const verificationMethod = input?.verificationMethod;
        const validMethods = ["packaging_review", "manufacturer_source", "seller_evidence", "open_food_facts"];
        if (verificationMethod !== undefined && !validMethods.includes(verificationMethod)) {
            throw new ProductError(400, "verificationMethod is invalid.", "INVALID_VERIFICATION_METHOD");
        }
        const evidence = product.ingredientEvidenceIds?.length
            ? await database.collection("product_label_evidence").find({
                _id: { $in: product.ingredientEvidenceIds },
                productId: product._id,
                evidenceType: "ingredient_label"
            }).toArray()
            : [];
        const verifiedRequested = ingredientStatus === "verified" || allergenStatus === "verified";
        let verificationSource = typeof input?.verificationSource === "string" ? input.verificationSource.trim().slice(0, 2000) : "";
        if (verificationSource) {
            let sourceUrl;
            try {
                sourceUrl = new URL(verificationSource);
            } catch {
                throw new ProductError(400, "verificationSource must be a public HTTPS URL.", "INVALID_VERIFICATION_SOURCE");
            }
            if (sourceUrl.protocol !== "https:" || sourceUrl.username || sourceUrl.password) {
                throw new ProductError(400, "verificationSource must be a public HTTPS URL.", "INVALID_VERIFICATION_SOURCE");
            }
        } else if (evidence.length) {
            verificationSource = `seller_label_evidence:${evidence.map((entry) => String(entry._id)).join(",")}`;
        }
        if (verifiedRequested && (!verificationSource || !verificationMethod)) {
            throw new ProductError(400, "Verifying label data requires a source and verification method.", "VERIFICATION_EVIDENCE_REQUIRED");
        }
        const timestamp = now();
        const set = { verificationReviewStatus: "reviewed", updatedAt: timestamp };
        set.ingredientStatus = ingredientStatus;
        set.allergenStatus = allergenStatus;
        const unset = {};
        if (verifiedRequested) {
            set.verifiedAt = timestamp;
            set.verifiedBy = new ObjectId(reviewerId);
            set.verificationSource = verificationSource;
            set.verificationMethod = verificationMethod;
        } else {
            unset.verifiedAt = "";
            unset.verifiedBy = "";
            unset.verificationSource = "";
            unset.verificationMethod = "";
        }
        await database.collection("products").updateOne({ _id: product._id }, {
            $set: set,
            ...(Object.keys(unset).length ? { $unset: unset } : {})
        });
        if (verifiedRequested && evidence.length) {
            await database.collection("product_label_evidence").updateMany(
                { _id: { $in: evidence.map((entry) => entry._id) }, productId: product._id },
                { $set: { status: "verified", reviewedBy: new ObjectId(reviewerId), reviewedAt: timestamp } }
            );
        }
        await audit(database, reviewerId, requestId, "product.ingredient_data_reviewed", product._id, [
            { field: "ingredientStatus", to: ingredientStatus },
            { field: "allergenStatus", to: allergenStatus }
        ]);
        return { id: String(product._id), ingredientStatus, allergenStatus, verificationReviewStatus: "reviewed" };
    }

    async function archive(userId, productIdValue, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") return { id: String(product._id), status: "archived" };
        const timestamp = now();
        await database.collection("products").updateOne({ _id: product._id, sellerId }, { $set: { status: "archived", updatedAt: timestamp } });
        await database.collection("product_variants").updateMany({ productId: product._id, sellerId, status: "active" }, { $set: { status: "inactive", updatedAt: timestamp } });
        await audit(database, userId, requestId, "product.archived", product._id, [{ field: "status", from: product.status, to: "archived" }]);
        return { id: String(product._id), status: "archived" };
    }

    async function submit(userId, productIdValue, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (!["draft", "rejected"].includes(product.status)) throw new ProductError(409, "Only draft or rejected products can be submitted for review.", "INVALID_STATE_TRANSITION");
        const [variantCount, nutrition] = await Promise.all([
            database.collection("product_variants").countDocuments({ productId: product._id, sellerId, status: "active" }),
            database.collection("product_nutrition").findOne({ productId: product._id, variantId: { $exists: false } })
        ]);
        if (!variantCount) throw new ProductError(400, "At least one active variant with a seller SKU is required before submission.", "PRODUCT_INCOMPLETE");
        if (!nutrition) throw new ProductError(400, "Nutrition facts are required before submission.", "PRODUCT_INCOMPLETE");
        const timestamp = now();
        const result = await database.collection("products").updateOne(
            { _id: product._id, sellerId, status: product.status },
            { $set: { status: "pending_approval", approvalStatus: "pending", submittedAt: timestamp, updatedAt: timestamp } }
        );
        if (result.modifiedCount !== 1) throw new ProductError(409, "Product changed during this request.", "PRODUCT_STATE_CONFLICT");
        await audit(database, userId, requestId, "product.submitted", product._id, [{ field: "status", from: product.status, to: "pending_approval" }]);
        return { ...product, status: "pending_approval", approvalStatus: "pending", submittedAt: timestamp, updatedAt: timestamp };
    }

    function validateVariant(input, currency) {
        const sku = text(input?.sku, "sku", { max: 100 }).toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9._-]{0,99}$/.test(sku)) throw new ProductError(400, "sku may contain letters, numbers, dot, underscore, and hyphen.", "INVALID_SKU");
        if (!Number.isSafeInteger(input.priceMinor) || input.priceMinor < 1) throw new ProductError(400, "priceMinor must be a positive safe integer.", "INVALID_PRICE");
        const sellerDiscountMinor = input.sellerDiscountMinor ?? 0;
        if (!Number.isSafeInteger(sellerDiscountMinor) || sellerDiscountMinor < 0 || sellerDiscountMinor > input.priceMinor) {
            throw new ProductError(400, "sellerDiscountMinor must be a non-negative integer no greater than priceMinor.", "INVALID_PRICE");
        }
        const attributes = input.attributes ?? {};
        if (!attributes || typeof attributes !== "object" || Array.isArray(attributes) || Object.keys(attributes).length > 20
            || Object.entries(attributes).some(([key, value]) => !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) || !(typeof value === "string" || typeof value === "number" || typeof value === "boolean") || (typeof value === "string" && value.length > 100) || (typeof value === "number" && !Number.isFinite(value)))) {
            throw new ProductError(400, "attributes must contain at most 20 simple values.", "INVALID_VARIANT");
        }
        return {
            sku,
            name: typeof input.name === "string" ? input.name.trim().slice(0, 100) : "",
            listingCurrency: currency,
            priceMinor: input.priceMinor,
            sellerDiscountMinor,
            attributes,
            barcode: typeof input.barcode === "string" ? input.barcode.trim().slice(0, 100) : "",
            status: "active"
        };
    }

    async function listVariants(userId, productIdValue) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        const variants = await database.collection("product_variants").find({ productId: product._id, sellerId }).sort({ sku: 1 }).toArray();
        return { productId: String(product._id), variants };
    }

    async function createVariant(userId, productIdValue, input, requestId) {
        const { database, seller, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") throw new ProductError(409, "Archived products cannot receive variants.", "PRODUCT_ARCHIVED");
        const fields = validateVariant(input, seller.listingCurrency);
        const timestamp = now();
        const variant = { productId: product._id, sellerId, ...fields, createdAt: timestamp, updatedAt: timestamp };
        try {
            const result = await database.collection("product_variants").insertOne(variant);
            variant._id = result.insertedId;
        } catch (error) {
            if (error?.code === 11000) throw new ProductError(409, "SKU already exists for this seller.", "SKU_EXISTS");
            throw error;
        }
        if (product.status === "published" || product.status === "pending_approval") {
            await database.collection("products").updateOne({ _id: product._id, sellerId }, { $set: { status: "draft", approvalStatus: "pending", updatedAt: timestamp }, $unset: { submittedAt: "", approvedAt: "", approvedBy: "" } });
        }
        await audit(database, userId, requestId, "product.variant.created", product._id, [{ field: "sku", to: fields.sku }]);
        return variant;
    }

    async function updateVariant(userId, productIdValue, variantIdValue, input, requestId) {
        const { database, seller, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") throw new ProductError(409, "Archived products cannot be edited.", "PRODUCT_ARCHIVED");
        if (!ObjectId.isValid(variantIdValue)) throw new ProductError(404, "Variant not found.", "VARIANT_NOT_FOUND");
        const variantId = new ObjectId(variantIdValue);
        const current = await database.collection("product_variants").findOne({ _id: variantId, productId: product._id, sellerId, status: "active" });
        if (!current) throw new ProductError(404, "Variant not found.", "VARIANT_NOT_FOUND");
        const fields = validateVariant(input, seller.listingCurrency);
        const duplicate = await database.collection("product_variants").findOne({ sellerId, sku: fields.sku, _id: { $ne: variantId } });
        if (duplicate) throw new ProductError(409, "SKU already exists for this seller.", "SKU_EXISTS");
        const timestamp = now();
        const result = await database.collection("product_variants").updateOne({ _id: variantId, productId: product._id, sellerId, status: "active" }, { $set: { ...fields, updatedAt: timestamp } });
        if (result.modifiedCount !== 1) throw new ProductError(409, "Variant changed during this request.", "VARIANT_STATE_CONFLICT");
        if (product.status === "published" || product.status === "pending_approval") {
            await database.collection("products").updateOne({ _id: product._id, sellerId }, { $set: { status: "draft", approvalStatus: "pending", updatedAt: timestamp }, $unset: { submittedAt: "", approvedAt: "", approvedBy: "" } });
        }
        await audit(database, userId, requestId, "product.variant.updated", product._id, [{ field: "sku", from: current.sku, to: fields.sku }]);
        return { ...current, ...fields, updatedAt: timestamp };
    }

    async function deactivateVariant(userId, productIdValue, variantIdValue, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (!ObjectId.isValid(variantIdValue)) throw new ProductError(404, "Variant not found.", "VARIANT_NOT_FOUND");
        const variantId = new ObjectId(variantIdValue);
        const result = await database.collection("product_variants").updateOne({ _id: variantId, productId: product._id, sellerId, status: "active" }, { $set: { status: "inactive", updatedAt: now() } });
        if (result.modifiedCount !== 1) throw new ProductError(404, "Variant not found.", "VARIANT_NOT_FOUND");
        const activeCount = await database.collection("product_variants").countDocuments({ productId: product._id, sellerId, status: "active" });
        const timestamp = now();
        if (!activeCount || product.status === "published" || product.status === "pending_approval") {
            await database.collection("products").updateOne({ _id: product._id, sellerId }, { $set: { status: "draft", approvalStatus: "pending", updatedAt: timestamp }, $unset: { submittedAt: "", approvedAt: "", approvedBy: "" } });
        }
        await audit(database, userId, requestId, "product.variant.deactivated", product._id, [{ field: "sku", from: "active", to: "inactive" }]);
        return { id: String(variantId), status: "inactive" };
    }

    async function getNutrition(userId, productIdValue) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        return database.collection("product_nutrition").findOne({ productId: product._id, variantId: { $exists: false } });
    }

    async function saveNutrition(userId, productIdValue, input, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") throw new ProductError(409, "Archived products cannot be edited.", "PRODUCT_ARCHIVED");
        const nutrients = validateNutrients(input);
        if (product.measurementBasis !== input.measurementBasis) throw new ProductError(400, "Nutrition measurementBasis must match the product measurementBasis.", "INVALID_MEASUREMENT_BASIS");
        const nutritionCollection = database.collection("product_nutrition");
        const existing = await nutritionCollection.findOne({ productId: product._id, variantId: { $exists: false } });
        const timestamp = now();
        const serving = nutritionServing(input.measurementBasis, product);
        const facts = mapLegacyFacts(nutrients);
        if (!existing) {
            const record = {
                productId: product._id,
                measurementBasis: input.measurementBasis,
                serving,
                facts,
                nutrients,
                evidenceIds: [],
                history: [],
                verificationStatus: "unverified",
                createdAt: timestamp,
                updatedAt: timestamp
            };
            const inserted = await nutritionCollection.insertOne(record);
            record._id = inserted.insertedId;
            await audit(database, userId, requestId, "product.nutrition.created", product._id, [{ field: "verificationStatus", to: "unverified" }]);
            return record;
        }
        const changed = existing.measurementBasis !== input.measurementBasis
            || JSON.stringify(existing.nutrients || []) !== JSON.stringify(nutrients)
            || JSON.stringify(existing.serving) !== JSON.stringify(serving);
        const set = { measurementBasis: input.measurementBasis, serving, facts, nutrients, updatedAt: timestamp };
        const update = { $set: set };
        if (changed) {
            const snapshot = {
                measurementBasis: existing.measurementBasis,
                serving: existing.serving,
                facts: existing.facts,
                nutrients: existing.nutrients || [],
                evidenceIds: existing.evidenceIds || [],
                verificationStatus: existing.verificationStatus || "unverified",
                changedAt: timestamp,
                changedBy: new ObjectId(userId)
            };
            update.$push = { history: snapshot };
            update.$set.evidenceIds = [];
            update.$set.verificationStatus = "unverified";
            update.$unset = { verifiedAt: "", verifiedBy: "" };
        }
        await nutritionCollection.updateOne({ _id: existing._id, productId: product._id }, update);
        if (product.status === "published" || product.status === "pending_approval") {
            await database.collection("products").updateOne({ _id: product._id, sellerId }, { $set: { status: "draft", approvalStatus: "pending", updatedAt: timestamp }, $unset: { submittedAt: "", approvedAt: "", approvedBy: "" } });
        }
        await audit(database, userId, requestId, "product.nutrition.updated", product._id, [{ field: "verificationStatus", to: changed ? "unverified" : existing.verificationStatus }]);
        return { ...existing, ...set, ...(changed ? { evidenceIds: [], verificationStatus: "unverified", verifiedAt: undefined, verifiedBy: undefined } : {}) };
    }

    async function addNutritionEvidence(userId, productIdValue, input, requestId) {
        const { database, sellerId } = await sellerContext(userId);
        const product = await ownedProduct(database, sellerId, productIdValue);
        if (product.status === "archived") throw new ProductError(409, "Archived products cannot receive evidence.", "PRODUCT_ARCHIVED");
        const nutrition = await database.collection("product_nutrition").findOne({ productId: product._id, variantId: { $exists: false } });
        if (!nutrition) throw new ProductError(409, "Save nutrition facts before attaching evidence.", "NUTRITION_REQUIRED");
        const prefix = `product-evidence/${sellerId}/${product._id}/`;
        if (!input || !safeStorageKey(input.storageKey, prefix) || !EVIDENCE_TYPES.has(input.contentType)) {
            throw new ProductError(400, "Evidence must use a seller- and product-scoped image or PDF reference.", "INVALID_EVIDENCE");
        }
        if (typeof input.checksum !== "string" || !/^[a-fA-F0-9]{64}$/.test(input.checksum)) throw new ProductError(400, "Evidence checksum must be a SHA-256 hex digest.", "INVALID_EVIDENCE");
        if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > 10 * 1024 * 1024) throw new ProductError(400, "Evidence must be no larger than 10 MB.", "INVALID_EVIDENCE");
        if (!["nutrition_label", "product_label"].includes(input.evidenceType)) throw new ProductError(400, "Unsupported evidenceType for nutrition.", "INVALID_EVIDENCE");
        const timestamp = now();
        const evidence = {
            productId: product._id,
            storageKey: input.storageKey,
            contentType: input.contentType,
            checksum: input.checksum.toLowerCase(),
            evidenceType: input.evidenceType,
            sizeBytes: input.sizeBytes,
            status: "pending",
            submittedBy: new ObjectId(userId),
            createdAt: timestamp
        };
        try {
            const inserted = await database.collection("product_label_evidence").insertOne(evidence);
            evidence._id = inserted.insertedId;
        } catch (error) {
            if (error?.code === 11000) throw new ProductError(409, "This evidence storage reference is already in use.", "EVIDENCE_EXISTS");
            throw error;
        }
        await database.collection("product_nutrition").updateOne({ _id: nutrition._id, productId: product._id }, {
            $addToSet: { evidenceIds: evidence._id },
            $set: { verificationStatus: "pending", updatedAt: timestamp }
        });
        await audit(database, userId, requestId, "product.nutrition.evidence_submitted", product._id, [{ field: "evidence", to: evidence.evidenceType }]);
        return evidence;
    }

    async function listCategories() {
        const database = await db();
        return database.collection("categories").find({ status: "active" }).sort({ sortOrder: 1, name: 1 }).toArray();
    }

    async function listPublic(query = {}) {
        const database = await db();
        const pagination = normalizeListingQuery(query);
        const approvedSellers = await database.collection("seller_profiles").find({ verificationStatus: "approved" }).toArray();
        const sellerIds = approvedSellers.map((seller) => seller._id);
        if (!sellerIds.length) return { items: [], page: pagination.page, limit: pagination.limit, total: 0, pages: 0 };
        const filter = { status: "published", approvalStatus: "approved", sellerId: { $in: sellerIds } };
        if (query.categoryId) filter.categoryId = validObjectId(query.categoryId, "categoryId");
        if (query.brand) filter.brand = new RegExp(`^${escapedSearch(query.brand).source}$`, "i");
        if (query.q) {
            const search = escapedSearch(query.q);
            filter.$or = [{ title: search }, { brand: search }, { description: search }];
        }
        const collection = database.collection("products");
        const [products, total] = await Promise.all([
            collection.find(filter).sort({ createdAt: -1, _id: 1 }).skip(pagination.skip).limit(pagination.limit).toArray(),
            collection.countDocuments(filter)
        ]);
        const items = await Promise.all(products.map(async (product) => {
            const variants = await database.collection("product_variants").find({ productId: product._id, sellerId: product.sellerId, status: "active" }).sort({ sku: 1 }).toArray();
            const [seller, nutrition] = await Promise.all([
                database.collection("seller_profiles").findOne({ _id: product.sellerId, verificationStatus: "approved" }),
                database.collection("product_nutrition").findOne({ productId: product._id, variantId: { $exists: false } })
            ]);
            return {
                ...projectPublicProduct(product),
                seller: seller ? { id: String(seller._id), companyName: seller.companyName, logo: seller.logo } : null,
                variants: variants.map(({ _id, productId, sellerId: ownerId, ...variant }) => ({ id: String(_id), ...variant })),
                nutrition: nutrition ? {
                    measurementBasis: nutrition.measurementBasis,
                    verificationStatus: nutrition.verificationStatus || "unverified",
                    nutrients: nutrition.verificationStatus === "verified" ? nutrition.nutrients : []
                } : null
            };
        }));
        return { items, page: pagination.page, limit: pagination.limit, total, pages: Math.ceil(total / pagination.limit) };
    }

    async function publicDetail(productIdValue) {
        if (!ObjectId.isValid(productIdValue)) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const database = await db();
        const product = await database.collection("products").findOne({ _id: new ObjectId(productIdValue), status: "published", approvalStatus: "approved" });
        if (!product) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const seller = await database.collection("seller_profiles").findOne({ _id: product.sellerId, verificationStatus: "approved" });
        if (!seller) throw new ProductError(404, "Product not found.", "PRODUCT_NOT_FOUND");
        const [variants, nutrition] = await Promise.all([
            database.collection("product_variants").find({ productId: product._id, sellerId: product.sellerId, status: "active" }).sort({ sku: 1 }).toArray(),
            database.collection("product_nutrition").findOne({ productId: product._id, variantId: { $exists: false } })
        ]);
        return {
            ...projectPublicProduct(product),
            seller: { id: String(seller._id), companyName: seller.companyName, logo: seller.logo },
            variants: variants.map(({ _id, productId, sellerId, ...variant }) => ({ id: String(_id), ...variant })),
            nutrition: nutrition ? {
                measurementBasis: nutrition.measurementBasis,
                verificationStatus: nutrition.verificationStatus || "unverified",
                nutrients: nutrition.verificationStatus === "verified" ? nutrition.nutrients : []
            } : null
        };
    }

    return {
        create, list, detail, update, archive, submit,
        listVariants, createVariant, updateVariant, deactivateVariant,
        getNutrition, saveNutrition, addNutritionEvidence,
        addIngredientEvidence, submitIngredientData, getAdminIngredientData, listAdminIngredientData, reviewAdminIngredientData,
        listCategories, listPublic, publicDetail
    };
}
