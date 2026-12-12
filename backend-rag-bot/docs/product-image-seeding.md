# Product image seeding

The image seeder reads published, approved products and writes seeded image assets and attribution to the separate `product_image_assets` collection. It does not update product documents or seller-uploaded images. Images are downloaded and validated before being recorded. Storage mode is configurable:

- `source_url` records the validated provider image URL and metadata without copying the image. This is the CLI default for the current stage.
- `supabase` uploads to Supabase Storage using a deterministic content-addressed path and refuses to overwrite an existing object.

The metadata records provider, source URL, attribution/license, match score, MIME type, size, checksum, image URL or storage path, and the seeding/upload status.

Supported providers:

- Open Food Facts product search (attribution and CC BY-SA 3.0 metadata are retained).
- Unsplash API and Pexels API when their API credentials are configured. Photographer/source attribution and the applicable license name are retained.

Configure these values in `backend-rag-bot/.env`:

```text
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_PRODUCT_IMAGE_BUCKET=product-images
PRODUCT_IMAGE_STORAGE_MODE=source_url
UNSPLASH_ACCESS_KEY=
PEXELS_API_KEY=
OPEN_FOOD_FACTS_USER_AGENT=NutriCartAI-ProductImageSeeder/1.0
PRODUCT_IMAGE_SEED_LIMIT=100
```

The Supabase bucket must already exist when using `PRODUCT_IMAGE_STORAGE_MODE=supabase`, and its service role key must be restricted to the backend. Do not expose that key to the frontend. For the temporary URL mode, Supabase credentials are not required. The seed command defaults to Open Food Facts and any configured stock-photo providers:

```powershell
npm run db:seed:images -- --limit 100 --source all
npm run db:seed:images -- --product-id <mongodb-object-id> --source off
npm run db:seed:images -- --limit 20 --dry-run
npm run db:seed:images -- --limit 100 --force
```

To switch to Supabase later, set `PRODUCT_IMAGE_STORAGE_MODE=supabase` and configure the three Supabase variables above.

The command is idempotent: completed product/source assets are skipped unless `--force` is supplied, and Storage uploads never upsert an existing object. A forced reseed may record a different source asset but still does not alter product documents. `--dry-run` performs source matching but does not upload or persist metadata. Images are limited to JPEG, PNG, and WebP with a default maximum size of 8 MiB; source URLs and redirects are restricted to HTTPS provider image hosts.

The `product_image_assets` collection and indexes are included in `npm run db:init`. The image seeder also writes to that dedicated collection only; it does not initialize or seed the catalog.
