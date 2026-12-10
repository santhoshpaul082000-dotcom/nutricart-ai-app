# Inventory batch management

Inventory APIs use the existing `inventory_batches` collection. Batch quantities are whole units: `receivedQuantity` records the initial receipt, `availableQuantity` is manually adjustable, `reservedQuantity` is read-only in this stage, and `version` is the optimistic concurrency token. Batch creation initializes available quantity to received quantity and reserved quantity to zero. Lot code uniqueness is scoped to seller and variant.

## API endpoints

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/seller/inventory` | Approved Seller | List the caller's batches; supports `page`, `limit`, `status`, and `variantId`. |
| `GET` | `/api/seller/inventory/variants` | Approved Seller | List active seller-owned variants that can receive a batch. |
| `POST` | `/api/seller/inventory/batches` | Approved Seller | Create a batch. Body: `variantId`, `lotCode`, `receivedQuantity`, optional future `expiryDate`. |
| `GET` | `/api/seller/inventory/batches/:batchId` | Approved owning Seller | Read a batch. |
| `PATCH` | `/api/seller/inventory/batches/:batchId` | Approved owning Seller | Adjust quantity or update batch metadata/status. |
| `GET` | `/api/stocker/inventory` | Assigned Stocker with `inventory:read` | List only explicitly assigned batches for approved sellers. |
| `GET` | `/api/stocker/inventory/:batchId` | Assigned Stocker with `inventory:read` | Read one assigned batch. |
| `PATCH` | `/api/stocker/inventory/:batchId` | Assigned Stocker with required permission(s) | Update only the assigned batch. |

Quantity changes use `{ "expectedVersion": 0, "availableDelta": -2, "reason": "Cycle count correction" }`. Status/metadata updates also require the current `expectedVersion` and a 3–500 character reason. `inventory:update` permits quantity adjustments; `batches:manage` permits lot, expiry, and status changes. A combined change requires both. Sellers can perform both. Stockers cannot create batches.

`depleted` and `expired` are derived statuses. Available stock cannot fall below zero; reserved stock is never modified. Expired batches cannot be edited. MongoDB updates compare the expected version and increment it atomically; stale attempts return `409 STALE_INVENTORY_VERSION`. Duplicate lot codes return 409. Every successful create/update writes an `audit_logs` record containing actor, seller, batch, action, reason, before/after snapshots, and UTC occurrence time in the same transaction as the batch change.

All mutations require the configured exact `Origin` and CSRF cookie/header match. The frontend API client reads only the intentionally non-HttpOnly `nc_csrf` cookie for unsafe requests; access and refresh cookies remain browser-managed and are not copied to Web Storage.

## Boundaries and deployment

This feature does not create or consume reservations and does not implement sales deductions, cart, checkout, payments, or orders. Stocker scopes are batch `_id` values in `stocker_assignments`; every Stocker database query includes both seller ownership and those assigned batch IDs. Seller identity is derived from the authenticated account's approved seller profile, and the submitted variant must be active and owned by that seller.

The schema now requires a non-negative `version` on inventory batches. Existing versionless batches are treated as version 0 and acquire a version on their first successful update. Inventory writes that also create audit records use MongoDB transactions; the marketplace database deployment must support transactions (replica set or sharded cluster). Applying the validator change requires the separately approved marketplace `npm run db:init` operation; it has not been run as part of this implementation. No RAG database operation is required.
