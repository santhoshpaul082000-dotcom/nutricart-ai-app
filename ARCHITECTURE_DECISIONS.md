# NutriCart-AI Architecture Decision Record

This file is the durable record for Stage 6.5 decisions. Keep it updated after each user approval. Mark proposals as pending until explicitly approved; do not silently change finalized decisions. This record describes intended architecture, not necessarily implemented behavior.

## Implementation Progress

- Stage 7.1 frontend setup is implemented.
- Stage 7.2 MongoDB schemas, indexes, explicit initialization, and catalog seed tooling are implemented. No database initialization or seeding has been run against a configured database.
- Stage 7.3 authentication, sessions, and RBAC are implemented.
- Stage 7.4 seller onboarding, verification, dashboard summaries, and Stocker assignments are implemented. Database validator/index changes remain unapplied until an explicit `npm run db:init`.
- Stage 7.5 seller and Stocker inventory batch management is implemented, including scoped APIs, audited versioned quantity/status updates, and role-specific dashboards. The inventory validator change requires a separately scheduled marketplace `npm run db:init`; no database operation was run.
- Stage 7.6 buyer cart management is implemented using the existing cart collection and unique buyer index. The validator now permits item IDs, product/seller references, price snapshots, and a cart version. Cart endpoints are authenticated/CSRF-protected; no database initialization or migration was run.

## Project Baseline

- Global multi-vendor marketplace from day one. Sellers worldwide may register, subject to country verification and payment-provider availability.
- Frontend: React 19, Vite, JavaScript/JSX, Tailwind CSS 4 only. Backend: Node.js, Express 5, JavaScript ES modules, MongoDB official driver.
- API namespace: `/api/v1`; errors follow RFC 9457 style; responses carry `X-Request-ID`.
- Preserve the existing general RAG API (`GET /`, `POST /api/ask`) and Gemini/LangChain implementation. Add product-aware AI separately. General questions may be public; personalized recommendations require login; cart/order actions require an authenticated buyer. AI output is never authoritative for price, stock, or order status.
- Frontend architecture uses React Router, TanStack Query, a shared API client, and feature modules. Tailwind CSS 4 is the only styling framework. The approved router, query, and testing packages were installed in `frontend-rag-bot/` for Stage 7.1; this does not implement authentication or marketplace behavior.
- Authentication design: short-lived HS256 JWT access tokens backed by active MongoDB sessions, hashed opaque rotating refresh tokens in Secure, HttpOnly cookies; Argon2id password hashes; CSRF cookie/header; backend-enforced RBAC plus ownership/assignment checks. Frontend guards are UX only.
- Roles: `BUYER`, `SELLER`, `STOCKER`, `ADMIN`. Sellers invite Stockers; Stockers set their own credentials. Seller assignments can be revoked without disabling a Stocker’s entire account. Stockers operate only on assigned inventory and permissions; Admin can monitor accounts and assignments.

## Finalized Decisions

### 6.5.9 — Seller-managed Stocker onboarding

Sellers invite Stockers to their company. Stockers set their own credentials. Sellers can add or deactivate company assignments, not globally disable a person’s account. Stockers can manage only assigned inventory and granted actions. Admin can monitor all Stocker accounts and assignments.

### 6.5.10 — Product approval

Every new product requires Admin approval in V1. Seller submission sets `pending_approval`; the product remains hidden from buyers. Admin reviews product details, ingredients, nutrition, and label evidence. Approval publishes the product; rejection includes a reason and allows correction/resubmission. `auto_publish` may be configurable in a future phase.

### 6.5.11 — Seller rejection of order items

A seller may reject only their own items before fulfillment processing starts; a reason is required. Rejection records item-level state, releases that item’s reserved stock, creates an idempotent partial-refund operation, and notifies the buyer. Refund status is asynchronous (`pending`, `success`, `failed`) and success requires verified provider confirmation. Parent order status reflects remaining sellers/items.

### 6.5.12 — Buyer cancellation

Buyers may cancel only their own eligible items before the relevant seller’s fulfillment begins. The backend atomically checks eligibility, records cancellation, releases reserved stock, and creates an idempotent partial refund. After fulfillment begins, the return policy applies. Parent order state is derived from its items and fulfillment states.

### 6.5.13 — Item-level returns and refunds

Returns apply to individual items under the seller’s published policy, subject to applicable consumer protection rights. Admin handles disputes and exceptions. Returned stock is eligible for restocking only after receipt and inspection. Refunds follow asynchronous provider confirmation. Only the affected seller settlement is held where the payment configuration supports it.

### 6.5.14 — Return-shipping responsibility

Seller policy states who arranges and pays for return shipment and is shown before purchase. NutriCart records return/tracking status, receipt, and inspection outcome; Admin may intervene in disputes. Logistics execution is deferred to a later phase.

### 6.5.15 — Seller settlement and commission

- Monthly platform fee per seller billing cycle is `MAX(minimum monthly fee, eligible monthly commission)`; the minimum is not added on top.
- Commission base is product value less seller-funded discounts and eligible refunds/cancellations/rejections. Exclude GST/other taxes and shipping charges. Platform-funded discounts are recorded separately and do not reduce the seller’s commission base.
- Reverse commission proportionally for eligible refunds; post every refund/adjustment once using idempotency and unique ledger references. Keep an auditable seller ledger.
- Store monetary values as integer minor units with an explicit currency. Calculate commission in basis points; use round-half-up at the order-line level, then aggregate rounded ledger entries. Never use floating-point money arithmetic.
- Payout eligibility requires delivery confirmation, completion of the applicable return window, and accounting for relevant refunds, cancellations, and disputes.

### 6.5.16–6.5.17 — Seller billing cycle

Each seller has a local calendar-month billing cycle based on the registered business timezone. Store timestamps in UTC. Generate a separate seller statement each cycle; carry unpaid fees forward. Admin fee/commission changes take effect from the seller’s next local billing cycle.

### 6.5.18 — Seller-wise weekly payout batching

Weekly payout batches are independent of monthly statements and are seller-specific. Include only eligible item-level balances; hold amounts affected by pending refunds or disputes. Use the seller’s registered business timezone for cutoffs. Record provider reference, amount, batch ID, reconciliation status, and auditable ledger entries. Verify Razorpay account capability before promising weekly settlement dates; the internal batch remains separate from provider settlement timing.

### 6.5.19 — Payout failure and reconciliation

Retain failed payout records and the eligible seller balance; record provider reference/error and notify Seller and Admin. Retry only after resolving the cause, with idempotency. Treat unknown outcomes as pending reconciliation, not confirmed failure; reconcile with the provider before retrying to avoid duplicate payouts.

### 6.5.20 — Seller bank verification

Verify seller bank accounts before enabling payouts. Account-holder name must match the registered business or an approved legal representative. Re-verify changed details; failed verification keeps payouts disabled. Keep verification history for Admin audit. Prefer provider references and masked details; restrict and protect any retained full account data.

### 6.5.21 — Razorpay payment methods

V1 buyer checkout uses Razorpay Standard Checkout for credit/debit cards and UPI, subject to provider availability. Backend creates Razorpay orders and verifies payment signatures; webhooks confirm payment state; idempotency prevents duplicate processing. Test and live environments use their corresponding provider credentials. Test UPI Intent/QR separately on live devices before launch.

### 6.5.22–6.5.24 — Global multi-currency V1

Multi-currency architecture is required from V1; this is not India-only. Seller listing currency, buyer checkout currency, and seller payout currency are distinct. Conversion occurs at checkout and the exchange-rate quote is recorded and locked. Razorpay is used only for supported country/currency combinations. Keep currency conversion records separate from seller commission calculations. A seller may register globally but may transact/payout only where verification and provider capabilities allow.

### 6.5.23 — Global seller registration

Sellers worldwide may register, subject to country-specific verification and payment-provider availability.

### 6.5.25 — Demo V1 tax model

Sellers are responsible for product taxes. NutriCart does not calculate or remit seller product taxes. A simple configurable tax field may be shown for demonstration purposes. No external tax API or country-specific tax engine is included. Revisit tax compliance if the marketplace becomes commercial.

### 6.5.26 — Inventory reservation timing

**Finalized for demo V1:** Atomically reserve all cart items when checkout creates the pending order, before payment starts. Reservation expiry is 15 minutes and configurable. Confirm reservation after verified payment success; release stock on payment failure, cancellation, or expiry. If payment succeeds after expiry and stock cannot be reacquired, record the payment and initiate a refund. Backend atomic operations and idempotency must prevent overselling and duplicate stock deductions.

## Decisions 6.5.27–6.5.28

### 6.5.27 — Payment failure and retry handling

**Finalized:** Retries use the same parent order and create a new payment attempt. If the reservation expired, atomically reacquire all required stock before starting the attempt. A verified successful payment confirms the order. For an unknown payment outcome, reconcile the prior provider attempt before retrying; do not create another attempt while the first could still succeed. Use per-attempt idempotency and ignore duplicate callbacks safely. If stock cannot be reacquired, do not start another payment attempt.

### 6.5.28 — Manual seller confirmation for returns and refunds

**Finalized for demo V1:** The buyer submits a return/refund request with a reason and description. The seller manually reviews it and approves or rejects it; rejection requires a reason. Approval starts the return process but does not complete a refund. After the returned product is received and verified, NutriCart initiates the provider refund. The buyer can track refund status; partial refunds are supported where applicable. Admin can review disputes and intervene. No automatic seller approval.

### 6.5.29 — Seller billing currency

**Finalized for demo V1:** Each seller selects one supported business currency during registration. It is used for product listing prices, commission calculations, monthly minimum platform fee comparisons, and seller billing statements. Buyer checkout currency and seller payout currency remain separate.

### 6.5.30 — Seller payout currency conversion

**Finalized:** Convert eligible seller balances when weekly payouts are processed, using the payment provider's supported exchange rate. Record the source amount/currency, payout amount/currency, executed rate, conversion fee, and provider reference. Deduct conversion charges from the seller payout. Use only supported payment and payout routes. The buyer checkout FX quote remains separately locked at checkout.

## Maintenance

After each decision, update its status and agreed wording here. Preserve earlier finalized decisions unless the user explicitly reopens them. Keep shipping/logistics out of current architecture discussions except to note that they are deferred.
