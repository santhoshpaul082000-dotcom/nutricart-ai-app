# Deployment migrations

## Allow multiple active user sessions

The earlier marketplace index `uq_sessions_one_active_per_user` allows only one active session per user. The current application supports separate active sessions per device and declares the non-unique index `ix_sessions_user_active_expiry` in `src/database/indexes.js`.

MongoDB's `createIndexes()` does not remove an obsolete index. For each existing marketplace database, schedule this migration during an approved deployment window:

1. Confirm the target is the marketplace database, not `rag_db`, and take a database backup.
2. Inspect `sessions` indexes and confirm `uq_sessions_one_active_per_user` is present before dropping it.
3. Drop only that index: `db.sessions.dropIndex("uq_sessions_one_active_per_user")`.
4. Run `npm run db:init` against that same marketplace database to create `ix_sessions_user_active_expiry` and apply current validators/indexes.
5. Verify the old index is absent and the new non-unique index exists. Confirm logins from two devices create two active session documents; logout-all should revoke both.

Do not drop or recreate the `sessions` collection. This migration does not alter RAG collections or vector indexes. No migration has been run as part of the catalog test fix.
