import assert from "node:assert/strict";
import { test } from "node:test";
import { ObjectId } from "mongodb";
import { defaultAISettings } from "../src/features/ai/aiSettingsService.js";
import { createAIToolRegistry } from "../src/features/ai/aiToolRegistry.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

test("nutrition filters use verified values normalized to a serving", async () => {
    const db = createMemoryAuthDatabase();
    const matchingId = new ObjectId();
    const nonMatchingId = new ObjectId();
    const sellerId = new ObjectId();
    await db.collection("products").insertOne({ _id: matchingId, sellerId, slug: "verified-bar", dietaryTags: ["vegetarian"] });
    await db.collection("products").insertOne({ _id: nonMatchingId, sellerId, slug: "unverified-bar" });
    const products = [
        {
            id: String(matchingId), name: "Verified Bar", servingSize: { amount: 50, unit: "g" },
            nutrition: {
                verificationStatus: "verified", measurementBasis: "per_100g",
                nutrients: [
                    { nutrient: "protein", amount: 20, unit: "g" },
                    { nutrient: "total_sugars", amount: 3, unit: "g" },
                    { nutrient: "energy", amount: 300, unit: "kcal" },
                    { nutrient: "dietary_fiber", amount: 7, unit: "g" }
                ]
            }
        },
        {
            id: String(nonMatchingId), name: "Unverified Bar", servingSize: { amount: 50, unit: "g" },
            nutrition: { verificationStatus: "unverified", measurementBasis: "per_100g", nutrients: [] }
        }
    ];
    const registry = createAIToolRegistry({
        getDb: async () => db,
        checkoutService: { getCheckout: async () => null },
        productService: { listPublic: async () => ({ items: products }), publicDetail: async () => null }
    });
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    const results = [];
    const tools = await registry.createLangChainTools(
        "productSuggestion",
        settings,
        { customerId: new ObjectId().toHexString(), user: { roles: ["BUYER"], permissions: [] } },
        results
    );
    const searchProducts = tools.find((entry) => entry.name === "searchProducts");
    const result = JSON.parse(await searchProducts.invoke({
        minProteinGrams: 9,
        maxSugarGrams: 2,
        maxCalories: 200,
        minFiberGrams: 3,
        limit: 5
    }));

    assert.deepEqual(result.items.map((product) => product.id), [String(matchingId)]);
    assert.equal(result.totalMatches, 1);
    await assert.rejects(() => searchProducts.invoke({ customerId: String(new ObjectId()) }));
});

test("tracking and customer-history tools are disabled by default until data sources exist", () => {
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    assert.equal(settings.agents.order.tools.getTrackingInformation, false);
    assert.equal(settings.agents.productSuggestion.tools.getCustomerPreferences, false);
    assert.equal(settings.agents.productSuggestion.tools.getNutritionHistory, false);
    assert.equal(settings.agents.productSuggestion.tools.proposeNutritionProfileUpdate, true);
});

test("allergy profiles only receive verified label matches and exclude allergens or avoided ingredients", async () => {
    const db = createMemoryAuthDatabase();
    const sellerId = new ObjectId();
    const products = [
        { name: "Plain Oat Snack", slug: "plain-oat", ingredients: [{ labelName: "Oats" }], allergens: [], ingredientStatus: "verified", allergenStatus: "verified", netQuantity: { unit: "g" } },
        { name: "Peanut Snack", slug: "peanut", ingredients: [{ labelName: "Roasted peanuts" }], allergens: [], netQuantity: { unit: "g" } },
        { name: "Shared Facility Snack", slug: "shared-facility", ingredients: [{ labelName: "Rice" }], allergens: [{ name: "Other", status: "contains", crossContaminationInfo: "Made on equipment that also handles tree nuts and peanuts" }], netQuantity: { unit: "g" } },
        { name: "Gelatin Snack", slug: "gelatin", ingredients: [{ labelName: "Gelatin" }], allergens: [], netQuantity: { unit: "g" } },
        { name: "Unverified Snack", slug: "unverified", ingredients: [], allergens: null },
        {
            name: "DEMO Synthetic Oat Snack",
            slug: "demo-synthetic",
            ingredients: [],
            ingredientLabel: { entries: [{ name: "demo oat blend" }], source: { provider: "demo_synthetic" } },
            ingredientStatus: "unverified",
            allergens: [],
            allergenLabel: { containsStatements: [], mayContainStatements: [], crossContactWarnings: [], source: { provider: "demo_synthetic" } },
            allergenStatus: "unverified",
            demoData: true,
            netQuantity: { unit: "g" }
        }
    ].map((product) => ({ id: String(new ObjectId()), ...product }));
    for (const product of products) {
        await db.collection("products").insertOne({ _id: new ObjectId(product.id), sellerId, slug: product.slug });
    }
    const registry = createAIToolRegistry({
        getDb: async () => db,
        checkoutService: { getCheckout: async () => null },
        productService: { listPublic: async () => ({ items: products }), publicDetail: async () => null },
        getNutritionProfile: async () => ({
            displayName: "Nutrition Tester",
            nutritionProfile: {
                allergies: ["Peanuts"],
                avoidedIngredients: ["gelatin"],
                foodTypePreferences: "Solid",
                profileCompleted: true
            }
        })
    });
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    const tools = await registry.createLangChainTools(
        "productSuggestion",
        settings,
        { customerId: new ObjectId().toHexString(), user: { roles: ["BUYER"], permissions: [] } },
        []
    );
    const result = JSON.parse(await tools.find((entry) => entry.name === "searchProducts").invoke({ query: "snack" }));

    assert.deepEqual(result.items.map((product) => product.name), ["Plain Oat Snack"]);
    assert.deepEqual(result.personalization, {
        excludedForAllergy: 2,
        excludedForUnverifiedAllergenData: 2,
        excludedForAvoidedIngredients: 1,
        excludedForFoodType: 0,
        syntheticDemoProductCount: 1,
        unverifiedIngredientCount: 0,
        incompleteIngredientCount: 0,
        unverifiedAllergenCount: 0,
        incompleteAllergenCount: 0,
        unverifiedFoodTypeCount: 0,
        unverifiedTextureCount: 0,
        unverifiedTasteCount: 0,
        excludedProducts: [
            {
                productId: products[1].id,
                productName: "Peanut Snack",
                reason: "Available ingredient, allergen, or cross-contact text matches a saved allergy; verify the current package label.",
                matchingAllergies: ["Peanuts"],
                ingredientStatus: "unverified",
                allergenStatus: "incomplete"
            },
            {
                productId: products[2].id,
                productName: "Shared Facility Snack",
                reason: "Available ingredient, allergen, or cross-contact text matches a saved allergy; verify the current package label.",
                matchingAllergies: ["Peanuts"],
                ingredientStatus: "unverified",
                allergenStatus: "unverified"
            },
            {
                productId: products[3].id,
                productName: "Gelatin Snack",
                reason: "Available ingredient names match a saved avoided ingredient.",
                matchingAvoidedIngredients: ["gelatin"]
            },
            {
                productId: products[4].id,
                productName: "Unverified Snack",
                reason: "Ingredient and allergen data are not both verified, so this product cannot be recommended for a customer with a declared allergy.",
                ingredientStatus: "incomplete",
                allergenStatus: "incomplete"
            },
            {
                productId: products[5].id,
                productName: "DEMO Synthetic Oat Snack",
                reason: "Ingredient and allergen data are not both verified, so this product cannot be recommended for a customer with a declared allergy.",
                ingredientStatus: "unverified",
                allergenStatus: "unverified"
            }
        ],
        allergyNotice: "A missing allergen match does not guarantee allergy safety; verify the package label and cross-contact information.",
        demoDataNotice: "Synthetic demo labels are fictional and must not be used for real purchase or allergy-safety decisions."
    });
});

test("profile change tool returns a validated proposal without writing customer data", async () => {
    let databaseCalls = 0;
    const registry = createAIToolRegistry({
        getDb: async () => { databaseCalls += 1; return createMemoryAuthDatabase(); },
        checkoutService: { getCheckout: async () => null },
        productService: { listPublic: async () => ({ items: [] }), publicDetail: async () => null }
    });
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    const tools = await registry.createLangChainTools(
        "productSuggestion",
        settings,
        { customerId: new ObjectId().toHexString(), user: { roles: ["BUYER"], permissions: [] } },
        []
    );
    const propose = tools.find((entry) => entry.name === "proposeNutritionProfileUpdate");
    const result = JSON.parse(await propose.invoke({ nutritionGoals: ["High Protein"], allergies: ["Peanuts"] }));
    const invalid = JSON.parse(await propose.invoke({ nutritionGoals: ["Unsupported goal"] }));

    assert.deepEqual(result, { proposal: { nutritionGoals: ["High Protein"], allergies: ["Peanuts"] } });
    assert.equal(invalid.proposal, undefined);
    assert.match(invalid.error, /nutritionGoals is invalid/);
    assert.equal(databaseCalls, 0);
});

test("product-name ingredient questions search by product name and stale IDs do not fail chat", async () => {
    const db = createMemoryAuthDatabase();
    const productId = new ObjectId();
    await db.collection("products").insertOne({ _id: productId });
    const item = {
        id: String(productId),
        name: "GreenHarvest Bioavailable Pea Protein (1kg) #127",
        ingredientLabel: {
            originalText: "",
            entries: [],
            source: { provider: "seller_provided" }
        },
        ingredientStatus: "incomplete",
        allergens: [],
        allergenStatus: "incomplete"
    };
    let searchedQuery;
    const registry = createAIToolRegistry({
        getDb: async () => db,
        checkoutService: { getCheckout: async () => null },
        productService: {
            listPublic: async (query) => {
                searchedQuery = query.q;
                return { items: [item] };
            },
            publicDetail: async () => {
                throw Object.assign(new Error("Product not found."), { code: "PRODUCT_NOT_FOUND" });
            }
        }
    });
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    const tools = await registry.createLangChainTools(
        "productSuggestion",
        settings,
        { customerId: new ObjectId().toHexString(), user: { roles: ["BUYER"], permissions: [] } },
        []
    );

    const searchResult = JSON.parse(await tools.find((entry) => entry.name === "searchProducts").invoke({
        query: "GreenHarvest Bioavailable Pea Protein (1kg) #127 give me ingredients"
    }));
    const detailsResult = JSON.parse(await tools.find((entry) => entry.name === "getProductDetails").invoke({
        productId: new ObjectId().toHexString()
    }));

    assert.equal(searchedQuery, "GreenHarvest Bioavailable Pea Protein (1kg) #127");
    assert.equal(searchResult.items[0].name, item.name);
    assert.deepEqual(detailsResult, {
        available: false,
        message: "Product was not found in the public catalog. Search by its exact name first."
    });
});

test("cart actions block matching and unverified allergy labels and merge duplicate variants", async () => {
    const db = createMemoryAuthDatabase();
    const buyerId = new ObjectId();
    const sellerId = new ObjectId();
    const sellerUserId = new ObjectId();
    const products = [
        { name: "Peanut Bar", ingredients: [{ labelName: "Roasted peanuts" }], allergens: [{ name: "Peanuts", status: "contains" }], ingredientStatus: "verified", allergenStatus: "verified" },
        { name: "Unverified Bar", ingredients: [], allergens: [], ingredientStatus: "unverified", allergenStatus: "incomplete" },
        { name: "Oat Bar", ingredients: [{ labelName: "Oats" }], allergens: [], ingredientStatus: "verified", allergenStatus: "verified" }
    ].map((product) => ({
        ...product,
        id: String(new ObjectId()),
        variants: [{
            id: String(new ObjectId()),
            name: "Standard",
            sku: `SKU-${new ObjectId().toHexString().slice(-6)}`,
            priceMinor: 1200,
            sellerDiscountMinor: 0,
            listingCurrency: "INR"
        }]
    }));
    await db.collection("users").insertOne({ _id: sellerUserId, status: "active" });
    await db.collection("seller_profiles").insertOne({
        _id: sellerId,
        userId: sellerUserId,
        companyName: "Verified Seller",
        verificationStatus: "approved"
    });
    for (const product of products) {
        const productId = new ObjectId(product.id);
        const variantId = new ObjectId(product.variants[0].id);
        await db.collection("products").insertOne({
            _id: productId,
            sellerId,
            title: product.name,
            slug: product.name.toLowerCase().replace(/\s+/g, "-"),
            status: "published",
            approvalStatus: "approved",
            ingredients: product.ingredients,
            allergens: product.allergens,
            ingredientStatus: product.ingredientStatus,
            allergenStatus: product.allergenStatus,
            images: []
        });
        await db.collection("product_variants").insertOne({
            ...product.variants[0],
            _id: variantId,
            productId,
            sellerId,
            status: "active"
        });
        await db.collection("inventory_batches").insertOne({
            _id: new ObjectId(),
            sellerId,
            variantId,
            lotCode: `LOT-${product.name}`,
            status: "active",
            availableQuantity: 5,
            reservedQuantity: 0
        });
    }
    const productService = {
        listPublic: async () => ({ items: products }),
        publicDetail: async (productId) => products.find((entry) => entry.id === productId)
            || Promise.reject(Object.assign(new Error("Product not found."), { code: "PRODUCT_NOT_FOUND" }))
    };
    const registry = createAIToolRegistry({
        getDb: async () => db,
        checkoutService: { getCheckout: async () => null },
        productService,
        getNutritionProfile: async () => ({ nutritionProfile: { allergies: ["Peanuts"] } })
    });
    const settings = defaultAISettings({ LLM_MODEL: "gemini-test" });
    const context = { customerId: String(buyerId), user: { roles: ["BUYER"], permissions: [] } };

    const peanutBlocked = await registry.executeCartAction({
        type: "add", productId: products[0].id, variantId: products[0].variants[0].id, quantity: 1
    }, settings, context);
    const unverifiedBlocked = await registry.executeCartAction({
        type: "add", productId: products[1].id, variantId: products[1].variants[0].id, quantity: 1
    }, settings, context);
    assert.equal(peanutBlocked.code, "REGISTERED_ALLERGY_MATCH");
    assert.equal(peanutBlocked.blocked, true);
    assert.equal(unverifiedBlocked.code, "ALLERGEN_INFORMATION_UNVERIFIED");
    assert.equal(unverifiedBlocked.blocked, true);

    const add = { type: "add", productId: products[2].id, variantId: products[2].variants[0].id, quantity: 1 };
    assert.equal((await registry.executeCartAction(add, settings, context)).success, true);
    const duplicate = await registry.executeCartAction(add, settings, context);
    assert.equal(duplicate.alreadyInCart, true);
    assert.equal(duplicate.quantityBefore, 1);
    assert.equal(duplicate.quantity, 2);
    assert.equal(duplicate.cart.items.length, 1);

    const itemId = duplicate.cart.items[0].itemId;
    const updated = await registry.executeCartAction({ type: "update", itemId, quantity: 3 }, settings, context);
    assert.equal(updated.cart.items[0].quantity, 3);
    const removed = await registry.executeCartAction({ type: "remove", itemId }, settings, context);
    assert.equal(removed.cart.items.length, 0);
});
