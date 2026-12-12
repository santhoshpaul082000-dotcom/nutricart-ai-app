const index = (name, key, options = {}) => ({ name, key, ...options });

export const MARKETPLACE_INDEXES = {
    users: [
        index("uq_users_email_normalized", { emailNormalized: 1 }, { unique: true }),
        index("ix_users_status_created", { status: 1, createdAt: -1 })
    ],
    sessions: [
        index("uq_sessions_token_hash", { tokenHash: 1 }, { unique: true }),
        index("ix_sessions_user", { userId: 1 }),
        index("ix_sessions_user_active_expiry", { userId: 1, active: 1, expiresAt: -1 }),
        index("ix_sessions_used_refresh_hash", { "usedRefreshTokenHashes.hash": 1 }),
        index("ttl_sessions_expiry", { expiresAt: 1 }, { expireAfterSeconds: 0 })
    ],
    password_reset_tokens: [
        index("uq_password_reset_token_hash", { tokenHash: 1 }, { unique: true }),
        index("ix_password_reset_user", { userId: 1, expiresAt: 1 }),
        index("ttl_password_reset_expiry", { expiresAt: 1 }, { expireAfterSeconds: 0 })
    ],
    seller_profiles: [
        index("uq_seller_profile_user", { userId: 1 }, { unique: true }),
        index("ix_seller_status_country", { verificationStatus: 1, countryCode: 1, createdAt: -1 })
    ],
    seller_verification_documents: [
        index("ix_seller_verification_status", { sellerId: 1, status: 1, createdAt: -1 }),
        index("uq_seller_document_storage_key", { storageKey: 1 }, { unique: true })
    ],
    stocker_assignments: [
        index("uq_stocker_seller_assignment", { sellerId: 1, stockerUserId: 1 }, { unique: true }),
        index("ix_stocker_user_status", { stockerUserId: 1, status: 1 }),
        index("ix_stocker_seller_status", { sellerId: 1, status: 1, createdAt: -1 })
    ],
    categories: [
        index("uq_categories_slug", { slug: 1 }, { unique: true }),
        index("uq_categories_seed_key", { seedKey: 1 }, { unique: true, sparse: true }),
        index("ix_categories_parent_status", { parentCategoryId: 1, status: 1, sortOrder: 1 })
    ],
    products: [
        index("uq_products_seller_slug", { sellerId: 1, slug: 1 }, { unique: true }),
        index("uq_products_seed_key", { seedKey: 1 }, { unique: true, sparse: true }),
        index("ix_products_public_catalog", { status: 1, approvalStatus: 1, categoryId: 1, createdAt: -1 }),
        index("ix_products_seller_status", { sellerId: 1, status: 1, updatedAt: -1 }),
        index("ix_products_seller_category_updated", { sellerId: 1, categoryId: 1, updatedAt: -1 }),
        index("ix_products_seller_brand_updated", { sellerId: 1, brand: 1, updatedAt: -1 }),
        index("ix_products_seller_title", { sellerId: 1, title: 1 }),
        index("ix_products_pending_review", { approvalStatus: 1, submittedAt: 1 })
    ],
    product_image_assets: [
        index("uq_product_image_source_fingerprint", { productId: 1, sourceFingerprint: 1 }, { unique: true }),
        index("ix_product_image_seed_status", { status: 1, updatedAt: 1 }),
        index("ix_product_image_product_status", { productId: 1, status: 1, updatedAt: -1 })
    ],
    product_variants: [
        index("uq_variant_seller_sku", { sellerId: 1, sku: 1 }, { unique: true }),
        index("ix_variants_product_status", { productId: 1, status: 1 })
    ],
    ingredients: [
        index("uq_ingredient_normalized_name", { normalizedName: 1 }, { unique: true }),
        index("ix_ingredients_verification", { verificationStatus: 1, normalizedName: 1 })
    ],
    product_nutrition: [
        index("uq_nutrition_product_level", { productId: 1 }, { unique: true, partialFilterExpression: { variantId: null } }),
        index("uq_nutrition_variant_level", { variantId: 1 }, { unique: true, partialFilterExpression: { variantId: { $type: "objectId" } } })
    ],
    product_label_evidence: [
        index("ix_label_evidence_review_queue", { status: 1, createdAt: 1 }),
        index("ix_label_evidence_product", { productId: 1, status: 1 }),
        index("uq_label_evidence_storage_key", { storageKey: 1 }, { unique: true })
    ],
    inventory_batches: [
        index("uq_inventory_batch_lot", { sellerId: 1, variantId: 1, lotCode: 1 }, { unique: true }),
        index("ix_inventory_available_fifo", { variantId: 1, status: 1, expiryDate: 1, createdAt: 1 }),
        index("ix_inventory_seller_variant", { sellerId: 1, variantId: 1, status: 1 })
    ],
    inventory_reservations: [
        index("uq_inventory_reservation_idempotency", { idempotencyKey: 1 }, { unique: true }),
        index("ix_reservation_order_status", { orderId: 1, status: 1 }),
        index("ix_reservation_expiry_queue", { status: 1, expiresAt: 1 })
    ],
    carts: [
        index("uq_cart_buyer", { buyerId: 1 }, { unique: true }),
        index("ix_cart_updated", { updatedAt: -1 })
    ],
    orders: [
        index("uq_order_number", { orderNumber: 1 }, { unique: true }),
        index("uq_order_buyer_idempotency", { buyerId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } }),
        index("ix_orders_buyer_created", { buyerId: 1, createdAt: -1 }),
        index("ix_orders_seller_items", { "items.sellerId": 1, "items.status": 1, createdAt: -1 }),
        index("ix_orders_payment_status", { paymentStatus: 1, updatedAt: -1 })
    ],
    payment_attempts: [
        index("uq_payment_attempt_number", { orderId: 1, attemptNumber: 1 }, { unique: true }),
        index("uq_payment_attempt_idempotency", { idempotencyKey: 1 }, { unique: true }),
        index("uq_payment_provider_id", { providerPaymentId: 1 }, { unique: true, sparse: true }),
        index("ix_payment_attempt_order_status", { orderId: 1, status: 1, createdAt: -1 })
    ],
    refunds: [
        index("uq_refund_idempotency", { idempotencyKey: 1 }, { unique: true }),
        index("uq_provider_refund_id", { providerRefundId: 1 }, { unique: true, sparse: true }),
        index("ix_refunds_item_status", { orderId: 1, orderItemId: 1, status: 1 })
    ],
    reviews: [
        index("uq_review_order_item", { buyerId: 1, orderItemId: 1 }, { unique: true }),
        index("ix_reviews_product_status_created", { productId: 1, status: 1, createdAt: -1 }),
        index("ix_reviews_seller_status", { sellerId: 1, status: 1, createdAt: -1 })
    ],
    seller_ledger: [
        index("uq_ledger_reference", { ledgerReference: 1 }, { unique: true }),
        index("uq_ledger_idempotency", { idempotencyKey: 1 }, { unique: true }),
        index("ix_ledger_seller_created", { sellerId: 1, createdAt: -1 }),
        index("ix_ledger_order_item", { orderId: 1, orderItemId: 1 })
    ],
    seller_monthly_statements: [
        index("uq_seller_billing_cycle", { sellerId: 1, billingCycle: 1 }, { unique: true }),
        index("ix_statement_status_due", { status: 1, dueAt: 1 })
    ],
    seller_payouts: [
        index("uq_payout_batch", { sellerId: 1, batchId: 1 }, { unique: true }),
        index("uq_payout_provider_reference", { providerReference: 1 }, { unique: true, sparse: true }),
        index("ix_payout_seller_status", { sellerId: 1, status: 1, createdAt: -1 })
    ],
    platform_fee_settings: [
        index("uq_fee_setting_version", { scope: 1, sellerId: 1, currency: 1, effectiveFrom: 1 }, { unique: true }),
        index("ix_fee_settings_effective", { scope: 1, currency: 1, effectiveFrom: -1 })
    ],
    audit_logs: [
        index("ix_audit_target_time", { targetType: 1, targetId: 1, occurredAt: -1 }),
        index("ix_audit_actor_time", { actorId: 1, occurredAt: -1 }),
        index("ix_audit_action_time", { action: 1, occurredAt: -1 })
    ],
    notifications: [
        index("ix_notifications_user_status", { userId: 1, status: 1, createdAt: -1 }),
        index("ix_notifications_user_resource", { userId: 1, resourceType: 1, resourceId: 1 })
    ],
    app_settings: [
        index("uq_app_settings_key", { key: 1 }, { unique: true })
    ],
    ai_conversations: [
        index("ix_ai_conversations_customer_updated", { customerId: 1, updatedAt: -1, _id: -1 })
    ],
    ai_messages: [
        index("ix_ai_messages_conversation_created", { customerId: 1, conversationId: 1, createdAt: 1, _id: 1 })
    ]
};
