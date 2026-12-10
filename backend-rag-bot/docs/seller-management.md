# Seller onboarding and management API

Routes require the authenticated HttpOnly access cookie. Mutating routes also require the configured `Origin`, the readable `nc_csrf` cookie, and its matching `X-CSRF-Token` header. Tenant-scope failures return a generic 404. Admin seller-review routes require the explicit `sellers:review` permission.

## Seller onboarding and dashboard

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `POST` | `/api/seller/onboarding` | Authenticated Buyer | Submit or resubmit a seller application. |
| `GET` | `/api/seller/onboarding` | Authenticated user | Read only the current user's application. |
| `GET` | `/api/seller/dashboard` | Approved Seller | Return profile and counts for products, pending product approvals, inventory batches, orders, and active Stockers. |

The onboarding body requires `companyName`, `logo`, `businessProfile`, `contact`, `countryCode`, `listingCurrency`, and `businessTimeZone`. `businessProfile` requires a legal name and address whose country matches `countryCode`; `contact` requires a name, valid email, and international phone number. Logo references must use `seller-logos/<authenticated-user-id>/...`, have a PNG/JPEG/WebP content type, and declare a size from 1 byte through 2 MB. The API does not accept or store file bytes; the storage reference must come from a trusted object-storage uploader.

Applications start as `PENDING`. Rejected applicants may correct and resubmit. Approval adds `SELLER` to the owner account only through the Admin review path. Database values remain lowercase (`pending`, `approved`, `rejected`, `suspended`) to match the existing validator; API responses use `PENDING`, `APPROVED`, `REJECTED`, and `SUSPENDED`.

## Admin seller review

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/admin/sellers?status=PENDING&page=1&limit=50` | List applications; status accepts all four API labels. |
| `GET` | `/api/admin/sellers/:sellerId` | Read an application. |
| `POST` | `/api/admin/sellers/:sellerId/approve` | Approve a pending application and add `SELLER` to the owner account. |
| `POST` | `/api/admin/sellers/:sellerId/reject` | Reject a pending application. Body requires a 5–500 character `reason`. |
| `POST` | `/api/admin/sellers/:sellerId/suspend` | Suspend an approved seller. Body requires a 5–500 character `reason`. |
| `POST` | `/api/admin/sellers/:sellerId/restore` | Restore a suspended seller to approved status. |

Transitions are conditional on current status. Each successful status change writes an `audit_logs` entry with actor, request ID, action, and status change. Rejection and suspension reasons are retained.

## Stocker assignments

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/seller/stockers` | List only this seller's active/invited assignments. |
| `POST` | `/api/seller/stockers` | Assign an existing active `STOCKER` account. Body: `stockerUserId`, `permissions`, `assignedInventoryIds`. |
| `PUT` | `/api/seller/stockers/:stockerUserId` | Replace permissions and inventory scope on this seller's active assignment. |
| `DELETE` | `/api/seller/stockers/:stockerUserId` | Revoke only this seller's assignment; the Stocker account remains enabled. |

Allowed permissions are `inventory:read`, `inventory:update`, and `batches:manage`. Inventory IDs must refer to batches owned by the current seller; an empty inventory list grants no batch access. Assignment queries include both seller and Stocker IDs. The Stocker account must already have a trusted `STOCKER` role; creating and credentialing Stocker accounts is outside this stage.

Seller and Stocker resource middleware additionally requires an approved seller profile. Suspended sellers' assignments remain stored for audit but cannot authorize access until restoration.

## Database update

This stage reuses `seller_profiles`, `stocker_assignments`, and `audit_logs`; it adds no collection. The seller validator now requires contact information and validates logo metadata and review fields. A seller/status index was added for assignment listings. Apply validators and indexes later with the existing explicit `npm run db:init` in the intended environment. This stage does not run initialization or seed data.
