const string = (extra = {}) => ({ bsonType: "string", ...extra });
const objectId = { bsonType: "objectId" };
const date = { bsonType: "date" };
const integer = { bsonType: ["int", "long"], minimum: 0 };
const currency = string({ pattern: "^[A-Z]{3}$" });
const refArray = { bsonType: "array", items: objectId };
const objectArray = { bsonType: "array", items: { bsonType: "object" } };
const productLabelSource = {
    bsonType: "object",
    required: ["provider", "retrievedAt"],
    properties: {
        provider: { enum: ["open_food_facts", "manufacturer", "seller_evidence", "seller_provided", "demo_synthetic"] },
        sourceId: string({ maxLength: 300 }),
        sourceUrl: string({ maxLength: 2000 }),
        license: string({ maxLength: 200 }),
        retrievedAt: date
    }
};

function validator(required, properties) {
    return {
        $jsonSchema: {
            bsonType: "object",
            required,
            properties: {
                _id: objectId,
                createdAt: date,
                updatedAt: date,
                ...properties
            }
        }
    };
}

export const MARKETPLACE_COLLECTION_SCHEMAS = {
    users: validator(["emailNormalized", "passwordHash", "roles", "status", "createdAt"], {
        emailNormalized: string({ minLength: 3, maxLength: 320 }),
        passwordHash: string({ minLength: 20 }),
        roles: { bsonType: "array", minItems: 1, items: { enum: ["BUYER", "SELLER", "STOCKER", "ADMIN"] } },
        permissions: { bsonType: "array", items: string({ minLength: 1, maxLength: 100 }) },
        authVersion: { bsonType: ["int", "long"], minimum: 0 },
        status: { enum: ["active", "pending_verification", "suspended", "closed"] },
        displayName: string(),
        nutritionProfile: {
            bsonType: "object",
            required: ["nutritionGoals", "allergies", "avoidedIngredients", "foodTypePreferences", "texturePreferences", "tastePreferences", "profileCompleted", "updatedAt"],
            properties: {
                age: { bsonType: ["int", "long"], minimum: 1, maximum: 120 },
                nutritionGoals: { bsonType: "array", maxItems: 6, items: { enum: ["Muscle Building", "Weight Management", "High Protein", "Daily Nutrition", "General Wellness", "Other"] } },
                allergies: { bsonType: "array", maxItems: 50, items: string({ minLength: 1, maxLength: 100 }) },
                avoidedIngredients: { bsonType: "array", maxItems: 50, items: string({ minLength: 1, maxLength: 100 }) },
                foodTypePreferences: { bsonType: ["string", "null"], enum: ["Solid", "Liquid", "Both", null] },
                texturePreferences: { bsonType: "array", maxItems: 5, items: { enum: ["Crispy", "Crunchy", "Soft", "Chewy / Biteable", "Smooth"] } },
                tastePreferences: { bsonType: "array", maxItems: 9, items: { enum: ["Sweet", "Salty", "Spicy", "Sour", "Bitter", "Chocolate", "Fruity", "Neutral", "No Preference"] } },
                profileCompleted: { bsonType: "bool" },
                updatedAt: date
            }
        },
        locale: string(),
        countryCode: string({ pattern: "^[A-Z]{2}$" }),
        emailVerifiedAt: date
    }),
    sessions: validator(["userId", "tokenHash", "expiresAt", "createdAt"], {
        userId: objectId,
        tokenHash: string({ minLength: 32 }),
        expiresAt: date,
        active: { bsonType: "bool" },
        usedRefreshTokenHashes: { bsonType: "array", items: { bsonType: "object", required: ["hash", "rotatedAt"], properties: { hash: string({ minLength: 64, maxLength: 64 }), rotatedAt: date } } },
        revocationReason: string(),
        lastSeenAt: date,
        revokedAt: date,
        userAgentHash: string()
    }),
    password_reset_tokens: validator(["userId", "tokenHash", "expiresAt", "createdAt"], {
        userId: objectId,
        tokenHash: string({ minLength: 32 }),
        expiresAt: date,
        usedAt: date
    }),
    seller_profiles: validator(["userId", "companyName", "logo", "businessProfile", "contact", "countryCode", "listingCurrency", "businessTimeZone", "verificationStatus", "createdAt"], {
        userId: objectId,
        companyName: string({ minLength: 1, maxLength: 200 }),
        displayName: string(),
        logo: { bsonType: "object", required: ["storageKey", "contentType", "sizeBytes"], properties: { storageKey: string({ minLength: 1, maxLength: 500 }), contentType: { enum: ["image/png", "image/jpeg", "image/webp"] }, sizeBytes: { bsonType: ["int", "long"], minimum: 1, maximum: 2097152 } } },
        businessProfile: { bsonType: "object", required: ["legalName", "address"], properties: { legalName: string(), registrationNumber: string(), website: string(), address: { bsonType: "object", required: ["countryCode"], properties: { countryCode: string({ pattern: "^[A-Z]{2}$" }), region: string(), locality: string(), postalCode: string(), lines: { bsonType: "array", items: string() } } } } },
        contact: { bsonType: "object", required: ["name", "email", "phone"], properties: { name: string({ minLength: 1, maxLength: 100 }), email: string({ minLength: 3, maxLength: 320 }), phone: string({ minLength: 8, maxLength: 20 }) } },
        countryCode: string({ pattern: "^[A-Z]{2}$" }),
        listingCurrency: currency,
        businessTimeZone: string(),
        fssaiLicenseNumber: string({ minLength: 1, maxLength: 50 }),
        payoutCurrency: currency,
        payoutAccount: { bsonType: "object", properties: { providerAccountRef: string(), maskedAccount: string(), verificationStatus: string(), currency } },
        payoutVerificationHistory: { bsonType: "array", items: { bsonType: "object", required: ["status", "occurredAt"], properties: { status: string(), occurredAt: date, providerReference: string(), reviewedBy: objectId, failureCode: string(), maskedAccount: string() } } },
        verificationStatus: { enum: ["pending", "approved", "rejected", "suspended"] },
        approvedAt: date,
        approvedBy: objectId,
        reviewedAt: date,
        reviewedBy: objectId,
        rejectedAt: date,
        rejectionReason: string({ maxLength: 500 }),
        suspendedAt: date,
        suspendedBy: objectId,
        suspensionReason: string({ maxLength: 500 }),
        returnPolicy: { bsonType: "object" }
    }),
    seller_verification_documents: validator(["sellerId", "documentType", "storageKey", "status", "uploadedBy", "createdAt"], {
        sellerId: objectId,
        documentType: string(),
        storageKey: string(),
        contentType: string(),
        checksum: string(),
        status: { enum: ["pending", "approved", "rejected", "expired"] },
        uploadedBy: objectId,
        reviewedBy: objectId,
        reviewedAt: date,
        rejectionReason: string(),
        expiresAt: date
    }),
    stocker_assignments: validator(["sellerId", "stockerUserId", "status", "permissions", "createdAt"], {
        sellerId: objectId,
        stockerUserId: objectId,
        status: { enum: ["invited", "active", "revoked"] },
        permissions: { bsonType: "array", items: { enum: ["inventory:read", "inventory:update", "batches:manage"] } },
        invitedBy: objectId,
        assignedInventoryIds: refArray,
        revokedAt: date
    }),
    categories: validator(["slug", "name", "status", "createdAt"], {
        seedKey: string(),
        slug: string({ minLength: 1 }),
        name: string({ minLength: 1 }),
        description: string(),
        locale: string(),
        parentCategoryId: objectId,
        status: { enum: ["active", "inactive"] },
        sortOrder: integer
    }),
    products: validator(["sellerId", "categoryId", "slug", "title", "productType", "status", "approvalStatus", "createdAt"], {
        sellerId: objectId,
        categoryId: objectId,
        seedKey: string(),
        slug: string(),
        title: string({ minLength: 1, maxLength: 240 }),
        description: string(),
        brand: string({ minLength: 1, maxLength: 200 }),
        productType: { enum: ["standard", "combo"] },
        status: { enum: ["draft", "pending_approval", "published", "rejected", "archived"] },
        approvalStatus: { enum: ["pending", "approved", "rejected"] },
        ingredients: { bsonType: "array", minItems: 1, items: { bsonType: "object", required: ["ingredientId", "position"], properties: { ingredientId: objectId, position: integer, labelName: string() } } },
        ingredientLabel: {
            bsonType: "object",
            required: ["originalText", "entries", "source"],
            properties: {
                originalText: string({ maxLength: 10000 }),
                entries: {
                    bsonType: "array",
                    items: {
                        bsonType: "object",
                        required: ["name", "normalizedName", "sourceTerm"],
                        properties: {
                            name: string({ minLength: 1, maxLength: 200 }),
                            normalizedName: string({ minLength: 1, maxLength: 200 }),
                            sourceTerm: string({ minLength: 1, maxLength: 500 })
                        }
                    }
                },
                source: productLabelSource,
                evidenceReference: string({ maxLength: 2000 })
            }
        },
        ingredientEvidenceIds: refArray,
        ingredientStatus: { enum: ["verified", "unverified", "incomplete"] },
        allergenStatus: { enum: ["verified", "unverified", "incomplete"] },
        verificationSource: string({ maxLength: 2000 }),
        verifiedAt: date,
        verificationMethod: string({ maxLength: 100 }),
        verificationReviewStatus: { enum: ["not_submitted", "pending", "reviewed", "rejected"] },
        ingredientSeedState: {
            bsonType: "object",
            required: ["status", "attemptedAt"],
            properties: {
                status: { enum: ["failed"] },
                attemptedAt: date,
                errorCode: string({ maxLength: 100 })
            }
        },
        demoData: { bsonType: "bool" },
        netQuantity: { bsonType: "object", required: ["amount", "unit"], properties: { amount: { bsonType: ["int", "long", "double", "decimal"], minimum: 0 }, unit: { enum: ["g", "kg", "ml", "l", "count"] } } },
        servingSize: { bsonType: "object", required: ["amount", "unit"], properties: { amount: { bsonType: ["int", "long", "double", "decimal"], minimum: 0 }, unit: { enum: ["g", "ml", "count"] } } },
        servingsPerPack: { bsonType: ["int", "long", "double", "decimal"], minimum: 0 },
        images: { bsonType: "array", minItems: 1, maxItems: 10, items: { bsonType: "object", required: ["storageKey", "contentType", "altText", "sortOrder"], properties: { storageKey: string({ maxLength: 500 }), contentType: { enum: ["image/png", "image/jpeg", "image/webp"] }, altText: string({ minLength: 1, maxLength: 200 }), sortOrder: integer } } },
        shelfLife: { bsonType: "object", required: ["days"], properties: { days: { bsonType: ["int", "long"], minimum: 1, maximum: 3650 }, afterOpeningDays: { bsonType: ["int", "long"], minimum: 1, maximum: 3650 }, storageInstructions: string({ maxLength: 1000 }) } },
        comboComponents: { bsonType: "array", items: { bsonType: "object", required: ["productVariantId", "quantity"], properties: { productVariantId: objectId, quantity: integer } } },
        locale: string(),
        flavour: { oneOf: [string({ minLength: 1, maxLength: 100 }), { bsonType: "array", items: string({ minLength: 1, maxLength: 100 }) }] },
        isOrganic: { bsonType: "bool" },
        packagingType: string({ minLength: 1, maxLength: 100 }),
        countryOfOrigin: string({ minLength: 2, maxLength: 100 }),
        allergens: { bsonType: "array", items: { bsonType: "object", required: ["name", "status"], properties: { name: string({ minLength: 1, maxLength: 100 }), status: { enum: ["contains", "may_contain"] }, crossContaminationInfo: string({ maxLength: 500 }), sourceTerm: string({ maxLength: 500 }), sourceUrl: string({ maxLength: 2000 }) } } },
        allergenLabel: {
            bsonType: "object",
            required: ["containsStatements", "mayContainStatements", "crossContactWarnings", "source"],
            properties: {
                containsStatements: { bsonType: "array", items: string({ maxLength: 10000 }) },
                mayContainStatements: { bsonType: "array", items: string({ maxLength: 10000 }) },
                crossContactWarnings: { bsonType: "array", items: string({ maxLength: 10000 }) },
                source: productLabelSource,
                evidenceReference: string({ maxLength: 2000 })
            }
        },
        embedding: { bsonType: "array", items: { bsonType: ["double", "int", "long"] } },
        embeddingModel: string(),
        embeddingUpdatedAt: date,
        submittedAt: date,
        approvedAt: date,
        approvedBy: objectId,
        rejectionReason: string(),
        returnPolicySnapshot: { bsonType: "object" }
    }),
    product_image_assets: validator(["productId", "source", "sourceFingerprint", "status", "attempts", "createdAt", "updatedAt"], {
        productId: objectId,
        source: { enum: ["open_food_facts", "unsplash", "pexels", "none"] },
        sourceId: string({ maxLength: 300 }),
        sourceUrl: string({ maxLength: 2000 }),
        sourceFingerprint: string({ pattern: "^[a-f0-9]{64}$" }),
        imageUrl: string({ maxLength: 2000 }),
        storageMode: { enum: ["source_url", "supabase"] },
        path: string({ maxLength: 500 }),
        bucket: string({ maxLength: 100 }),
        contentType: { enum: ["image/jpeg", "image/png", "image/webp"] },
        sizeBytes: { bsonType: ["int", "long"], minimum: 0, maximum: 8388608 },
        checksum: string({ pattern: "^[a-f0-9]{64}$" }),
        altText: string({ maxLength: 200 }),
        matchScore: { bsonType: ["double", "int", "long"], minimum: 0, maximum: 1 },
        attribution: { bsonType: "object", properties: { creator: string(), creatorUrl: string(), sourcePage: string(), license: string() } },
        status: { enum: ["pending", "uploaded", "source_url", "failed", "no_match"] },
        attempts: { bsonType: ["int", "long"], minimum: 0 },
        lastAttemptAt: date,
        uploadedAt: date,
        linkedAt: date,
        storageAlreadyExisted: { bsonType: "bool" },
        errorCode: string(),
        createdAt: date,
        updatedAt: date
    }),
    product_variants: validator(["productId", "sellerId", "sku", "listingCurrency", "priceMinor", "status", "createdAt"], {
        productId: objectId,
        sellerId: objectId,
        sku: string({ minLength: 1, maxLength: 100 }),
        name: string(),
        listingCurrency: currency,
        priceMinor: integer,
        sellerDiscountMinor: integer,
        status: { enum: ["active", "inactive"] },
        attributes: { bsonType: "object" },
        barcode: string()
    }),
    ingredients: validator(["normalizedName", "verificationStatus", "createdAt"], {
        normalizedName: string({ minLength: 1 }),
        displayName: string(),
        aliases: { bsonType: "array", items: string() },
        verificationStatus: { enum: ["unverified", "verified", "rejected"] },
        verifiedBy: objectId,
        verifiedAt: date
    }),
    product_nutrition: validator(["productId", "serving", "facts", "createdAt"], {
        productId: objectId,
        variantId: objectId,
        serving: { bsonType: "object", required: ["quantity", "unit"], properties: { quantity: { bsonType: ["int", "long", "double", "decimal"] }, unit: string() } },
        facts: { bsonType: "object", required: ["energyKcal"], properties: { energyKcal: { bsonType: ["int", "long", "double", "decimal"] }, proteinGrams: { bsonType: ["int", "long", "double", "decimal"] }, carbohydrateGrams: { bsonType: ["int", "long", "double", "decimal"] }, fatGrams: { bsonType: ["int", "long", "double", "decimal"] }, sodiumMilligrams: { bsonType: ["int", "long", "double", "decimal"] } } },
        measurementBasis: { enum: ["per_100g", "per_100ml", "per_serving"] },
        nutrients: { bsonType: "array", minItems: 1, items: { bsonType: "object", required: ["nutrient", "amount", "unit"], properties: { nutrient: string({ minLength: 1, maxLength: 60 }), amount: { bsonType: ["int", "long", "double", "decimal"], minimum: 0 }, unit: string({ minLength: 1, maxLength: 10 }) } } },
        verificationStatus: { enum: ["unverified", "pending", "verified", "rejected"] },
        evidenceIds: refArray,
        history: objectArray,
        source: string(),
        verifiedAt: date,
        verifiedBy: objectId
    }),
    product_label_evidence: validator(["productId", "storageKey", "status", "submittedBy", "createdAt"], {
        productId: objectId,
        variantId: objectId,
        storageKey: string(),
        contentType: string(),
        checksum: string(),
        evidenceType: string(),
        sizeBytes: integer,
        status: { enum: ["pending", "verified", "rejected"] },
        submittedBy: objectId,
        reviewedBy: objectId,
        reviewedAt: date,
        rejectionReason: string()
    }),
    inventory_batches: validator(["sellerId", "variantId", "lotCode", "availableQuantity", "reservedQuantity", "status", "version", "createdAt"], {
        sellerId: objectId,
        variantId: objectId,
        lotCode: string({ minLength: 1 }),
        availableQuantity: integer,
        reservedQuantity: integer,
        receivedQuantity: integer,
        version: { bsonType: ["int", "long"], minimum: 0 },
        expiryDate: date,
        status: { enum: ["active", "depleted", "quarantined", "expired"] },
        createdBy: objectId,
        updatedBy: objectId
    }),
    inventory_reservations: validator(["buyerId", "orderId", "idempotencyKey", "status", "expiresAt", "allocations", "createdAt"], {
        buyerId: objectId,
        orderId: objectId,
        status: { enum: ["active", "confirmed", "released", "expired"] },
        idempotencyKey: string(),
        expiresAt: date,
        releasedAt: date,
        confirmedAt: date,
        allocations: { bsonType: "array", minItems: 1, items: { bsonType: "object", required: ["orderItemId", "sellerId", "variantId", "batchId", "quantity"], properties: { orderItemId: objectId, sellerId: objectId, variantId: objectId, batchId: objectId, quantity: { bsonType: ["int", "long"], minimum: 1 } } } }
    }),
    carts: validator(["buyerId", "items", "updatedAt"], {
        buyerId: objectId,
        items: { bsonType: "array", items: { bsonType: "object", required: ["variantId", "quantity"], properties: {
            itemId: objectId,
            productId: objectId,
            variantId: objectId,
            sellerId: objectId,
            quantity: { bsonType: ["int", "long"], minimum: 1, maximum: 100 },
            snapshotUnitPriceMinor: { bsonType: ["int", "long"], minimum: 0 },
            snapshotCurrency: currency,
            addedAt: date,
            updatedAt: date
        } } },
        currencyPreference: currency,
        version: { bsonType: ["int", "long"], minimum: 0 }
    }),
    orders: validator(["orderNumber", "buyerId", "status", "paymentStatus", "items", "checkoutCurrency", "createdAt"], {
        orderNumber: string(),
        buyerId: objectId,
        idempotencyKey: string(),
        status: { enum: ["pending_payment", "confirmed", "partially_fulfilled", "completed", "cancelled", "partially_cancelled"] },
        paymentStatus: { enum: ["pending", "paid", "partially_refunded", "refunded", "failed"] },
        checkoutCurrency: currency,
        fxQuote: { bsonType: "object", properties: { rate: { bsonType: ["double", "decimal"] }, sourceCurrency: currency, targetCurrency: currency, quotedAt: date, expiresAt: date, provider: string() } },
        fxQuotes: { bsonType: "array", items: { bsonType: "object", required: ["sourceCurrency", "targetCurrency", "rate", "quotedAt", "expiresAt", "provider"], properties: { sourceCurrency: currency, targetCurrency: currency, rate: { bsonType: ["double", "decimal"] }, quotedAt: date, expiresAt: date, provider: string() } } },
        items: { bsonType: "array", minItems: 1, items: { bsonType: "object", required: ["orderItemId", "productId", "variantId", "sellerId", "quantity", "sellerCurrency", "buyerCurrency", "taxCurrency", "itemTotalCurrency", "sellerUnitPriceMinor", "sellerFundedDiscountMinor", "buyerUnitPriceMinor", "platformFundedDiscountMinor", "taxMinor", "itemTotalMinor", "status"], properties: { orderItemId: objectId, productId: objectId, variantId: objectId, sellerId: objectId, quantity: { bsonType: ["int", "long"], minimum: 1 }, sellerCurrency: currency, buyerCurrency: currency, taxCurrency: currency, itemTotalCurrency: currency, sellerUnitPriceMinor: integer, sellerFundedDiscountMinor: integer, buyerUnitPriceMinor: integer, platformFundedDiscountMinor: integer, taxMinor: integer, itemTotalMinor: integer, status: string(), stockAllocations: objectArray, returnRequests: objectArray, titleSnapshot: string(), skuSnapshot: string() } } },
        reservationId: objectId,
        cartVersion: { bsonType: ["int", "long"], minimum: 0 },
        addressSnapshot: { bsonType: "object", required: ["recipientName", "phone", "addressLines", "locality", "countryCode"], properties: { recipientName: string(), phone: string(), addressLines: { bsonType: "array", minItems: 1, maxItems: 3, items: string() }, locality: string(), region: string(), postalCode: string(), countryCode: string({ pattern: "^[A-Z]{2}$" }) } },
        subtotalMinor: integer,
        taxMinor: integer,
        totalMinor: integer,
        paidAt: date,
        cancelledAt: date
    }),
    payment_attempts: validator(["orderId", "attemptNumber", "idempotencyKey", "status", "amountMinor", "currency", "createdAt"], {
        orderId: objectId,
        attemptNumber: { bsonType: ["int", "long"], minimum: 1 },
        idempotencyKey: string(),
        provider: string(),
        providerOrderId: string(),
        providerPaymentId: string(),
        status: { enum: ["created", "pending", "succeeded", "failed", "unknown", "refunded"] },
        amountMinor: integer,
        currency,
        signatureVerifiedAt: date,
        providerEventIds: { bsonType: "array", items: string() },
        failureCode: string(),
        createdAt: date
    }),
    refunds: validator(["orderId", "orderItemId", "paymentAttemptId", "idempotencyKey", "amountMinor", "currency", "status", "createdAt"], {
        orderId: objectId,
        orderItemId: objectId,
        paymentAttemptId: objectId,
        idempotencyKey: string(),
        providerRefundId: string(),
        reason: string(),
        amountMinor: integer,
        currency,
        status: { enum: ["pending", "success", "failed"] },
        confirmedAt: date,
        providerEventIds: { bsonType: "array", items: string() },
        createdAt: date
    }),
    reviews: validator(["buyerId", "sellerId", "productId", "orderItemId", "rating", "status", "createdAt"], {
        buyerId: objectId,
        sellerId: objectId,
        productId: objectId,
        orderItemId: objectId,
        rating: { bsonType: ["int", "long"], minimum: 1, maximum: 5 },
        title: string(),
        body: string(),
        status: { enum: ["pending", "published", "rejected", "removed"] },
        moderatedBy: objectId,
        moderatedAt: date
    }),
    seller_ledger: validator(["sellerId", "entryType", "amountMinor", "currency", "ledgerReference", "idempotencyKey", "createdAt"], {
        sellerId: objectId,
        entryType: { enum: ["commission", "commission_reversal", "platform_fee", "refund_adjustment", "payout", "payout_reversal", "platform_discount"] },
        amountMinor: { bsonType: ["int", "long"] },
        currency,
        orderId: objectId,
        orderItemId: objectId,
        ledgerReference: string(),
        idempotencyKey: string(),
        statementId: objectId,
        payoutId: objectId,
        metadata: { bsonType: "object" }
    }),
    seller_monthly_statements: validator(["sellerId", "billingCycle", "businessTimeZone", "currency", "minimumFeeMinor", "eligibleCommissionMinor", "amountDueMinor", "status", "createdAt"], {
        sellerId: objectId,
        billingCycle: string({ pattern: "^[0-9]{4}-[0-9]{2}$" }),
        businessTimeZone: string(),
        currency,
        minimumFeeMinor: integer,
        eligibleCommissionMinor: integer,
        amountDueMinor: integer,
        status: { enum: ["open", "issued", "partially_paid", "paid", "overdue"] },
        lineItems: objectArray,
        closedAt: date,
        dueAt: date
    }),
    seller_payouts: validator(["sellerId", "batchId", "sourceAmountMinor", "sourceCurrency", "payoutAmountMinor", "payoutCurrency", "conversionFeeMinor", "conversionFeeCurrency", "status", "createdAt"], {
        sellerId: objectId,
        batchId: string(),
        sourceAmountMinor: integer,
        sourceCurrency: currency,
        payoutAmountMinor: integer,
        payoutCurrency: currency,
        exchangeRate: { bsonType: ["double", "decimal"] },
        conversionFeeMinor: integer,
        conversionFeeCurrency: currency,
        providerReference: string(),
        status: { enum: ["pending", "processing", "paid", "failed", "reconciling"] },
        eligibleLedgerReferences: { bsonType: "array", items: string() },
        failureCode: string(),
        reconciledAt: date
    }),
    platform_fee_settings: validator(["scope", "currency", "commissionBasisPoints", "minimumMonthlyFeeMinor", "effectiveFrom", "createdBy", "createdAt"], {
        scope: { enum: ["global", "seller"] },
        sellerId: objectId,
        currency,
        commissionBasisPoints: { bsonType: ["int", "long"], minimum: 0, maximum: 10000 },
        minimumMonthlyFeeMinor: integer,
        effectiveFrom: date,
        effectiveTo: date,
        createdBy: objectId
    }),
    audit_logs: validator(["actorType", "action", "targetType", "targetId", "occurredAt"], {
        actorType: { enum: ["user", "system"] },
        actorId: objectId,
        action: string(),
        targetType: string(),
        targetId: string(),
        occurredAt: date,
        requestId: string(),
        changes: objectArray,
        metadata: { bsonType: "object" }
    }),
    notifications: validator(["userId", "type", "title", "status", "createdAt"], {
        userId: objectId,
        type: string(),
        title: string(),
        body: string(),
        status: { enum: ["unread", "read", "archived"] },
        resourceType: string(),
        resourceId: string(),
        readAt: date
    }),
    app_settings: validator(["key", "value", "createdAt", "updatedAt"], {
        key: string({ minLength: 1, maxLength: 100 }),
        value: { bsonType: "object" }
    }),
    ai_conversations: validator(["customerId", "title", "createdAt", "updatedAt"], {
        customerId: objectId,
        title: string({ minLength: 1, maxLength: 200 }),
        summary: string({ maxLength: 12000 }),
        summaryMessageCount: { bsonType: ["int", "long"], minimum: 0 },
        lastMessageAt: date
    }),
    ai_messages: validator(["conversationId", "customerId", "role", "content", "messageType", "createdAt"], {
        conversationId: objectId,
        customerId: objectId,
        role: { enum: ["user", "assistant"] },
        content: string({ minLength: 1, maxLength: 12000 }),
        messageType: string({ minLength: 1, maxLength: 50 }),
        metadata: { bsonType: "object" }
    })
};

export const MARKETPLACE_COLLECTION_NAMES = Object.keys(MARKETPLACE_COLLECTION_SCHEMAS);
