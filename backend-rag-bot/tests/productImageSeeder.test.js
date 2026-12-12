import assert from "node:assert/strict";
import { ObjectId } from "mongodb";
import { test } from "node:test";
import {
    createImageSourceAdapters,
    createSupabaseStorageUploader,
    scoreProductImageMatch,
    seedProductImages,
    selectBestProductImageMatch,
    validateProductImage
} from "../src/database/productImageSeeder.js";

const productId = new ObjectId();
const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01]);

function createDb(products = []) {
    const assets = [];
    const productCollection = {
        find(filter) {
            let found = products.filter((product) => product.status === filter.status && product.approvalStatus === filter.approvalStatus);
            if (filter._id) found = found.filter((product) => product._id.equals(filter._id));
            return {
                sort() { return this; },
                limit(limit) { found = found.slice(0, limit); return this; },
                async toArray() { return found; }
            };
        }
    };
    const assetCollection = {
        async createIndexes() { return []; },
        async findOne(filter) {
            return assets.find((asset) => Object.entries(filter).every(([key, value]) => asset[key] === value
                || (asset[key] instanceof ObjectId && value instanceof ObjectId && asset[key].equals(value)))) || null;
        },
        async updateOne(filter, update) {
            let asset = assets.find((entry) => Object.entries(filter).every(([key, value]) => entry[key] === value
                || (entry[key] instanceof ObjectId && value instanceof ObjectId && entry[key].equals(value))));
            if (!asset) {
                if (!update.$setOnInsert) return { matchedCount: 0, modifiedCount: 0 };
                asset = { ...update.$setOnInsert };
                assets.push(asset);
            }
            Object.assign(asset, update.$set || {});
            for (const [key, increment] of Object.entries(update.$inc || {})) asset[key] = (asset[key] || 0) + increment;
            for (const key of Object.keys(update.$unset || {})) delete asset[key];
            return { matchedCount: 1, modifiedCount: 1 };
        }
    };
    return {
        assets,
        collection(name) {
            if (name === "products") return productCollection;
            if (name === "product_image_assets") return assetCollection;
            throw new Error(`Unexpected collection: ${name}`);
        }
    };
}

function mockResponse({ status = 200, body, headers = {} } = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers(headers),
        async json() { return body; },
        async text() { return typeof body === "string" ? body : JSON.stringify(body || {}); },
        async arrayBuffer() {
            const buffer = Buffer.from(body);
            return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
        },
        body: null
    };
}

test("scores names, brands, and categories and selects a relevant image", () => {
    const product = { title: "Organic Oat Protein Bar", brand: "NutriPure", categoryName: "Healthy Snacks" };
    const match = selectBestProductImageMatch(product, [
        { source: "open_food_facts", imageUrl: "https://images.openfoodfacts.org/a.jpg", productName: "Organic Oat Protein Bar", brand: "NutriPure", categories: ["Healthy Snacks"] },
        { source: "pexels", imageUrl: "https://images.pexels.com/b.jpg", productName: "Ocean beach", brand: "", categories: [] }
    ]);
    assert.equal(match.source, "open_food_facts");
    assert.ok(scoreProductImageMatch(product, match) > 0.9);
    assert.equal(selectBestProductImageMatch(product, [{ imageUrl: "https://images.pexels.com/irrelevant.jpg", productName: "Ocean beach" }]), null);
});

test("validates MIME, magic bytes, and maximum image size", () => {
    assert.deepEqual(validateProductImage(validJpeg, "image/jpeg", 10), {
        buffer: validJpeg, contentType: "image/jpeg", extension: "jpg", sizeBytes: validJpeg.length
    });
    assert.throws(() => validateProductImage(validJpeg, "image/png"), /does not match/);
    assert.throws(() => validateProductImage(validJpeg, "image/svg+xml"), /not supported/);
    assert.throws(() => validateProductImage(validJpeg, "image/jpeg", 2), /size limit/);
});

test("uses Open Food Facts product/brand/category data to discover source images", async () => {
    const fetchImpl = async (url) => {
        assert.match(String(url), /world\.openfoodfacts\.org\/cgi\/search\.pl/);
        return mockResponse({ body: { products: [{ code: "123", product_name: "Oat Protein Bar", brands: "NutriPure", categories_tags: ["en:healthy-snacks"], image_front_url: "https://images.openfoodfacts.org/a.jpg" }] } });
    };
    const adapters = createImageSourceAdapters({ fetchImpl, config: {} });
    const candidates = await adapters.open_food_facts({ title: "Oat Protein Bar", brand: "NutriPure", categoryName: "healthy snacks" });
    assert.equal(candidates[0].source, "open_food_facts");
    assert.equal(candidates[0].attribution.license, "CC BY-SA 3.0");
    assert.ok(selectBestProductImageMatch({ title: "Oat Protein Bar", brand: "NutriPure", categoryName: "healthy snacks" }, candidates));
});

test("maps licensed stock-image providers with required attribution and Unsplash download tracking", async () => {
    const calls = [];
    const fetchImpl = async (url, options) => {
        calls.push({ url: String(url), options });
        if (String(url).startsWith("https://api.unsplash.com/search/photos")) {
            return mockResponse({ body: { results: [{
                id: "photo-1",
                description: "NutriPure oat protein bar",
                urls: { regular: "https://images.unsplash.com/photo-1" },
                links: { html: "https://unsplash.com/photos/photo-1", download_location: "https://api.unsplash.com/photos/photo-1/download" },
                user: { name: "Photographer", links: { html: "https://unsplash.com/@photographer" }
                }
            }] } });
        }
        if (String(url).includes("/download")) return mockResponse({ body: { url: "https://images.unsplash.com/photo-1" } });
        return mockResponse({ body: {
            photos: [{
                id: 2, alt: "NutriPure oat protein bar", url: "https://www.pexels.com/photo/2/",
                photographer: "Pexels Photographer", photographer_url: "https://www.pexels.com/@photographer/",
                src: { large: "https://images.pexels.com/photo-2" }
            }]
        } });
    };
    const adapters = createImageSourceAdapters({ fetchImpl, config: { unsplashAccessKey: "unsplash-key", pexelsApiKey: "pexels-key" } });
    const product = { title: "NutriPure Oat Protein Bar", brand: "NutriPure", categoryName: "Healthy Snacks" };
    const unsplash = await adapters.unsplash(product);
    await unsplash[0].registerDownload();
    const pexels = await adapters.pexels(product);
    assert.equal(unsplash[0].attribution.creator, "Photographer");
    assert.equal(unsplash[0].attribution.license, "Unsplash License");
    assert.match(calls[1].url, /\/photos\/photo-1\/download/);
    assert.equal(calls[1].options.headers.Authorization, "Client-ID unsplash-key");
    assert.equal(pexels[0].attribution.creator, "Pexels Photographer");
    assert.equal(pexels[0].attribution.license, "Pexels License");
});

test("uploads validated images once, persists attribution, and leaves product records unchanged", async () => {
    const product = {
        _id: productId,
        title: "NutriPure Oat Bar",
        brand: "NutriPure",
        categoryName: "Healthy Snacks",
        status: "published",
        approvalStatus: "approved",
        images: [{ storageKey: "product-images/seller/image.png", contentType: "image/png", altText: "Seller image", sortOrder: 0 }]
    };
    const db = createDb([product]);
    let uploadCount = 0;
    const logs = [];
    const dependencies = {
        source: "off",
        config: { supabaseProductImageBucket: "catalog-images" },
        adapters: {
            config: {},
            open_food_facts: async () => [{
                source: "open_food_facts", sourceId: "off-1", sourceUrl: "https://world.openfoodfacts.org/product/off-1",
                imageUrl: "https://images.openfoodfacts.org/image.jpg", productName: "NutriPure Oat Bar", brand: "NutriPure",
                categories: ["Healthy Snacks"], altText: "Oat bar", attribution: { creator: "OFF", license: "CC BY-SA 3.0" }
            }]
        },
        fetchImpl: async (url, options) => {
            if (options?.redirect === "manual") return mockResponse({ body: validJpeg, headers: { "Content-Type": "image/jpeg", "Content-Length": String(validJpeg.length) } });
            throw new Error(`Unexpected fetch ${url}`);
        },
        uploadImage: async ({ path, buffer }) => {
            uploadCount += 1;
            assert.match(path, new RegExp(`^seeded/${productId}/`));
            assert.deepEqual(buffer, validJpeg);
            return { alreadyExists: false };
        },
        logger: (entry) => logs.push(entry),
        sleep: async () => {}
    };
    const first = await seedProductImages(db, dependencies);
    const second = await seedProductImages(db, dependencies);
    assert.equal(first.uploaded, 1);
    assert.equal(second.skipped, 1);
    assert.equal(uploadCount, 1);
    assert.equal(db.assets[0].status, "uploaded");
    assert.equal(db.assets[0].attribution.license, "CC BY-SA 3.0");
    assert.equal(db.assets[0].bucket, "catalog-images");
    assert.equal(product.images[0].storageKey, "product-images/seller/image.png");
    assert.equal(logs.at(-1).event, "product_image_seed_complete");
});

test("records validated provider URLs without Supabase and skips them on reseed", async () => {
    const product = { _id: productId, title: "NutriPure Oat Bar", brand: "NutriPure", categoryName: "Healthy Snacks", status: "published", approvalStatus: "approved" };
    const db = createDb([product]);
    let downloadCount = 0;
    let sourceCount = 0;
    const options = {
        source: "off",
        config: { imageStorageMode: "source_url" },
        adapters: {
            open_food_facts: async () => {
                sourceCount += 1;
                return [{
                    source: "open_food_facts", sourceId: "off-url-1", sourceUrl: "https://world.openfoodfacts.org/product/off-url-1",
                    imageUrl: "https://images.openfoodfacts.org/image.jpg", productName: "NutriPure Oat Bar",
                    attribution: { creator: "OFF", license: "CC BY-SA 3.0" }
                }];
            }
        },
        fetchImpl: async () => {
            downloadCount += 1;
            return mockResponse({ body: validJpeg, headers: { "Content-Type": "image/jpeg" } });
        },
        logger: () => {},
        sleep: async () => {}
    };
    const first = await seedProductImages(db, options);
    const second = await seedProductImages(db, options);
    assert.equal(first.linked, 1);
    assert.equal(first.uploaded, 0);
    assert.equal(second.skipped, 1);
    assert.equal(sourceCount, 1);
    assert.equal(downloadCount, 1);
    assert.equal(db.assets[0].status, "source_url");
    assert.equal(db.assets[0].storageMode, "source_url");
    assert.equal(db.assets[0].imageUrl, "https://images.openfoodfacts.org/image.jpg");
    assert.equal("path" in db.assets[0], false);
    assert.equal(product.images, undefined);
});

test("image-only force reseeding changes only asset metadata and dry-run performs no writes", async () => {
    const product = { _id: productId, title: "NutriPure Oat Bar", brand: "NutriPure", categoryName: "Healthy Snacks", status: "published", approvalStatus: "approved", titleSnapshot: "untouched" };
    const db = createDb([product]);
    let uploadCount = 0;
    const options = {
        source: "off",
        force: true,
        adapters: {
            config: {},
            open_food_facts: async () => [{
                source: "open_food_facts", sourceId: "off-2", sourceUrl: "https://world.openfoodfacts.org/product/off-2",
                imageUrl: "https://images.openfoodfacts.org/image.jpg", productName: "NutriPure Oat Bar", brand: "NutriPure",
                categories: ["Healthy Snacks"], attribution: { license: "CC BY-SA 3.0" }
            }]
        },
        fetchImpl: async () => mockResponse({ body: validJpeg, headers: { "Content-Type": "image/jpeg" } }),
        uploadImage: async () => { uploadCount += 1; return { alreadyExists: false }; },
        sleep: async () => {},
        logger: () => {}
    };
    const dryRun = await seedProductImages(db, { ...options, dryRun: true });
    assert.equal(dryRun.dryRun, 1);
    assert.equal(db.assets.length, 0);
    assert.equal(uploadCount, 0);
    await seedProductImages(db, options);
    assert.equal(db.assets.length, 1);
    assert.equal(product.titleSnapshot, "untouched");
});

test("a requested provider is not blocked by a previously seeded asset from another source", async () => {
    const product = { _id: productId, title: "NutriPure Oat Bar", brand: "NutriPure", categoryName: "Healthy Snacks", status: "published", approvalStatus: "approved" };
    const db = createDb([product]);
    db.assets.push({ productId, source: "open_food_facts", status: "uploaded", sourceFingerprint: "old-source" });
    let uploadCount = 0;
    const result = await seedProductImages(db, {
        source: "pexels",
        adapters: {
            config: { pexelsApiKey: "key" },
            pexels: async () => [{
                source: "pexels", sourceId: "pexels-1", sourceUrl: "https://www.pexels.com/photo/1",
                imageUrl: "https://images.pexels.com/image.jpg", productName: "NutriPure Oat Bar",
                attribution: { creator: "Photographer", license: "Pexels License" }
            }]
        },
        fetchImpl: async () => mockResponse({ body: validJpeg, headers: { "Content-Type": "image/jpeg" } }),
        uploadImage: async () => { uploadCount += 1; return { alreadyExists: false }; },
        logger: () => {},
        sleep: async () => {}
    });
    assert.equal(result.uploaded, 1);
    assert.equal(uploadCount, 1);
});

test("retries transient downloads and records failed image validations for later reseeding", async () => {
    const product = { _id: productId, title: "NutriPure Oat Bar", brand: "NutriPure", categoryName: "Healthy Snacks", status: "published", approvalStatus: "approved" };
    const db = createDb([product]);
    let downloadCalls = 0;
    const options = {
        source: "off",
        config: { supabaseUrl: "https://example.supabase.co", supabaseServiceRoleKey: "key" },
        adapters: {
            config: {},
            open_food_facts: async () => [{
                source: "open_food_facts", sourceId: "off-3", sourceUrl: "https://world.openfoodfacts.org/product/off-3",
                imageUrl: "https://images.openfoodfacts.org/image.jpg", productName: "NutriPure Oat Bar", brand: "NutriPure",
                categories: ["Healthy Snacks"], attribution: { license: "CC BY-SA 3.0" }
            }]
        },
        fetchImpl: async () => {
            downloadCalls += 1;
            if (downloadCalls === 1) return mockResponse({ status: 503, body: "temporary" });
            return mockResponse({ body: Buffer.from("not an image"), headers: { "Content-Type": "image/jpeg" } });
        },
        uploadImage: async () => ({ alreadyExists: false }),
        sleep: async () => {},
        logger: () => {}
    };
    const invalid = await seedProductImages(db, options);
    assert.equal(invalid.failed, 1);
    assert.equal(db.assets[0].status, "failed");
    assert.equal(db.assets[0].errorCode, "IMAGE_SIGNATURE_MISMATCH");
    assert.equal(db.assets[0].attempts, 1);

    downloadCalls = 0;
    options.fetchImpl = async () => {
        downloadCalls += 1;
        if (downloadCalls === 1) return mockResponse({ status: 503, body: "temporary" });
        return mockResponse({ body: validJpeg, headers: { "Content-Type": "image/jpeg" } });
    };
    options.adapters.open_food_facts = async () => [{
        source: "open_food_facts", sourceId: "off-4", sourceUrl: "https://world.openfoodfacts.org/product/off-4",
        imageUrl: "https://images.openfoodfacts.org/image.jpg", productName: "NutriPure Oat Bar", brand: "NutriPure",
        categories: ["Healthy Snacks"], attribution: { license: "CC BY-SA 3.0" }
    }];
    const retried = await seedProductImages(db, options);
    assert.equal(retried.uploaded, 1);
    assert.equal(downloadCalls, 2);
    assert.equal(db.assets.length, 2);
});

test("Supabase uploader uses the configured bucket and refuses to overwrite objects", async () => {
    let request;
    const uploader = createSupabaseStorageUploader({
        config: { supabaseUrl: "https://example.supabase.co", supabaseServiceRoleKey: "service-key", supabaseProductImageBucket: "images" },
        fetchImpl: async (url, options) => {
            request = { url: String(url), options };
            return mockResponse({ status: 409, body: "The resource already exists" });
        }
    });
    const result = await uploader({ path: "seeded/item/image.jpg", buffer: validJpeg, contentType: "image/jpeg" });
    assert.equal(result.alreadyExists, true);
    assert.match(request.url, /storage\/v1\/object\/images\/seeded\/item\/image\.jpg$/);
    assert.equal(request.options.headers["x-upsert"], "false");
});
