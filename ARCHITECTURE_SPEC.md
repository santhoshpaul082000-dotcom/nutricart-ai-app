# NutriCart-AI Consolidated Architecture Specification

**Status:** Stages 7.1–7.5 are implemented: frontend setup, MongoDB foundation, authentication/RBAC, seller onboarding/management, and seller/Stocker inventory batch management. Later implementation stages require user approval. Seller and inventory API behavior is documented in `backend-rag-bot/docs/seller-management.md` and `backend-rag-bot/docs/inventory-management.md`.

## 1. Product Scope

NutriCart-AI is a global multi-vendor marketplace from day one. Sellers worldwide may register, subject to country verification and payment-provider availability. V1 includes buyers, sellers, stockers, admins, product catalog, ingredients/nutrition/evidence review, inventory batches, one-order checkout, item-level order/return/refund workflows, seller fees and payouts, and an AI shopping assistant. Shipping and logistics are deferred.

## 2. System Architecture

- **Frontend:** React 19, Vite, JavaScript/JSX, Tailwind CSS 4 only. React Router, TanStack Query, and Vitest/Testing Library are installed. Shared API client, role layouts, Seller/Stocker inventory dashboards, and the buyer catalog/cart UI are implemented. The frontend still has no login UI; protected API actions require a valid session cookie.
- **Backend:** Node.js, Express 5, JavaScript ES modules. Use versioned `/api/v1` routes, controllers for HTTP concerns, services for business workflows, and repository/data-access modules for MongoDB operations.
- **Database:** MongoDB official driver. Marketplace collections live in `nutricart_marketplace` by default, separate from existing `rag_db.rag_collection`. Stage 7.2 provides validators, indexes, and explicit init/seed commands; no live initialization has been run. Use transactions/conditional atomic updates for checkout and ledger operations on a replica set or sharded deployment.
- **Payments:** Razorpay Standard Checkout for cards and UPI only for supported country/currency/account configurations. Backend creates provider orders, verifies signatures, and treats verified webhooks/provider status as authoritative.
- **AI:** Preserve existing Gemini/LangChain RAG implementation and its `GET /` and `POST /api/ask` endpoints. Product-aware AI is a separate capability.

## 3. Identity, Sessions, and Authorization

Use short-lived HS256 JWT access tokens backed by active MongoDB session records, hashed opaque rotating refresh tokens in Secure, HttpOnly cookies, Argon2id password hashes, CSRF cookie/header checks, and endpoint-level backend authorization. Use RFC 9457-style API errors and `X-Request-ID`.

Roles are `BUYER`, `SELLER`, `STOCKER`, and `ADMIN`. Apply RBAC with ownership and assignment scope on every protected operation. Frontend route guards are for navigation UX only; the backend is authoritative. Sellers invite Stockers; Stockers set their own credentials. Sellers revoke company assignments, while Admin can monitor all Stocker accounts and assignments.

## 4. Seller and Catalog Lifecycle

Seller profiles require a company name, seller-scoped logo storage reference, business profile, contact name/email/phone, country, listing currency, and business timezone. Seller verification is reviewed by an Admin with explicit permission and audited. API statuses are `PENDING`, `APPROVED`, `REJECTED`, and `SUSPENDED`; seller and Stocker resource access requires an approved seller. Failed bank-account verification disables payouts; bank details must be reverified when changed, and verification history is retained.

Every new product requires Admin approval in V1. Seller submissions are `pending_approval` and hidden from buyers until approved. Rejections include a reason and can be corrected/resubmitted. Admin reviews product content, ingredients, nutrition facts, and ingredient-label evidence. Products must meet required data/evidence rules before publication. Sellers can only edit their own company/catalog data.

## 5. Orders, Inventory, and Returns

- A checkout creates **one parent order** containing product line items from multiple sellers; there are no seller suborder records. Each item retains seller ownership and item-level state/financial references. Seller-facing queries return only that seller's lines and permitted order details.
- Payment success automatically confirms the order. There is no Seller Accept action. A seller may reject only their own items before processing starts and must provide a reason.
- Buyers may cancel only their own eligible items before the relevant seller's processing starts. Rejection/cancellation affects the relevant items, not unrelated sellers' items.
- Checkout creates a 15-minute configurable inventory reservation before payment starts. Reserve all items atomically; verified payment confirms it. Failure, cancellation, or expiry releases stock. If a late payment succeeds and stock cannot be reacquired, record the payment and initiate a refund. Never permit negative stock or duplicate deductions.
- Payment retries remain under the same parent order. Reacquire expired inventory before a new attempt. Reconcile an unknown provider outcome before retrying; use per-attempt idempotency.
- Returns are item-level. Buyer submits reason and description; seller manually approves or rejects, with a mandatory rejection reason. Admin can resolve disputes. Seller policy applies subject to applicable consumer rights. Seller approval begins the return process, not the refund. After receipt and inspection, NutriCart initiates the provider refund. Restock only after inspection. Refunds may be partial and remain pending until provider confirmation.
- Parent order status is derived from payment state and item states; partial rejection, cancellation, return, or refund must not incorrectly cancel unrelated items.

## 6. Currency, Fees, and Seller Payouts

Global multi-currency support is part of V1. During registration each seller selects one supported business currency. It is the currency for listing prices, commission calculations, monthly minimum-fee comparison, and seller billing statements. Buyer checkout currency and seller payout currency are separate. Checkout conversion uses a recorded, locked quote. All amounts use integer minor units with explicit ISO currency; no floating-point money arithmetic.

Commission base is product value less seller-funded discounts and eligible refunds/cancellations/rejections. Taxes are excluded. Platform-funded discounts are separately recorded and do not reduce the seller commission base. Commission uses configured basis points, round-half-up at order-line level, and adjustments are applied once with idempotency and auditable ledger references.

Monthly platform fee per seller is `MAX(minimum monthly fee, eligible monthly commission)`, recorded once per seller cycle. Billing follows each seller's registered business timezone/local calendar month; timestamps are stored in UTC. Statements are seller-specific; unpaid fees carry forward; fee changes take effect next local cycle. Sellers are responsible for product taxes; V1 has no tax calculation/remittance service, though a simple demo tax field may be shown.

Seller payouts are batched weekly, independently of monthly statements. Release only eligible item balances after delivery and the applicable return window; hold amounts affected by pending refunds or disputes. Convert from seller business currency to verified payout currency at payout execution using the provider-supported rate. Record source/payout amounts, rate, fee, provider reference, and reconciliation state; conversion charges are deducted from seller payout. Unknown payout outcomes require reconciliation before retry. Use only verified, supported provider routes; never promise an unsupported country/currency payout.

## 7. Proposed API and Frontend Integration

Marketplace APIs currently use the `/api` namespace in this checkout. Authentication endpoints are documented in `backend-rag-bot/docs/authentication.md`; seller onboarding, review, dashboard, and Stocker assignment endpoints are documented in `backend-rag-bot/docs/seller-management.md`; inventory endpoints are documented in `backend-rag-bot/docs/inventory-management.md`; cart routes and price/inventory behavior are documented in `backend-rag-bot/docs/cart-management.md`. Cart, authentication, catalog, seller, and inventory features are implemented. Checkout, orders, reviews, payments, and product-aware shopping AI remain proposed. Preserve existing `/` health and `/api/ask` RAG routes during future changes.

The frontend has a shared API client for base URL, `credentials: include`, CSRF header, JSON/FormData, timeout/cancellation, request IDs, and normalized errors. Feature API modules (auth, catalog, cart, checkout, inventory, orders, reviews, AI) use that client. TanStack Query owns remote data/cache; React local state owns transient UI; auth context owns session/user state. Clear user-scoped query data on logout/session expiry. Do not store session secrets in localStorage.

Public catalog routes serve approved product lists/details and categories. The buyer area adds product browsing/details and a cart; cart operations require buyer authentication server-side. Seller, stocker, and admin areas use role layouts. Frontend guards only improve UX; backend authorization is mandatory.

## 8. Tax, Provider, and Operational Boundaries

Tax handling for demo V1 is seller-managed: NutriCart does not calculate/remit seller product taxes and has no external or country-specific tax engine. Razorpay is used only for configurations it supports. Razorpay Route currently documents INR-only transfers; provider support for seller country, business currency, payout currency, weekly batching, settlement holds, and account verification must be confirmed before promising a particular seller payout route. Global registration does not guarantee activation or payout availability.

## 9. AI Shopping

Keep general RAG isolated and functional. Public general questions use existing `POST /api/ask`. Product recommendations use a separate product-aware API. Personalized recommendations require buyer authentication; cart/order actions require an authenticated buyer and ownership checks. Resolve product details, price, availability, and order state from authoritative services, never model text. Do not pass private records to the public RAG endpoint.

## 10. Quality and Security

Use strict server-side validation, deny-by-default authorization, seller ownership/Stocker assignment filters, CSRF protection, exact-origin credentialed CORS, rate limits, safe errors, and audited Admin/financial actions. Payment webhooks require raw-body signature validation, event deduplication, idempotent processing, and reconciliation. Keep account/session/payment secrets and full bank details out of browser storage and logs.

Testing covers API client behavior, sessions, seller/Stocker authorization, catalog, inventory, cart ownership, currency totals, price acknowledgment, inventory availability, and RAG regression behavior. Continue testing order/payment/inventory invariants, seller item scoping, return/refund idempotency, and AI integration in their implementation stages. Use mocked APIs for frontend tests and isolated backend/payment-sandbox environments for end-to-end verification.

## 11. Launch Prerequisites (Not New Architecture Decisions)

- Confirm the actual Razorpay country/currency, seller verification, payout, weekly settlement, and refund capabilities for NutriCart's account; configure only supported routes.
- Configure the supported business-currency list and seller-country verification requirements used at registration.
- Confirm the MongoDB deployment supports the transaction strategy required for checkout and financial ledger workflows.
- Define product evidence requirements and seller return policies as operational configuration; respect applicable consumer rights.

No unresolved architecture decision is recorded in this specification beyond these provider/configuration confirmations. Stages 7.1 through 7.6 are implemented. Marketplace validator/index changes from Stages 7.2 and 7.4–7.6 still require the scheduled marketplace initialization process before deployment; no database initialization or migration has been run here. Wait for user approval before Stage 7.7.
