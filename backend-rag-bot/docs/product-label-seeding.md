# Product Ingredient and Allergen Data

The catalog stores source ingredient labels, normalized label terms, allergen declarations, cross-contact warnings, verification status, and provenance inside the existing `products` documents. Seller-submitted label evidence reuses `product_label_evidence`; no product or ingredient collection is added.

## Preview

From `backend-rag-bot/`:

```powershell
npm run db:seed:product-labels -- --dry-run --limit 25 --batch-size 10
```

The command is preview-only by default. It reads product/variant data, queries Open Food Facts, and prints a JSON report with identity match method, source URLs, label previews, skipped reasons, and failures. It does not update MongoDB or create a backup.

Automated matching accepts an exact GTIN, or an exact brand, normalized product name, and package size match. A match based only on approximate name similarity is rejected. Products with multiple variant GTINs are skipped because labels are stored at product rather than variant level.

Open Food Facts records remain `unverified`; a missing label remains `incomplete`. Empty allergen data is never interpreted as an allergen-free declaration. Existing ingredient references, non-empty allergen declarations, and verified records are preserved.

Options:

- `--limit <count>`: maximum products to inspect (default 25).
- `--batch-size <count>`: products per processing batch (default 10).
- `--only-missing`: only inspect products missing ingredient or allergen data (default).
- `--retry-failed`: retry products recorded with a previous failed import.
- `--dry-run`: preview only (default).
- `--apply --backup-file <absolute-path>`: explicitly apply changes after writing a durable Extended JSON preimage backup outside the repository. `--apply` without a backup path is rejected.

## Verification Workflow

Sellers update ingredient references, original label text, allergen declarations, and may-contain/cross-contact notes through their owned product API. They attach product-scoped ingredient-label evidence and submit it for review. Administrators need the explicit `products:verify` permission to view the review queue and verify product label statuses. Any seller edit resets the label data to unverified until reviewed again.

The AI receives the original label and normalized source terms, excludes known matching allergen/cross-contact products, and reports incomplete or unverified declarations. It must not claim allergy safety.

## Synthetic AI Demo Record

For isolated demonstrations only, `npm run db:seed:demo-labels -- --dry-run` previews one synthetic sample without writes. After checking that preview, `npm run db:seed:demo-labels -- --apply` adds one `[DEMO ONLY]` product and one variant to the existing catalog. Its ingredient and allergen data are fictional, visibly marked synthetic, and remain unverified. Do not use this sample for real purchase or allergy decisions.

The demo seeder does not truncate or edit existing products. It only updates the existing products collection validator to accept the `demo_synthetic` provenance value, then inserts records with a fixed seed key. It is idempotent. The apply report includes the exact product ID; remove only that synthetic record with `npm run db:seed:demo-labels -- --rollback <productId>`. The rollback removes the matching demo product and its demo variant only.

To populate up to the first 1,000 existing products with synthetic labels, preview with `npm run db:seed:demo-catalog-labels -- --dry-run --limit 1000`. After reviewing the preview, apply with `npm run db:seed:demo-catalog-labels -- --apply --limit 1000 --batch-size 100 --backup-file "<absolute path outside the repository>"`. The batch seeder fills only products with no existing ingredient or allergen data, preserves existing records, and writes a durable EJSON preimage backup before updates. Each generated record is flagged `demoData: true`, carries `demo_synthetic` provenance, and remains `unverified`; it is fictional test data, not a real ingredient label. The catalog, product detail, and AI product cards visibly warn that demo labels are synthetic, and the AI must disclose this when demonstrating filtering.

## Rollback Readiness

The apply path writes the full pre-import product documents to the requested backup file and awaits a disk sync before any product update. Keep that file until the import has been reviewed. To roll back, restore the saved `products` preimages from the Extended JSON backup using a reviewed MongoDB restore procedure; compare against current documents first so later seller edits are not overwritten. The importer never deletes product records.
