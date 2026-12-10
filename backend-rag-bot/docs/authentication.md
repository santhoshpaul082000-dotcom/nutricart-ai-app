# Authentication and authorization

The HTTP API mounts authentication at `/api/auth`. Registration creates a `BUYER` account only; clients cannot grant themselves `SELLER`, `STOCKER`, or `ADMIN` roles. Seller and Stocker access depends on trusted assignments and seller profiles. Admin operations require an explicit permission stored on the user.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create a buyer account. Body: `{ "email", "password", "displayName" }`. Passwords must be 12–128 characters. |
| `POST` | `/api/auth/login` | Verify credentials and start a separate active device session. |
| `POST` | `/api/auth/refresh` | Rotate the refresh token and issue a new access token. |
| `POST` | `/api/auth/logout` | Revoke the current session. |
| `POST` | `/api/auth/logout-all` | Revoke all sessions and invalidate all access tokens for the user. |
| `GET` | `/api/auth/me` | Return the authenticated user's public profile, roles, and permissions. |
| `POST` | `/api/auth/change-password` | Body: `{ "currentPassword", "newPassword" }`; verifies the current password and revokes all sessions. |

Login sets `nc_access` and `nc_refresh` as HttpOnly cookies and `nc_csrf` as a readable cookie. Refresh, logout, logout-all, and password change require the configured `Origin` and the `X-CSRF-Token` header to match the CSRF cookie. `/me` requires the access cookie. Cookie `Secure` and `SameSite` behavior is configured with `AUTH_COOKIE_SECURE` and `AUTH_COOKIE_SAME_SITE`.

The access token is an HS256 JWT with issuer, audience, subject, session ID, auth version, issued-at, and expiration claims. It is short-lived and accepted only while its backing MongoDB session is active. Refresh tokens are 256-bit opaque values; only SHA-256 hashes are stored. Rotation uses an atomic compare-and-update. A concurrent duplicate refresh receives `409 REFRESH_IN_PROGRESS`; reuse of an older token after the short concurrency grace period revokes the session.

`AUTH_JWT_SECRET` is required and must contain at least 32 bytes. Generate a local value with `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` and keep it out of source control. Authentication rate limits cover both client IP and normalized account identifier; they are process-local, so deployments with multiple API instances should use a shared rate-limit store at the edge or application layer.

## Authorization middleware

Use `requireRoles` for non-admin role checks, `requirePermission` for explicit Admin capabilities, `requireOwner` for buyer-owned resources, and `requireSellerScope` for Seller ownership or active Stocker assignment checks. Stockers need the requested assignment permission and, when the route supplies an inventory ID, the inventory must be in their assigned scope. Return resource-not-found responses for tenant-scope failures to avoid revealing another tenant's IDs.

Seller-scope checks require an approved seller profile; Stockers additionally need an active assignment, the requested permission, and any route-specific inventory scope. See `seller-management.md` for Stage 7.4 endpoints.

Session validator and index changes are declared in `src/database/schemas.js` and `src/database/indexes.js`. Existing deployments must replace the former unique active-session index as described in `deployment-migrations.md`; this implementation does not run database initialization or seed data automatically.
