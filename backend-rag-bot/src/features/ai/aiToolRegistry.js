import { ObjectId } from "mongodb";
import { tool } from "@langchain/core/tools";
import { AuthError, validateNutritionProfileInput } from "../auth/authService.js";
import { CartError, createCartService } from "../cart/cartService.js";
import { createInventoryService } from "../inventory/inventoryService.js";

const EMPTY_SCHEMA = { type: "object", properties: {}, additionalProperties: false };
const ORDER_ID_SCHEMA = {
    type: "object",
    properties: { orderId: { type: "string", minLength: 24, maxLength: 24 } },
    required: ["orderId"],
    additionalProperties: false
};
const PRODUCT_ID_SCHEMA = {
    type: "object",
    properties: { productId: { type: "string", minLength: 24, maxLength: 24 } },
    required: ["productId"],
    additionalProperties: false
};
const ADD_CART_SCHEMA = {
    type: "object",
    properties: {
        productId: { type: "string", minLength: 24, maxLength: 24 },
        variantId: { type: "string", minLength: 24, maxLength: 24 },
        quantity: { type: "integer", minimum: 1, maximum: 100 }
    },
    required: ["productId", "variantId", "quantity"],
    additionalProperties: false
};
const UPDATE_CART_SCHEMA = {
    type: "object",
    properties: {
        itemId: { type: "string", minLength: 24, maxLength: 24 },
        quantity: { type: "integer", minimum: 1, maximum: 100 }
    },
    required: ["itemId", "quantity"],
    additionalProperties: false
};
const REMOVE_CART_SCHEMA = {
    type: "object",
    properties: { itemId: { type: "string", minLength: 24, maxLength: 24 } },
    required: ["itemId"],
    additionalProperties: false
};
const SEARCH_SCHEMA = {
    type: "object",
    properties: {
        query: { type: "string", minLength: 2, maxLength: 100 },
        ingredient: { type: "string", minLength: 2, maxLength: 100 },
        dietaryPreference: { type: "string", minLength: 2, maxLength: 60 },
        minProteinGrams: { type: "number", minimum: 0, maximum: 1000, description: "Minimum verified grams of protein per serving." },
        maxSugarGrams: { type: "number", minimum: 0, maximum: 1000, description: "Maximum verified grams of total sugar per serving." },
        maxCalories: { type: "number", minimum: 0, maximum: 10000, description: "Maximum verified kcal per serving." },
        minFiberGrams: { type: "number", minimum: 0, maximum: 1000, description: "Minimum verified grams of dietary fiber per serving." },
        categoryId: { type: "string", minLength: 24, maxLength: 24 },
        limit: { type: "integer", minimum: 1, maximum: 8 }
    },
    additionalProperties: false
};
const PROFILE_UPDATE_SCHEMA = {
    type: "object",
    properties: {
        age: { type: "integer", minimum: 1, maximum: 120 },
        nutritionGoals: { type: "array", items: { type: "string" }, maxItems: 6 },
        allergies: { type: "array", items: { type: "string" }, maxItems: 50 },
        avoidedIngredients: { type: "array", items: { type: "string" }, maxItems: 50 },
        foodTypePreferences: { type: "string", enum: ["Solid", "Liquid", "Both"] },
        texturePreferences: { type: "array", items: { type: "string" }, maxItems: 5 },
        tastePreferences: { type: "array", items: { type: "string" }, maxItems: 9 }
    },
    additionalProperties: false
};
const ALLERGEN_GROUPS = [
    ["peanuts", ["peanut", "peanuts", "groundnut", "groundnuts", "arachis"]],
    ["tree nuts", ["tree nut", "tree nuts", "almond", "almonds", "cashew", "cashews", "walnut", "walnuts", "pistachio", "pistachios", "hazelnut", "hazelnuts", "pecan", "pecans", "macadamia", "macadamias", "brazil nut", "brazil nuts"]],
    ["milk", ["milk", "dairy", "casein", "whey", "lactose", "butter", "cream", "cheese"]],
    ["eggs", ["egg", "eggs", "albumin"]],
    ["soy", ["soy", "soya", "soybean", "soybeans"]],
    ["gluten", ["gluten", "wheat", "barley", "rye", "malt", "spelt"]],
    ["fish", ["fish"]],
    ["shellfish", ["shellfish", "crustacean", "crustaceans", "mollusc", "molluscs", "mollusk", "mollusks", "shrimp", "prawn", "crab", "lobster", "crayfish", "oyster", "clam", "mussel", "squid"]],
    ["crustaceans", ["crustacean", "crustaceans", "shrimp", "prawn", "crab", "lobster", "crayfish"]],
    ["molluscs", ["mollusc", "molluscs", "mollusk", "mollusks", "oyster", "clam", "mussel", "squid"]],
    ["sesame", ["sesame", "tahini", "sesame seeds"]],
    ["mustard", ["mustard"]],
    ["celery", ["celery"]],
    ["lupin", ["lupin", "lupine"]],
    ["sulphites", ["sulphite", "sulphites", "sulfite", "sulfites", "sulfur dioxide", "sulphur dioxide"]]
];

function assertObjectId(value, label) {
    if (!ObjectId.isValid(value)) throw new Error(`${label} is invalid.`);
    return new ObjectId(value);
}

function productLookupQuery(value) {
    return String(value || "")
        .normalize("NFKC")
        .replace(/\b(?:what are|what is|what's)\s+(?:the\s+)?(?:ingredients?|allergens?|nutrition(?: facts)?|details?)\s+(?:of|for|in)\b/gi, " ")
        .replace(/\b(?:give|show|tell|list)\s+me\s+(?:the\s+)?(?:ingredients?|allergens?|nutrition(?: facts)?|details?|information)\b/gi, " ")
        .replace(/\b(?:please|can you|could you|would you)\b/gi, " ")
        .replace(/\s+/g, " ")
        .replace(/^[\s?.,!]+|[\s?.,!]+$/g, "")
        .trim()
        .slice(0, 100);
}

function isProductNotFound(error) {
    return error?.code === "PRODUCT_NOT_FOUND";
}

function validateToolArguments(schema, input) {
    if (typeof input === "string") {
        try {
            input = JSON.parse(input);
        } catch {
            throw new Error("Tool arguments must be valid JSON.");
        }
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Tool arguments must be an object.");
    const properties = schema.properties || {};
    for (const key of Object.keys(input)) {
        if (!Object.hasOwn(properties, key)) throw new Error(`Unknown tool argument: ${key}.`);
    }
    for (const key of schema.required || []) {
        if (!Object.hasOwn(input, key)) throw new Error(`Missing tool argument: ${key}.`);
    }
    for (const [key, value] of Object.entries(input)) {
        const definition = properties[key];
        if (definition.type === "string") {
            if (typeof value !== "string" || value.trim().length < (definition.minLength || 0) || value.length > (definition.maxLength || Infinity)) {
                throw new Error(`${key} is invalid.`);
            }
            if (definition.enum && !definition.enum.includes(value)) throw new Error(`${key} is invalid.`);
        } else if (definition.type === "number" || definition.type === "integer") {
            if (typeof value !== "number" || !Number.isFinite(value)
                || (definition.type === "integer" && !Number.isInteger(value))
                || (definition.minimum !== undefined && value < definition.minimum)
                || (definition.maximum !== undefined && value > definition.maximum)) {
                throw new Error(`${key} is invalid.`);
            }
        } else if (definition.type === "boolean" && typeof value !== "boolean") {
            throw new Error(`${key} is invalid.`);
        } else if (definition.type === "array") {
            if (!Array.isArray(value)
                || (definition.minItems !== undefined && value.length < definition.minItems)
                || (definition.maxItems !== undefined && value.length > definition.maxItems)) {
                throw new Error(`${key} is invalid.`);
            }
            if (definition.items?.type === "string" && value.some((entry) => (
                typeof entry !== "string"
                || entry.trim().length < (definition.items.minLength || 0)
                || entry.length > (definition.items.maxLength || Infinity)
            ))) throw new Error(`${key} is invalid.`);
        } else if (definition.type === "object" && (!value || typeof value !== "object" || Array.isArray(value))) {
            throw new Error(`${key} is invalid.`);
        }
    }
    return input;
}

function normalizeText(value) {
    return String(value || "").normalize("NFKC").toLowerCase().trim();
}

function containsPhrase(text, phrase) {
    const normalizedText = normalizeText(text).replace(/[_-]+/g, " ");
    const normalizedPhrase = normalizeText(phrase).replace(/[_-]+/g, " ");
    const escapedPhrase = normalizedPhrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]+");
    return new RegExp(`(^|[^a-z0-9])${escapedPhrase}($|[^a-z0-9])`).test(normalizedText);
}

function allergenTerms(value) {
    const normalized = normalizeText(value);
    const group = ALLERGEN_GROUPS.find(([name, aliases]) => name === normalized || aliases.includes(normalized));
    return group ? group[1] : [value];
}

function matchesAllergen(allergy, values) {
    return allergenTerms(allergy).some((term) => values.some((value) => containsPhrase(value, term)));
}

function ingredientNames(product) {
    const referencedIngredients = Array.isArray(product.ingredients) ? product.ingredients : [];
    const labelIngredients = Array.isArray(product.ingredientLabel?.entries) ? product.ingredientLabel.entries : [];
    return [...referencedIngredients, ...labelIngredients]
        .map((ingredient) => typeof ingredient === "string" ? ingredient : ingredient?.labelName || ingredient?.name)
        .filter((name) => typeof name === "string" && name.trim())
        .map((name) => name.trim());
}

function allergenEvidence(product) {
    const allergenEntries = Array.isArray(product.allergens) ? product.allergens : [];
    return [
        ...allergenEntries.flatMap((entry) => [
            entry?.name,
            entry?.sourceTerm,
            entry?.crossContaminationInfo
        ].filter((value) => typeof value === "string")),
        ...stringEntries(product.allergenLabel?.containsStatements),
        ...stringEntries(product.allergenLabel?.mayContainStatements),
        ...stringEntries(product.allergenLabel?.crossContactWarnings)
    ];
}

function stringEntries(value) {
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
}

function allergyCompatibility(product, allergies) {
    const ingredients = ingredientNames(product);
    const allergenText = allergenEvidence(product);
    const ingredientStatus = product.ingredientStatus || (ingredients.length ? "unverified" : "incomplete");
    const allergenStatus = product.allergenStatus
        || (allergenEvidence(product).length ? "unverified" : "incomplete");
    const matchingAllergies = allergies.filter((allergy) =>
        matchesAllergen(allergy, [...ingredients, ...allergenText])
    );
    if (matchingAllergies.length) {
        return { status: "matches", matchingAllergies, ingredientStatus, allergenStatus };
    }
    if (ingredientStatus !== "verified" || allergenStatus !== "verified") {
        return { status: "unverified", matchingAllergies: [], ingredientStatus, allergenStatus };
    }
    return { status: "verified_compatible", matchingAllergies: [], ingredientStatus, allergenStatus };
}

function customerProfile(value) {
    return value?.nutritionProfile && typeof value.nutritionProfile === "object"
        ? value.nutritionProfile
        : null;
}

function filterProductsForProfile(items, profileValue) {
    const profile = customerProfile(profileValue);
    const allergies = Array.isArray(profile?.allergies) ? profile.allergies : [];
    const avoidedIngredients = Array.isArray(profile?.avoidedIngredients) ? profile.avoidedIngredients : [];
    const foodType = profile?.foodTypePreferences || null;
    let excludedForAllergy = 0;
    let excludedForUnverifiedAllergenData = 0;
    let excludedForAvoidedIngredients = 0;
    let excludedForFoodType = 0;
    let unverifiedIngredientCount = 0;
    let incompleteIngredientCount = 0;
    let unverifiedAllergenCount = 0;
    let incompleteAllergenCount = 0;
    let unverifiedFoodTypeCount = 0;
    let unverifiedTextureCount = 0;
    let unverifiedTasteCount = 0;
    let syntheticDemoProductCount = 0;
    const excludedProducts = [];

    const filteredItems = items.flatMap((product) => {
        const ingredients = ingredientNames(product);
        const compatibility = allergyCompatibility(product, allergies);
        const ingredientInfoStatus = compatibility.ingredientStatus;
        const allergenInfoStatus = compatibility.allergenStatus;
        const syntheticDemoLabels = product.demoData === true
            && product.ingredientLabel?.source?.provider === "demo_synthetic"
            && product.allergenLabel?.source?.provider === "demo_synthetic";
        if (syntheticDemoLabels) syntheticDemoProductCount += 1;
        if (compatibility.status === "matches") {
            excludedForAllergy += 1;
            excludedProducts.push({
                productId: product.id || null,
                productName: product.name || product.title || "Catalog product",
                reason: "Available ingredient, allergen, or cross-contact text matches a saved allergy; verify the current package label.",
                matchingAllergies: compatibility.matchingAllergies,
                ingredientStatus: ingredientInfoStatus,
                allergenStatus: allergenInfoStatus
            });
            return [];
        }

        const matchedAvoidedIngredients = avoidedIngredients.filter((avoided) =>
            ingredients.some((ingredient) => containsPhrase(ingredient, avoided))
        );
        if (matchedAvoidedIngredients.length) {
            excludedForAvoidedIngredients += 1;
            excludedProducts.push({
                productId: product.id || null,
                productName: product.name || product.title || "Catalog product",
                reason: "Available ingredient names match a saved avoided ingredient.",
                matchingAvoidedIngredients: matchedAvoidedIngredients
            });
            return [];
        }

        if (allergies.length && compatibility.status === "unverified") {
            excludedForUnverifiedAllergenData += 1;
            excludedProducts.push({
                productId: product.id || null,
                productName: product.name || product.title || "Catalog product",
                reason: "Ingredient and allergen data are not both verified, so this product cannot be recommended for a customer with a declared allergy.",
                ingredientStatus: ingredientInfoStatus,
                allergenStatus: allergenInfoStatus
            });
            return [];
        }

        const unit = product.netQuantity?.unit;
        const typeMismatch = (foodType === "Solid" && ["ml", "l"].includes(unit))
            || (foodType === "Liquid" && ["g", "kg"].includes(unit));
        if (typeMismatch) {
            excludedForFoodType += 1;
            excludedProducts.push({
                productId: product.id || null,
                productName: product.name || product.title || "Catalog product",
                reason: `Catalog quantity unit does not match the saved ${foodType.toLowerCase()} preference.`
            });
            return [];
        }

        if (ingredientInfoStatus === "unverified") unverifiedIngredientCount += 1;
        if (ingredientInfoStatus === "incomplete") incompleteIngredientCount += 1;
        if (allergenInfoStatus === "unverified") unverifiedAllergenCount += 1;
        if (allergenInfoStatus === "incomplete") incompleteAllergenCount += 1;
        const foodTypeInfoStatus = !foodType || foodType === "Both"
            ? "not_requested"
            : ["g", "kg", "ml", "l"].includes(unit) ? "available" : "unverified";
        const textureInfoStatus = Array.isArray(product.texturePreferences) ? "available" : "unverified";
        const tasteInfoStatus = Array.isArray(product.tastePreferences)
            || (typeof product.flavour === "string" && product.flavour.trim())
            || (Array.isArray(product.flavour) && product.flavour.length)
            ? "available"
            : "unverified";
        if (foodTypeInfoStatus === "unverified") unverifiedFoodTypeCount += 1;
        if (profile?.texturePreferences?.length && textureInfoStatus === "unverified") unverifiedTextureCount += 1;
        if (profile?.tastePreferences?.length && !profile.tastePreferences.includes("No Preference") && tasteInfoStatus === "unverified") {
            unverifiedTasteCount += 1;
        }
        return [{
            ...product,
            demoData: syntheticDemoLabels,
            allergyCompatibility: allergies.length ? "verified_compatible" : "not_checked",
            ingredientInfoStatus,
            allergenInfoStatus,
            foodTypeInfoStatus,
            textureInfoStatus,
            tasteInfoStatus
        }];
    });

    return {
        items: filteredItems,
        personalization: {
            excludedForAllergy,
            excludedForUnverifiedAllergenData,
            excludedForAvoidedIngredients,
            excludedForFoodType,
            syntheticDemoProductCount,
            unverifiedIngredientCount,
            incompleteIngredientCount,
            unverifiedAllergenCount,
            incompleteAllergenCount,
            unverifiedFoodTypeCount,
            unverifiedTextureCount,
            unverifiedTasteCount,
            excludedProducts: excludedProducts.slice(0, 20),
            ...(allergies.length ? {
                allergyNotice: "A missing allergen match does not guarantee allergy safety; verify the package label and cross-contact information."
            } : {}),
            ...(syntheticDemoProductCount ? {
                demoDataNotice: "Synthetic demo labels are fictional and must not be used for real purchase or allergy-safety decisions."
            } : {})
        }
    };
}

function nutritionValue(product, nutrient) {
    if (product.nutrition?.verificationStatus !== "verified") return null;
    const entry = product.nutrition.nutrients?.find((row) => row.nutrient === nutrient);
    if (!entry || typeof entry.amount !== "number") return null;
    let amount = nutrient === "energy" && entry.unit === "kJ" ? entry.amount / 4.184 : entry.amount;
    const basis = product.nutrition.measurementBasis;
    if (basis === "per_100g") {
        if (product.servingSize?.unit !== "g" || !Number.isFinite(product.servingSize.amount) || product.servingSize.amount <= 0) return null;
        amount *= product.servingSize.amount / 100;
    } else if (basis === "per_100ml") {
        if (product.servingSize?.unit !== "ml" || !Number.isFinite(product.servingSize.amount) || product.servingSize.amount <= 0) return null;
        amount *= product.servingSize.amount / 100;
    } else if (basis !== "per_serving") {
        return null;
    }
    return amount;
}

function hasCriterionData(product, args) {
    if (args.minProteinGrams !== undefined && nutritionValue(product, "protein") === null) return false;
    if (args.maxSugarGrams !== undefined && nutritionValue(product, "total_sugars") === null) return false;
    if (args.maxCalories !== undefined && nutritionValue(product, "energy") === null) return false;
    if (args.minFiberGrams !== undefined && nutritionValue(product, "dietary_fiber") === null) return false;
    return true;
}

function matchesSearchCriteria(product, rawProduct, args) {
    if (!hasCriterionData(product, args)) return false;
    const productIngredients = ingredientNames(product).map(normalizeText);
    if (args.ingredient && !productIngredients.some((ingredient) => ingredient.includes(normalizeText(args.ingredient)))) return false;
    if (args.dietaryPreference) {
        const values = rawProduct?.dietaryPreferences || rawProduct?.dietaryTags;
        const tags = Array.isArray(values) ? values : [];
        if (!tags.some((tag) => normalizeText(tag) === normalizeText(args.dietaryPreference))) return false;
    }
    if (args.minProteinGrams !== undefined && nutritionValue(product, "protein") < args.minProteinGrams) return false;
    if (args.maxSugarGrams !== undefined && nutritionValue(product, "total_sugars") > args.maxSugarGrams) return false;
    if (args.maxCalories !== undefined && nutritionValue(product, "energy") > args.maxCalories) return false;
    if (args.minFiberGrams !== undefined && nutritionValue(product, "dietary_fiber") < args.minFiberGrams) return false;
    return true;
}

function productQueryCandidates(query) {
    const stopWords = new Set(["add", "cart", "basket", "buy", "find", "for", "from", "get", "in", "into", "me", "my", "please", "recommend", "show", "some", "the", "to"]);
    const aliases = {
        pea: ["pea", "peas", "pea protein", "plant protein"],
        snack: ["snack", "snacks", "bar", "bars", "bite", "bites"],
        snacks: ["snack", "snacks", "bar", "bars", "bite", "bites"],
        protein: ["protein", "protein bar", "protein snack"],
        oat: ["oat", "oats"],
        oats: ["oat", "oats"],
        energy: ["energy", "energy bar"]
    };
    const terms = query.toLowerCase().split(/\s+/).filter((term) => term.length >= 2 && !stopWords.has(term));
    const candidates = [query];
    for (const term of terms) {
        candidates.push(...(aliases[term] || [term]));
    }
    return [...new Set(candidates)].slice(0, 5);
}

export function createAIToolRegistry({ getDb, checkoutService, productService, getNutritionProfile, cartService } = {}) {
    const activeCartService = cartService || createCartService({ getDb });
    const inventoryService = createInventoryService({ getDb });

    async function loadNutritionProfile(customerId) {
        if (typeof getNutritionProfile !== "function") return null;
        return getNutritionProfile(customerId);
    }

    async function withAvailability(products) {
        const imageProducts = products.filter((product) => (
            !product.images?.some((image) => typeof image?.url === "string")
            && ObjectId.isValid(product.id)
        ));
        const imageAssets = imageProducts.length
            ? await (await getDb()).collection("product_image_assets").find({
                productId: { $in: imageProducts.map((product) => new ObjectId(product.id)) },
                status: { $in: ["uploaded", "source_url"] }
            }).toArray()
            : [];
        const imageByProductId = new Map();
        for (const asset of imageAssets) {
            if (!imageByProductId.has(String(asset.productId)) && typeof asset.imageUrl === "string") {
                imageByProductId.set(String(asset.productId), {
                    url: asset.imageUrl,
                    altText: asset.altText || ""
                });
            }
        }
        return Promise.all(products.map(async (product) => ({
            ...product,
            images: product.images?.some((image) => typeof image?.url === "string")
                ? product.images
                : imageByProductId.has(product.id) ? [imageByProductId.get(product.id)] : product.images,
            variants: await Promise.all((product.variants || []).map(async (variant) => {
                const availability = await inventoryService.getVariantAvailability(variant.id, product.seller?.id);
                return {
                    ...variant,
                    availableQuantity: availability.availableQuantity,
                    availabilityStatus: availability.availableQuantity > 0 ? "in_stock" : "out_of_stock"
                };
            }))
        })));
    }

    async function cartForCustomer(context) {
        const [cart, savedProfile] = await Promise.all([
            activeCartService.getCart(context.customerId),
            loadNutritionProfile(context.customerId)
        ]);
        const allergies = customerProfile(savedProfile)?.allergies || [];
        if (!allergies.length) return cart;
        const items = await Promise.all(cart.items.map(async (item) => {
            if (!item.productId) return item;
            try {
                const product = await productService.publicDetail(item.productId);
                const compatibility = allergyCompatibility(product, allergies);
                return {
                    ...item,
                    allergyCompatibility: compatibility.status,
                    ...(compatibility.status === "matches" ? {
                        allergyWarning: `Matches saved allergy: ${compatibility.matchingAllergies.join(", ")}.`
                    } : compatibility.status === "unverified" ? {
                        allergyWarning: "Ingredient and allergen data are not both verified."
                    } : {})
                };
            } catch (error) {
                if (isProductNotFound(error)) return item;
                throw error;
            }
        }));
        return { ...cart, items };
    }

    async function allergyBlock(product, context) {
        const savedProfile = await loadNutritionProfile(context.customerId);
        const allergies = customerProfile(savedProfile)?.allergies || [];
        if (!allergies.length) return null;
        const compatibility = allergyCompatibility(product, allergies);
        if (compatibility.status === "matches") {
            return {
                code: "REGISTERED_ALLERGY_MATCH",
                matchingAllergies: compatibility.matchingAllergies,
                warning: `Allergy warning: ${product.name} matches the allergy registered in your profile (${compatibility.matchingAllergies.join(", ")}). I cannot recommend or add it.`
            };
        }
        if (compatibility.status === "unverified") {
            return {
                code: "ALLERGEN_INFORMATION_UNVERIFIED",
                warning: `I cannot recommend or add ${product.name} because ingredient and allergen information is unverified or incomplete for your saved allergy profile.`
            };
        }
        return null;
    }

    async function withAllergyCompatibility(product, context) {
        const allergies = customerProfile(await loadNutritionProfile(context.customerId))?.allergies || [];
        if (!allergies.length) return product;
        const compatibility = allergyCompatibility(product, allergies);
        const allergyWarning = compatibility.status === "matches"
            ? `Matches saved allergy: ${compatibility.matchingAllergies.join(", ")}. Do not recommend or add.`
            : compatibility.status === "unverified"
                ? "Ingredient and allergen data are not both verified; this product is not an allergy-compatible recommendation."
                : "No matching declared allergen was found in verified data. This does not guarantee allergy safety.";
        return { ...product, allergyCompatibility: compatibility.status, allergyWarning };
    }

    async function performCartTool(toolId, args, context) {
        try {
            if (toolId === "getCart") return { cart: await cartForCustomer(context) };
            if (toolId === "addProductToCart") {
                const product = await productService.publicDetail(args.productId);
                const variant = product.variants?.find((entry) => entry.id === args.variantId);
                if (!variant) return { success: false, code: "VARIANT_UNAVAILABLE", message: "That product option is no longer available." };
                const blocked = await allergyBlock(product, context);
                if (blocked) return { success: false, blocked: true, ...blocked };
                const before = await activeCartService.getCart(context.customerId);
                const existing = before.items.find((item) => item.variantId === args.variantId);
                const cart = await activeCartService.addItem(context.customerId, {
                    productId: args.productId,
                    variantId: args.variantId,
                    quantity: args.quantity
                });
                return {
                    success: true,
                    product: { id: product.id, name: product.name },
                    alreadyInCart: Boolean(existing),
                    quantityBefore: existing?.quantity || 0,
                    quantityAdded: args.quantity,
                    quantity: cart.items.find((item) => item.variantId === args.variantId)?.quantity || args.quantity,
                    cart: await cartForCustomer(context)
                };
            }
            if (toolId === "updateCartItem") {
                const before = await activeCartService.getCart(context.customerId);
                const existing = before.items.find((item) => item.itemId === args.itemId);
                if (!existing) return { success: false, code: "CART_ITEM_NOT_FOUND", message: "That cart item was not found." };
                if (args.quantity > existing.quantity) {
                    const product = await productService.publicDetail(existing.productId);
                    const blocked = await allergyBlock(product, context);
                    if (blocked) return { success: false, blocked: true, ...blocked };
                }
                const cart = await activeCartService.updateItem(context.customerId, args.itemId, { quantity: args.quantity });
                return { success: true, itemId: args.itemId, quantity: args.quantity, cart: await cartForCustomer(context) };
            }
            if (toolId === "removeCartItem") {
                const cart = await activeCartService.removeItem(context.customerId, args.itemId);
                return { success: true, removed: true, itemId: args.itemId, cart: await cartForCustomer(context) };
            }
            throw new Error(`Unsupported cart operation: ${toolId}.`);
        } catch (error) {
            if (error instanceof CartError || isProductNotFound(error)) {
                return { success: false, code: error.code, message: error.message };
            }
            throw error;
        }
    }

    const cartActionTools = {
        add: "addProductToCart",
        update: "updateCartItem",
        remove: "removeCartItem",
        view: "getCart"
    };

    const definitions = [
        {
            toolId: "getCustomerOrders", name: "getCustomerOrders", agentId: "order",
            description: "Retrieve the authenticated customer's recent orders. Do not accept a customer ID.",
            inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 10 } }, additionalProperties: false },
            permissionRequirements: ["ai:use", "orders:read:own"],
            execute: async ({ limit = 5 }, context) => {
                const customerId = assertObjectId(context.customerId, "customerId");
                const db = await getDb();
                const orders = await db.collection("orders").find({ buyerId: customerId })
                    .sort({ createdAt: -1 }).limit(Math.min(limit, 10)).toArray();
                return {
                    orders: orders.map((order) => ({
                        id: String(order._id),
                        orderNumber: order.orderNumber,
                        status: order.status,
                        paymentStatus: order.paymentStatus,
                        totalMinor: order.totalMinor,
                        currency: order.checkoutCurrency,
                        createdAt: order.createdAt,
                        deliveryInformation: {
                            status: order.deliveryStatus || order.shippingStatus || "",
                            estimatedDeliveryAt: order.estimatedDeliveryAt || null,
                            deliveredAt: order.deliveredAt || null
                        },
                        items: (order.items || []).map((item) => ({
                            title: item.titleSnapshot,
                            quantity: item.quantity,
                            status: item.status
                        }))
                    }))
                };
            }
        },
        {
            toolId: "getOrderDetails", name: "getOrderDetails", agentId: "order",
            description: "Retrieve details for an order owned by the authenticated customer.",
            inputSchema: ORDER_ID_SCHEMA,
            permissionRequirements: ["ai:use", "orders:read:own"],
            execute: async ({ orderId }, context) => ({
                order: await checkoutService.getCheckout(context.customerId, orderId)
            })
        },
        {
            toolId: "getOrderStatus", name: "getOrderStatus", agentId: "order",
            description: "Check status and payment status for the authenticated customer's order.",
            inputSchema: ORDER_ID_SCHEMA,
            permissionRequirements: ["ai:use", "orders:read:own"],
            execute: async ({ orderId }, context) => ({ order: await checkoutService.getCheckout(context.customerId, orderId) })
        },
        {
            toolId: "getTrackingInformation", name: "getTrackingInformation", agentId: "order",
            description: "Retrieve recorded shipment tracking for an order owned by the authenticated customer.",
            inputSchema: ORDER_ID_SCHEMA,
            permissionRequirements: ["ai:use", "orders:read:own"],
            execute: async ({ orderId }, context) => {
                const customerId = assertObjectId(context.customerId, "customerId");
                const orderObjectId = assertObjectId(orderId, "orderId");
                const db = await getDb();
                const order = await db.collection("orders").findOne({ _id: orderObjectId, buyerId: customerId });
                if (!order) throw Object.assign(new Error("Order was not found."), { status: 404, code: "ORDER_NOT_FOUND" });
                const tracking = order.trackingInformation || order.tracking || await db.collection("order_tracking")
                    .findOne({ orderId: orderObjectId, customerId });
                if (!tracking) return { available: false, message: "No tracking information is recorded for this order." };
                return {
                    available: true,
                    tracking: {
                        orderId: String(order._id),
                        carrier: tracking.carrier || "",
                        trackingNumber: tracking.trackingNumber || "",
                        status: tracking.status || "",
                        events: Array.isArray(tracking.events) ? tracking.events.slice(-20).map((event) => ({
                            status: typeof event.status === "string" ? event.status : "",
                            occurredAt: event.occurredAt || event.createdAt || null,
                            location: typeof event.location === "string" ? event.location.slice(0, 120) : ""
                        })) : [],
                        updatedAt: tracking.updatedAt || null
                    }
                };
            }
        },
        {
            toolId: "searchProducts", name: "searchProducts", agentId: "productSuggestion",
            agentIds: ["allergyAware", "cart"],
            description: "Search the actual public NutriCart catalog by natural-language product terms. For broad or zero-result cart searches, retry concise synonyms or product variations. For a product-specific question, pass only the product name. Optionally filter by explicit ingredient, dietary tags, or verified nutrition.",
            inputSchema: SEARCH_SCHEMA,
            permissionRequirements: ["ai:use", "catalog:read"],
            execute: async (args, context) => {
                const rawQuery = args.query || args.ingredient;
                const query = productLookupQuery(rawQuery);
                let listedItems = [];
                if (!rawQuery || query.length >= 2) {
                    const queries = rawQuery ? productQueryCandidates(query) : [""];
                    for (const candidate of queries) {
                        const listing = await productService.listPublic({
                            ...(candidate ? { q: candidate } : {}),
                            ...(args.categoryId ? { categoryId: args.categoryId } : {}),
                            page: 1,
                            limit: 100
                        });
                        listedItems.push(...(listing.items || []));
                        if (listedItems.length || !rawQuery) break;
                    }
                }
                const uniqueItems = [...new Map(listedItems.map((item) => [item.id, item])).values()];
                const productIds = uniqueItems.map((item) => assertObjectId(item.id, "productId"));
                const db = await getDb();
                const rawProducts = productIds.length
                    ? await db.collection("products").find({ _id: { $in: productIds } }).toArray()
                    : [];
                const rawById = new Map(rawProducts.map((product) => [String(product._id), product]));
                const items = uniqueItems.filter((item) => matchesSearchCriteria(item, rawById.get(item.id), args));
                const profile = await loadNutritionProfile(context.customerId);
                const filtered = filterProductsForProfile(items, profile);
                const resultItems = (await withAvailability(filtered.items.slice(0, args.limit || 8)))
                    .map((item) => ({
                        ...item,
                        allergyCompatibility: customerProfile(profile)?.allergies?.length ? "verified_compatible" : "not_checked"
                    }));
                return {
                    items: resultItems,
                    totalMatches: filtered.items.length,
                    personalization: filtered.personalization
                };
            }
        },
        {
            toolId: "getProductDetails", name: "getProductDetails", agentId: "productSuggestion",
            agentIds: ["allergyAware"],
            description: "Retrieve current public details for a published NutriCart product. Use only a product ID returned by searchProducts; never use a conversation ID or invent a product ID.",
            inputSchema: PRODUCT_ID_SCHEMA,
            permissionRequirements: ["ai:use", "catalog:read"],
            execute: async ({ productId }) => {
                try {
                    const product = await productService.publicDetail(productId);
                    return { product: await withAllergyCompatibility((await withAvailability([product]))[0], context) };
                } catch (error) {
                    if (!isProductNotFound(error)) throw error;
                    return { available: false, message: "Product was not found in the public catalog. Search by its exact name first." };
                }
            }
        },
        {
            toolId: "getProductNutrition", name: "getProductNutrition", agentId: "productSuggestion",
            description: "Retrieve only verified nutrition information for a published product.",
            inputSchema: PRODUCT_ID_SCHEMA,
            permissionRequirements: ["ai:use", "catalog:read"],
            execute: async ({ productId }) => {
                let product;
                try {
                    product = await productService.publicDetail(productId);
                } catch (error) {
                    if (!isProductNotFound(error)) throw error;
                    return { productId, available: false, message: "Product was not found in the public catalog." };
                }
                if (product.nutrition?.verificationStatus !== "verified") {
                    return { productId, available: false, message: "Verified nutrition information is not available for this product." };
                }
                return { productId, available: true, nutrition: product.nutrition };
            }
        },
        {
            toolId: "getCustomerPreferences", name: "getCustomerPreferences", agentId: "productSuggestion",
            agentIds: ["allergyAware"],
            description: "Retrieve saved preferences for the authenticated customer, if present.",
            inputSchema: EMPTY_SCHEMA,
            permissionRequirements: ["ai:use"],
            execute: async (_args, context) => {
                const saved = await loadNutritionProfile(context.customerId);
                const profile = customerProfile(saved);
                const available = Boolean(profile?.profileCompleted || profile?.age || profile?.allergies?.length
                    || profile?.nutritionGoals?.length || profile?.avoidedIngredients?.length);
                return available
                    ? { available: true, displayName: saved.displayName || "", profile }
                    : { available: false, message: "No saved nutrition preferences are available." };
            }
        },
        {
            toolId: "proposeNutritionProfileUpdate", name: "proposeNutritionProfileUpdate", agentId: "productSuggestion",
            description: "Prepare proposed saved nutrition preference changes for explicit customer confirmation. This tool never writes or saves a profile. Only call it when the customer wants a lasting profile change, and ask them to confirm the exact values.",
            inputSchema: PROFILE_UPDATE_SCHEMA,
            permissionRequirements: ["ai:use"],
            execute: async (args) => {
                if (!Object.keys(args).length) return { error: "Specify at least one profile field to change." };
                try {
                    return { proposal: validateNutritionProfileInput(args) };
                } catch (error) {
                    if (!(error instanceof AuthError) || error.code !== "INVALID_NUTRITION_PROFILE") throw error;
                    return { error: error.message };
                }
            }
        },
        {
            toolId: "getNutritionHistory", name: "getNutritionHistory", agentId: "productSuggestion",
            description: "Retrieve nutrition history recorded for the authenticated customer, if present.",
            inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 20 } }, additionalProperties: false },
            permissionRequirements: ["ai:use"],
            execute: async ({ limit = 10 }, context) => {
                const customerId = assertObjectId(context.customerId, "customerId");
                const db = await getDb();
                const history = await db.collection("nutrition_history").find({ customerId })
                    .sort({ createdAt: -1 }).limit(Math.min(limit, 20)).toArray();
                return history.length ? {
                    available: true,
                    history: history.map((entry) => ({
                        occurredAt: entry.occurredAt || entry.createdAt || null,
                        productId: entry.productId ? String(entry.productId) : null,
                        nutrients: Array.isArray(entry.nutrients) ? entry.nutrients.slice(0, 40) : []
                    }))
                } : { available: false, message: "No nutrition history is available." };
            }
        },
        {
            toolId: "recommendProducts", name: "recommendProducts", agentId: "productSuggestion",
            agentIds: ["allergyAware"],
            description: "Recommend matching real catalog products based on the provided query and verified nutrition criteria.",
            inputSchema: {
                ...SEARCH_SCHEMA,
                properties: {
                    ...SEARCH_SCHEMA.properties,
                    productId: { type: "string", minLength: 24, maxLength: 24 }
                }
            },
            permissionRequirements: ["ai:use", "catalog:read"],
            execute: async (args, context) => {
                const definition = definitions.find((entry) => entry.toolId === "searchProducts");
                let categoryId = args.categoryId;
                let basedOnProductId = null;
                let sourceProduct = null;
                if (args.productId) {
                    try {
                        sourceProduct = await productService.publicDetail(args.productId);
                    } catch (error) {
                        if (!isProductNotFound(error)) throw error;
                        return {
                            available: false,
                            message: "Source product was not found in the public catalog. Search by its exact name first.",
                            recommendations: []
                        };
                    }
                    categoryId = sourceProduct.categoryId;
                    basedOnProductId = sourceProduct.id;
                }
                const { productId, ...criteria } = args;
                const result = await definition.execute({ ...criteria, ...(categoryId ? { categoryId } : {}) }, context);
                return {
                    ...(basedOnProductId ? { basedOnProductId } : {}),
                    recommendations: result.items.filter((product) => product.id !== basedOnProductId),
                    personalization: result.personalization,
                    ...(sourceProduct ? {
                        sourceProductAllergyInformation: sourceProduct.allergenStatus
                            || (Array.isArray(sourceProduct.allergens) && sourceProduct.allergens.length ? "unverified" : "incomplete")
                    } : {})
                };
            }
        },
        {
            toolId: "getCart", name: "getCart", agentId: "cart",
            description: "Retrieve the authenticated buyer's current cart, quantities, current prices, availability, and any saved-allergy warnings. Do not accept a buyer ID.",
            inputSchema: EMPTY_SCHEMA,
            permissionRequirements: ["ai:use", "cart:manage:own"],
            execute: async (_args, context) => ({ cart: await cartForCustomer(context) })
        },
        {
            toolId: "addProductToCart", name: "addProductToCart", agentId: "cart",
            description: "Add an actual published product variant to the authenticated buyer's cart. Use IDs returned by searchProducts, check existing cart contents, and never bypass saved-allergy or stock checks.",
            inputSchema: ADD_CART_SCHEMA,
            permissionRequirements: ["ai:use", "cart:manage:own"],
            execute: (args, context) => performCartTool("addProductToCart", args, context)
        },
        {
            toolId: "updateCartItem", name: "updateCartItem", agentId: "cart",
            description: "Set the quantity of an existing item in the authenticated buyer's cart. Use the itemId returned by getCart; increases are rechecked against allergy and stock rules.",
            inputSchema: UPDATE_CART_SCHEMA,
            permissionRequirements: ["ai:use", "cart:manage:own"],
            execute: (args, context) => performCartTool("updateCartItem", args, context)
        },
        {
            toolId: "removeCartItem", name: "removeCartItem", agentId: "cart",
            description: "Remove an item from the authenticated buyer's cart using its itemId from getCart.",
            inputSchema: REMOVE_CART_SCHEMA,
            permissionRequirements: ["ai:use", "cart:manage:own"],
            execute: (args, context) => performCartTool("removeCartItem", args, context)
        }
    ];

    return {
        list() {
            return [...definitions];
        },
        get(toolId) {
            return definitions.find((definition) => definition.toolId === toolId) || null;
        },
        getNutritionProfile: loadNutritionProfile,
        async executeCartAction(action, settings, context) {
            if (!action || typeof action !== "object" || Array.isArray(action)) {
                throw Object.assign(new Error("A cart action is required."), { status: 400, code: "INVALID_CART_ACTION" });
            }
            const toolId = cartActionTools[action.type];
            const definition = definitions.find((entry) => entry.toolId === toolId);
            const agentConfig = settings.agents.cart;
            if (!toolId || !definition || !agentConfig?.enabled || !agentConfig.tools[toolId]) {
                throw Object.assign(new Error("This cart action is unavailable."), { status: 403, code: "CART_ACTION_DISABLED" });
            }
            if (!hasPermissions(definition.permissionRequirements, context.user)) {
                throw Object.assign(new Error("The authenticated buyer cannot manage this cart."), { status: 403, code: "CART_PERMISSION_REQUIRED" });
            }
            const { type: _type, ...input } = action;
            let args;
            try {
                args = validateToolArguments(definition.inputSchema, input);
            } catch (error) {
                throw Object.assign(new Error(error.message), { status: 400, code: "INVALID_CART_ACTION" });
            }
            return definition.execute(args, context);
        },
        async createLangChainTools(agentId, settings, context, results) {
            const agentConfig = settings.agents[agentId];
            if (!agentConfig?.enabled) return [];
            return definitions
                .filter((definition) =>
                    (definition.agentId === agentId || definition.agentIds?.includes(agentId))
                    && agentConfig.tools[definition.toolId]
                    && hasPermissions(definition.permissionRequirements, context.user)
                )
                .map((definition) => tool(async (input) => {
                    const args = validateToolArguments(definition.inputSchema, input);
                    const output = await definition.execute(args, context);
                    results.push({ toolId: definition.toolId, output });
                    return JSON.stringify(output);
                }, {
                    name: definition.name,
                    description: definition.description,
                    schema: definition.inputSchema
                }));
        }
    };
}

function hasPermissions(required, user) {
    const rolePermissions = {
        BUYER: new Set(["ai:use", "catalog:read", "orders:read:own", "cart:manage:own"])
    };
    const explicit = new Set([...(user.permissions || []), ...(user.permissions?.includes("*") ? required : [])]);
    const roleGranted = (user.roles || []).some((role) => required.every((permission) => rolePermissions[role]?.has(permission)));
    return roleGranted || required.every((permission) => explicit.has(permission));
}
