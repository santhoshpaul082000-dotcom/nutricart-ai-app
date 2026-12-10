# MongoDB Marketplace Foundation

Marketplace data is stored in the `nutricart_marketplace` database by default. The existing `rag_db.rag_collection` and Atlas `vector_index` remain dedicated to public RAG retrieval. `MARKETPLACE_DB_NAME` can override only the marketplace database name.

The source of truth for MongoDB JSON Schema validators is `src/database/schemas.js`; index definitions are in `src/database/indexes.js`. Run `npm run db:init` explicitly to create/update marketplace collection validators and idempotent indexes. It is not part of RAG ingestion and is not run automatically by the HTTP server. The command targets the configured marketplace database, so verify the target environment before running it.

## Collections and relationships

| Collection | Key fields and references |
| --- | --- |
| `users` | Normalized email, password hash, role array, account status, country and locale. Roles: `BUYER`, `SELLER`, `STOCKER`, `ADMIN`. |
| `sessions` | `userId` → users, hashed opaque token, expiry, revocation/last-seen timestamps. Never store cookie secrets. |
| `password_reset_tokens` | `userId` → users, hashed one-use token, expiry and used timestamp. |
| `seller_profiles` | Unique `userId` → users, required company name and logo storage reference, business profile, country, listing currency, business timezone, verification and return-policy data; payout account stores provider reference, payout currency, masked details, and verification history only. |
| `seller_verification_documents` | `sellerId` → seller profile, private storage key/checksum, document type, reviewer/status history. File bytes stay in object storage. |
| `stocker_assignments` | `sellerId`, `stockerUserId` → profile/user, status, permissions and optional inventory scope. Authorization must query by both seller and active assignment. |
| `categories` | Name, unique slug, optional parent category and active state. `seedKey` supports repeatable seeds. |
| `products` | `sellerId`, `categoryId`, title/locale, standard/combo type, ingredients as ordered ingredient references, approval and publication status. Combo products reference component variants and quantities. Optional product embedding/model metadata is reserved for product-aware search; generate it only for approved public content. |
| `product_variants` | `productId`, `sellerId`, seller-unique SKU, attributes, listing currency and integer minor-unit price/discount values. |
| `ingredients` | Normalized unique name, aliases and verification state/reviewer. |
| `product_nutrition` | Product and optional variant reference, serving unit, typed nutrition facts and verification metadata. |
| `product_label_evidence` | Product/variant reference, external storage key/checksum, verification state and Admin review metadata. |
| `inventory_batches` | Seller and variant references, lot/expiry, received/available/reserved quantities, status and optimistic `version`. Use conditional atomic updates; never decrement below zero. |
| `inventory_reservations` | Order reference, idempotency key, expiry/state and batch-level allocations. Expired records are retained for audit and release processing. |
| `carts` | Unique buyer reference and variant/quantity lines. Checkout must re-read authoritative prices and stock. |
| `orders` | One parent order, buyer, checkout currency/locked FX quote, totals in `checkoutCurrency`, and item snapshots. Each item represents one normal product or one combo product and carries `sellerId`, seller/buyer/tax/item currencies beside its integer minor-unit amounts, item state, stock allocation, and embedded item-level return requests. A combo is one product item with separately allocated component variant/batch stock. |
| `payment_attempts` | Multiple attempts per order, unique attempt number/idempotency key, provider references, status and verified event IDs. |
| `refunds` | Order and item references, payment attempt, idempotency key, currency/minor amount, provider reference and asynchronous status. |
| `reviews` | Buyer, seller, product and order-item references, rating/moderation state. Unique buyer/order-item prevents duplicate reviews for one purchase. |
| `seller_ledger` | Immutable seller financial entries, signed integer minor amounts, currency, unique ledger/idempotency references and optional order, statement, or payout links. |
| `seller_monthly_statements` | Unique seller/local billing cycle, timezone, business currency, minimum fee, eligible commission, computed fee-floor amount and statement state. |
| `seller_payouts` | Seller weekly batch, source/payout currencies and amounts, executed exchange rate, conversion fee and its currency, provider reference, status and reconciliation state. |
| `platform_fee_settings` | Versioned scope/currency rules with basis-point commission, integer minimum fee, effective window and Admin actor. |
| `audit_logs` | Actor/action/target, request ID, timestamp and change metadata. No TTL; financial and privileged audit history is retained. |
| `notifications` | User reference, type/content, read state and optional resource reference. |

Seller onboarding requires `seller_profiles.contact` with a contact name, email, and phone number. Logo references are scoped to the applicant's user ID; image bytes remain in object storage. The API exposes uppercase seller states (`PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`) while retaining the existing lowercase `verificationStatus` values in MongoDB. Seller and Stocker authorization requires an approved seller profile.

## Consolidations and integrity boundaries

Returns are embedded in the affected order item to keep their state beside the item being returned; refund transactions remain separate in `refunds`. Payment webhook event IDs are retained on the payment/refund record for deduplication. Seller payout-account metadata stays on `seller_profiles` as provider references and masked display data; no separate bank collection or full bank credentials are stored. No wallet is modeled.

Amounts use integer minor units and an explicit ISO 4217 currency. Product variant prices and seller-funded discounts use `listingCurrency`; platform-funded discounts, tax, and parent/item totals carry their own buyer/checkout currency fields. Percentages use basis points. BSON dates represent UTC instants; seller billing cycles retain the seller timezone and local cycle label. Reservation expiry defaults to 15 minutes and is configurable through `INVENTORY_RESERVATION_MINUTES`; it is not a TTL deletion rule. Session and password-reset expiry indexes are TTL; reservations, orders, ledger entries, payouts, and audit logs are not.

MongoDB validators enforce required fields, BSON types, enum values, currency shape, and basic bounds. Authentication must hash passwords with Argon2id and store only hashes for sessions and reset tokens. Foreign-key existence, seller ownership, role checks, stock arithmetic, item eligibility, and cross-document invariants remain application responsibilities. Unique and compound query indexes are declared in `src/database/indexes.js`. The existing RAG Atlas vector index is unchanged; a product vector index is not created here because its model and dimensions need deployment configuration.

Checkout reservation/confirmation, item cancellation/rejection, stock release, refund-record creation, and ledger posting require short MongoDB transactions on a replica set or sharded cluster. Never hold a transaction open while calling a payment provider: persist an idempotent operation, call the provider outside the transaction, then reconcile the verified outcome in a second transaction.

## Initialization and seeds

`npm run db:init` only initializes the marketplace database. It does not inspect, clear, or recreate RAG collections or Atlas Search indexes. `npm run db:seed` upserts categories and explicitly supplied product seeds by stable `seedKey`; it never creates users, sellers, orders, payments, or financial data. Category count defaults to 8 and product count to 0. Product seeds require references to an already-existing seller and category; no fictitious seller is created to make sample products publishable.
