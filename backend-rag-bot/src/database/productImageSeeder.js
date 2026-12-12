import { createHash } from "node:crypto";
import { ObjectId } from "mongodb";
import { MARKETPLACE_INDEXES } from "./indexes.js";

const SOURCE_NAMES = {
    off: "open_food_facts",
    unsplash: "unsplash",
    pexels: "pexels"
};
const IMAGE_TYPES = new Map([
    ["image/jpeg", { extension: "jpg", signature: (buffer) => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff }],
    ["image/png", { extension: "png", signature: (buffer) => buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) }],
    ["image/webp", { extension: "webp", signature: (buffer) => buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP" }]
]);
const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const DEFAULT_USER_AGENT = "NutriCartAI-ProductImageSeeder/1.0";

export class ProductImageSeedError extends Error {
    constructor(message, code = "IMAGE_SEED_ERROR", { status, retryable = false } = {}) {
        super(message);
        this.name = "ProductImageSeedError";
        this.code = code;
        this.status = status;
        this.retryable = retryable;
    }
}

function log(logger, level, event, fields = {}) {
    logger({ level, event, timestamp: new Date().toISOString(), ...fields });
}

function tokens(value) {
    return new Set(String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter((token) => token.length > 1));
}

function tokenRecall(query, candidate) {
    const queryTokens = tokens(query);
    if (!queryTokens.size) return 0;
    const candidateTokens = tokens(candidate);
    let matched = 0;
    for (const token of queryTokens) {
        if (candidateTokens.has(token)) matched += 1;
    }
    return matched / queryTokens.size;
}

function normalized(value) {
    return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function scoreProductImageMatch(product, candidate) {
    const name = product.title || product.name || "";
    const category = product.categoryName || product.category || "";
    const candidateName = candidate.productName || candidate.name || candidate.altText || candidate.description || "";
    const candidateCategory = [candidate.category, ...(candidate.categories || [])].filter(Boolean).join(" ");
    const nameScore = tokenRecall(name, candidateName);
    const brand = normalized(product.brand);
    const candidateBrand = normalized(candidate.brand);
    const brandScore = !brand ? 0 : candidateBrand.includes(brand) ? 1 : tokenRecall(brand, candidateBrand);
    const categoryScore = category ? tokenRecall(category, candidateCategory || candidate.description || "") : 0;
    const weights = brand ? { name: 0.6, brand: 0.25, category: 0.15 } : { name: 0.8, brand: 0, category: 0.2 };
    const score = nameScore * weights.name + brandScore * weights.brand + categoryScore * weights.category;
    return Math.round(score * 1000) / 1000;
}

export function selectBestProductImageMatch(product, candidates, { minimumScore = 0.5 } = {}) {
    const ranked = candidates
        .map((candidate) => ({ ...candidate, matchScore: scoreProductImageMatch(product, candidate) }))
        .filter((candidate) => candidate.imageUrl && candidate.matchScore >= minimumScore)
        .sort((left, right) => right.matchScore - left.matchScore);
    return ranked[0] || null;
}

function assertAllowedImageUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        throw new ProductImageSeedError("Image source returned an invalid URL.", "INVALID_IMAGE_URL");
    }
    const allowedHosts = ["openfoodfacts.org", "unsplash.com", "pexels.com"];
    if (url.protocol !== "https:" || !allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
        throw new ProductImageSeedError("Image source returned a disallowed URL.", "DISALLOWED_IMAGE_URL");
    }
    return url;
}

async function fetchWithRetry(fetchImpl, url, options, { attempts, delayMs, sleep, allowRedirects = false }) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const response = await fetchImpl(url, options);
            if (response.ok || (allowRedirects && response.status >= 300 && response.status < 400)) return response;
            const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
            const error = new ProductImageSeedError(
                `Image provider request failed with status ${response.status}.`,
                "IMAGE_PROVIDER_HTTP_ERROR",
                { status: response.status, retryable }
            );
            if (!retryable || attempt === attempts) throw error;
            lastError = error;
            const retryAfter = Number(response.headers?.get?.("Retry-After"));
            await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 30_000) : delayMs * (2 ** (attempt - 1)));
        } catch (error) {
            if (error instanceof ProductImageSeedError && !error.retryable) throw error;
            lastError = error;
            if (attempt === attempts) break;
            await sleep(delayMs * (2 ** (attempt - 1)));
        }
    }
    if (lastError instanceof ProductImageSeedError) throw lastError;
    throw new ProductImageSeedError("Image provider request failed after retries.", "IMAGE_PROVIDER_NETWORK_ERROR", { retryable: true });
}

async function jsonRequest(fetchImpl, url, options, retryOptions) {
    const response = await fetchWithRetry(fetchImpl, url, options, retryOptions);
    try {
        return await response.json();
    } catch {
        throw new ProductImageSeedError("Image provider returned invalid JSON.", "IMAGE_PROVIDER_INVALID_JSON");
    }
}

function productSearchTerms(product) {
    return [product.title, product.brand, product.categoryName].filter(Boolean).join(" ").trim();
}

export function createImageSourceAdapters({
    fetchImpl = globalThis.fetch,
    config = {},
    attempts = 3,
    retryDelayMs = 250,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
} = {}) {
    if (typeof fetchImpl !== "function") throw new ProductImageSeedError("A fetch implementation is required.", "FETCH_UNAVAILABLE");
    const retryOptions = { attempts, delayMs: retryDelayMs, sleep };

    return {
        open_food_facts: async (product) => {
            const url = new URL("https://world.openfoodfacts.org/cgi/search.pl");
            url.searchParams.set("search_terms", productSearchTerms(product));
            url.searchParams.set("search_simple", "1");
            url.searchParams.set("action", "process");
            url.searchParams.set("json", "1");
            url.searchParams.set("page_size", "20");
            url.searchParams.set("fields", "code,product_name,product_name_en,brands,categories,categories_tags,image_front_url,image_url");
            const data = await jsonRequest(fetchImpl, url, {
                headers: { "User-Agent": config.openFoodFactsUserAgent || DEFAULT_USER_AGENT }
            }, retryOptions);
            return (data.products || []).map((item) => ({
                source: "open_food_facts",
                sourceId: item.code || item.image_front_url || item.image_url,
                sourceUrl: item.code ? `https://world.openfoodfacts.org/product/${encodeURIComponent(item.code)}` : "https://world.openfoodfacts.org/",
                imageUrl: item.image_front_url || item.image_url,
                productName: item.product_name_en || item.product_name || "",
                brand: item.brands || "",
                categories: item.categories_tags || [item.categories || ""],
                altText: item.product_name_en || item.product_name || product.title,
                attribution: {
                    creator: "Open Food Facts contributors",
                    creatorUrl: "https://world.openfoodfacts.org/",
                    sourcePage: item.code ? `https://world.openfoodfacts.org/product/${encodeURIComponent(item.code)}` : "https://world.openfoodfacts.org/",
                    license: "CC BY-SA 3.0"
                }
            }));
        },
        unsplash: async (product) => {
            if (!config.unsplashAccessKey) {
                throw new ProductImageSeedError("UNSPLASH_ACCESS_KEY is required for Unsplash sourcing.", "SOURCE_NOT_CONFIGURED");
            }
            const url = new URL("https://api.unsplash.com/search/photos");
            url.searchParams.set("query", productSearchTerms(product));
            url.searchParams.set("per_page", "20");
            url.searchParams.set("orientation", "squarish");
            const data = await jsonRequest(fetchImpl, url, {
                headers: { Authorization: `Client-ID ${config.unsplashAccessKey}`, "Accept-Version": "v1" }
            }, retryOptions);
            return (data.results || []).map((item) => ({
                source: "unsplash",
                sourceId: item.id,
                sourceUrl: item.links?.html,
                imageUrl: item.urls?.regular,
                productName: item.description || item.alt_description || "",
                description: item.alt_description || "",
                brand: "",
                altText: item.alt_description || item.description || product.title,
                registerDownload: item.links?.download_location
                    ? async () => {
                        const downloadUrl = assertAllowedImageUrl(item.links.download_location);
                        if (downloadUrl.hostname !== "api.unsplash.com") {
                            throw new ProductImageSeedError("Unsplash returned a disallowed download URL.", "DISALLOWED_IMAGE_URL");
                        }
                        await jsonRequest(fetchImpl, downloadUrl, {
                            headers: { Authorization: `Client-ID ${config.unsplashAccessKey}`, "Accept-Version": "v1" }
                        }, retryOptions);
                    }
                    : undefined,
                attribution: {
                    creator: item.user?.name || "Unsplash contributor",
                    creatorUrl: item.user?.links?.html || "https://unsplash.com/",
                    sourcePage: item.links?.html || "https://unsplash.com/",
                    license: "Unsplash License"
                }
            }));
        },
        pexels: async (product) => {
            if (!config.pexelsApiKey) {
                throw new ProductImageSeedError("PEXELS_API_KEY is required for Pexels sourcing.", "SOURCE_NOT_CONFIGURED");
            }
            const url = new URL("https://api.pexels.com/v1/search");
            url.searchParams.set("query", productSearchTerms(product));
            url.searchParams.set("per_page", "20");
            url.searchParams.set("orientation", "square");
            const data = await jsonRequest(fetchImpl, url, {
                headers: { Authorization: config.pexelsApiKey }
            }, retryOptions);
            return (data.photos || []).map((item) => ({
                source: "pexels",
                sourceId: String(item.id),
                sourceUrl: item.url,
                imageUrl: item.src?.large || item.src?.medium,
                productName: item.alt || "",
                description: item.alt || "",
                brand: "",
                altText: item.alt || product.title,
                attribution: {
                    creator: item.photographer || "Pexels contributor",
                    creatorUrl: item.photographer_url || "https://www.pexels.com/",
                    sourcePage: item.url || "https://www.pexels.com/",
                    license: "Pexels License"
                }
            }));
        }
    };
}

async function readLimitedBody(response, maxBytes) {
    const contentLength = Number(response.headers?.get?.("Content-Length"));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new ProductImageSeedError("Image exceeds the configured size limit.", "IMAGE_TOO_LARGE");
    }
    if (!response.body?.getReader) {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > maxBytes) throw new ProductImageSeedError("Image exceeds the configured size limit.", "IMAGE_TOO_LARGE");
        return buffer;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
                await reader.cancel();
                throw new ProductImageSeedError("Image exceeds the configured size limit.", "IMAGE_TOO_LARGE");
            }
            chunks.push(Buffer.from(value));
        }
    } finally {
        reader.releaseLock?.();
    }
    return Buffer.concat(chunks, size);
}

export function validateProductImage(buffer, mimeType, maxBytes = DEFAULT_MAX_IMAGE_BYTES) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new ProductImageSeedError("Image download was empty.", "EMPTY_IMAGE");
    }
    if (buffer.length > maxBytes) throw new ProductImageSeedError("Image exceeds the configured size limit.", "IMAGE_TOO_LARGE");
    const type = String(mimeType || "").split(";")[0].trim().toLowerCase();
    const definition = IMAGE_TYPES.get(type);
    if (!definition) throw new ProductImageSeedError("Image MIME type is not supported.", "UNSUPPORTED_IMAGE_TYPE");
    if (!definition.signature(buffer)) {
        throw new ProductImageSeedError("Image content does not match its MIME type.", "IMAGE_SIGNATURE_MISMATCH");
    }
    return { buffer, contentType: type, extension: definition.extension, sizeBytes: buffer.length };
}

async function downloadImage(fetchImpl, imageUrl, { attempts, retryDelayMs, sleep, maxImageBytes }) {
    let url = assertAllowedImageUrl(imageUrl);
    for (let redirects = 0; redirects <= 3; redirects += 1) {
        const response = await fetchWithRetry(fetchImpl, url, { redirect: "manual" }, {
            attempts, delayMs: retryDelayMs, sleep, allowRedirects: true
        });
        if (response.status >= 300 && response.status < 400) {
            const location = response.headers?.get?.("Location");
            if (!location || redirects === 3) throw new ProductImageSeedError("Image source redirect is invalid.", "INVALID_IMAGE_REDIRECT");
            url = assertAllowedImageUrl(new URL(location, url).toString());
            continue;
        }
        const contentType = response.headers?.get?.("Content-Type");
        const body = await readLimitedBody(response, maxImageBytes);
        return validateProductImage(body, contentType, maxImageBytes);
    }
    throw new ProductImageSeedError("Image source redirect limit exceeded.", "INVALID_IMAGE_REDIRECT");
}

function storageConfig(config) {
    const baseUrl = config.supabaseUrl;
    const serviceKey = config.supabaseServiceRoleKey;
    const bucket = config.supabaseProductImageBucket || "product-images";
    if (!baseUrl || !serviceKey) {
        throw new ProductImageSeedError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for image uploads.", "STORAGE_NOT_CONFIGURED");
    }
    let url;
    try {
        url = new URL(baseUrl);
    } catch {
        throw new ProductImageSeedError("SUPABASE_URL must be a valid URL.", "STORAGE_NOT_CONFIGURED");
    }
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
        throw new ProductImageSeedError("SUPABASE_URL must use HTTPS.", "STORAGE_NOT_CONFIGURED");
    }
    if (url.username || url.password || typeof bucket !== "string" || !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(bucket)) {
        throw new ProductImageSeedError("Supabase URL credentials or image bucket configuration is invalid.", "STORAGE_NOT_CONFIGURED");
    }
    return { url: url.toString().replace(/\/+$/, ""), serviceKey, bucket };
}

export function createSupabaseStorageUploader({ fetchImpl = globalThis.fetch, config = {} } = {}) {
    if (typeof fetchImpl !== "function") throw new ProductImageSeedError("A fetch implementation is required.", "FETCH_UNAVAILABLE");
    const storage = storageConfig(config);
    return async ({ path, buffer, contentType }) => {
        const encodedPath = path.split("/").map(encodeURIComponent).join("/");
        const endpoint = `${storage.url}/storage/v1/object/${encodeURIComponent(storage.bucket)}/${encodedPath}`;
        const response = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${storage.serviceKey}`,
                apikey: storage.serviceKey,
                "Content-Type": contentType,
                "x-upsert": "false"
            },
            body: buffer
        });
        if (response.ok) return { alreadyExists: false };
        const text = await response.text().catch(() => "");
        if ((response.status === 409 || response.status === 400) && /already exists|duplicate/i.test(text)) {
            return { alreadyExists: true };
        }
        throw new ProductImageSeedError(
            `Supabase Storage upload failed with status ${response.status}.`,
            "STORAGE_UPLOAD_FAILED",
            { status: response.status, retryable: response.status === 408 || response.status === 429 || response.status >= 500 }
        );
    };
}

function sourceList(source, adapters) {
    if (source === "all") {
        return ["open_food_facts", "unsplash", "pexels"].filter((name) =>
            name === "open_food_facts"
            || (name === "unsplash" && adapters.config?.unsplashAccessKey)
            || (name === "pexels" && adapters.config?.pexelsApiKey)
        );
    }
    const mapped = SOURCE_NAMES[source];
    if (!mapped) throw new ProductImageSeedError("source must be all, off, unsplash, or pexels.", "INVALID_SOURCE");
    return [mapped];
}

function productCursor(db, { limit, productId }) {
    const filter = { status: "published", approvalStatus: "approved" };
    if (productId) {
        if (!ObjectId.isValid(productId)) throw new ProductImageSeedError("productId must be a valid MongoDB ObjectId.", "INVALID_PRODUCT_ID");
        filter._id = new ObjectId(productId);
    }
    return db.collection("products").find(filter).sort({ createdAt: 1 }).limit(limit);
}

export async function seedProductImages(db, {
    source = "all",
    limit = 100,
    productId,
    force = false,
    dryRun = false,
    adapters,
    uploadImage,
    fetchImpl = globalThis.fetch,
    config = {},
    logger = (entry) => console.log(JSON.stringify(entry)),
    attempts = 3,
    retryDelayMs = 250,
    maxImageBytes = DEFAULT_MAX_IMAGE_BYTES,
    minimumMatchScore = 0.5,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = () => new Date()
} = {}) {
    if (!db?.collection) throw new ProductImageSeedError("Marketplace database is required.", "DATABASE_REQUIRED");
    if (!Number.isInteger(limit) || limit < 1 || limit > 10_000) throw new ProductImageSeedError("limit must be an integer from 1 to 10000.", "INVALID_LIMIT");
    if (!Number.isInteger(attempts) || attempts < 1 || attempts > 10) throw new ProductImageSeedError("attempts must be an integer from 1 to 10.", "INVALID_RETRY_ATTEMPTS");
    if (!Number.isInteger(maxImageBytes) || maxImageBytes < 1) throw new ProductImageSeedError("maxImageBytes must be a positive integer.", "INVALID_IMAGE_SIZE_LIMIT");
    if (typeof minimumMatchScore !== "number" || minimumMatchScore < 0 || minimumMatchScore > 1) {
        throw new ProductImageSeedError("minimumMatchScore must be between 0 and 1.", "INVALID_MATCH_THRESHOLD");
    }
    const storageMode = config.imageStorageMode || "supabase";
    if (!["source_url", "supabase"].includes(storageMode)) {
        throw new ProductImageSeedError("imageStorageMode must be source_url or supabase.", "INVALID_STORAGE_MODE");
    }
    const sourceAdapters = adapters
        ? { ...adapters, config }
        : createImageSourceAdapters({ fetchImpl, config, attempts, retryDelayMs, sleep });
    const sources = sourceList(source, sourceAdapters);
    const uploader = storageMode === "supabase" && !dryRun
        ? (uploadImage || createSupabaseStorageUploader({ fetchImpl, config }))
        : null;
    const productImageAssets = db.collection("product_image_assets");
    if (!dryRun) await productImageAssets.createIndexes(MARKETPLACE_INDEXES.product_image_assets);
    const products = await productCursor(db, { limit, productId }).toArray();
    const result = { scanned: products.length, matched: 0, uploaded: 0, linked: 0, skipped: 0, failed: 0, noMatch: 0, dryRun: 0 };

    for (const product of products) {
        const productKey = String(product._id);
        let failureFingerprint;
        let failureSource = "none";
        let attemptCounted = false;
        try {
            const completedStatus = storageMode === "source_url" ? "source_url" : "uploaded";
            const completedAsset = await productImageAssets.findOne({ productId: product._id, status: completedStatus });
            const alreadySeededFromRequestedSource = completedAsset
                && (source === "all" || sources.includes(completedAsset.source));
            if (alreadySeededFromRequestedSource && !force) {
                result.skipped += 1;
                log(logger, "info", "product_image_seed_skipped", { productId: productKey, reason: "already_seeded" });
                continue;
            }

            let categoryName = product.categoryName || product.category?.name || "";
            if (!categoryName && product.categoryId) {
                const category = await db.collection("categories").findOne({ _id: product.categoryId });
                categoryName = category?.name || "";
            }
            const productWithCategory = { ...product, categoryName };
            let match = null;
            for (const sourceName of sources) {
                let candidates;
                try {
                    candidates = await sourceAdapters[sourceName](productWithCategory);
                } catch (error) {
                    if (error.code === "SOURCE_NOT_CONFIGURED" && source === "all") continue;
                    throw error;
                }
                match = selectBestProductImageMatch(productWithCategory, candidates, { minimumScore: minimumMatchScore });
                if (match) break;
            }

            if (!match) {
                result.noMatch += 1;
                const fingerprint = createHash("sha256").update(`no-match:${productKey}:${sources.join(",")}`).digest("hex");
                if (!dryRun) {
                    await productImageAssets.updateOne(
                        { productId: product._id, sourceFingerprint: fingerprint },
                        {
                            $set: { status: "no_match", source: "none", lastAttemptAt: now(), updatedAt: now(), errorCode: "NO_MATCH" },
                            $setOnInsert: { productId: product._id, sourceFingerprint: fingerprint, createdAt: now() },
                            $inc: { attempts: 1 }
                        },
                        { upsert: true }
                    );
                }
                log(logger, "warn", "product_image_seed_no_match", { productId: productKey });
                continue;
            }
            result.matched += 1;
            const sourceFingerprint = createHash("sha256")
                .update(`${match.source}:${match.sourceId || match.sourceUrl || match.imageUrl}`)
                .digest("hex");
            failureFingerprint = sourceFingerprint;
            failureSource = match.source;
            const existing = await productImageAssets.findOne({ productId: product._id, sourceFingerprint });
            if (existing?.status === completedStatus && !force) {
                result.skipped += 1;
                log(logger, "info", "product_image_seed_skipped", { productId: productKey, reason: "source_already_seeded" });
                continue;
            }
            if (dryRun) {
                result.dryRun += 1;
                log(logger, "info", "product_image_seed_dry_run", { productId: productKey, source: match.source, matchScore: match.matchScore });
                continue;
            }

            await match.registerDownload?.();
            const image = await downloadImage(fetchImpl, match.imageUrl, { attempts, retryDelayMs, sleep, maxImageBytes });
            const checksum = createHash("sha256").update(image.buffer).digest("hex");
            const path = storageMode === "supabase" ? `seeded/${productKey}/${checksum}.${image.extension}` : undefined;
            const currentTime = now();
            if (existing?.status === completedStatus && existing.checksum === checksum) {
                result.skipped += 1;
                log(logger, "info", "product_image_seed_skipped", { productId: productKey, reason: "content_already_uploaded" });
                continue;
            }
            const pendingAsset = {
                productId: product._id,
                source: match.source,
                sourceId: String(match.sourceId || "").slice(0, 300),
                sourceUrl: String(match.sourceUrl || "").slice(0, 2000),
                sourceFingerprint,
                imageUrl: match.imageUrl,
                storageMode,
                contentType: image.contentType,
                sizeBytes: image.sizeBytes,
                checksum,
                altText: String(match.altText || product.title).slice(0, 200),
                matchScore: match.matchScore,
                attribution: match.attribution || {},
                status: "pending",
                lastAttemptAt: currentTime,
                updatedAt: currentTime
            };
            if (storageMode === "supabase") {
                pendingAsset.path = path;
                pendingAsset.bucket = config.supabaseProductImageBucket || "product-images";
            }
            await productImageAssets.updateOne(
                { productId: product._id, sourceFingerprint },
                {
                    $set: pendingAsset,
                    $setOnInsert: { createdAt: currentTime },
                    $inc: { attempts: 1 }
                },
                { upsert: true }
            );
            attemptCounted = true;

            if (storageMode === "source_url") {
                await productImageAssets.updateOne(
                    { productId: product._id, sourceFingerprint },
                    { $set: { status: "source_url", linkedAt: now(), updatedAt: now() }, $unset: { errorCode: "" } }
                );
                result.linked += 1;
                log(logger, "info", "product_image_seed_url_recorded", {
                    productId: productKey, source: match.source, imageUrl: match.imageUrl, sizeBytes: image.sizeBytes, matchScore: match.matchScore
                });
                continue;
            }

            let uploadResult;
            try {
                uploadResult = await fetchWithRetry(
                    async () => {
                        const uploaded = await uploader({ path, buffer: image.buffer, contentType: image.contentType });
                        return { ok: true, uploadResult: uploaded };
                    },
                    "supabase-storage-upload",
                    {},
                    { attempts, delayMs: retryDelayMs, sleep }
                );
                uploadResult = uploadResult.uploadResult;
            } catch (error) {
                await productImageAssets.updateOne(
                    { productId: product._id, sourceFingerprint },
                    { $set: { status: "failed", errorCode: error.code || "STORAGE_UPLOAD_FAILED", updatedAt: now() } }
                );
                throw error;
            }

            await productImageAssets.updateOne(
                { productId: product._id, sourceFingerprint },
                {
                    $set: {
                        status: "uploaded",
                        uploadedAt: now(),
                        updatedAt: now(),
                        storageAlreadyExisted: Boolean(uploadResult?.alreadyExists)
                    },
                    $unset: { errorCode: "" }
                }
            );
            result.uploaded += 1;
            log(logger, "info", "product_image_seed_uploaded", {
                productId: productKey, source: match.source, path, sizeBytes: image.sizeBytes, matchScore: match.matchScore,
                storageAlreadyExisted: Boolean(uploadResult?.alreadyExists)
            });
        } catch (error) {
            result.failed += 1;
            failureFingerprint ||= createHash("sha256").update(`failed:${productKey}:${sources.join(",")}`).digest("hex");
            const failedAsset = await productImageAssets.findOne({ productId: product._id, sourceFingerprint: failureFingerprint });
            if (failedAsset?.status !== "uploaded") {
                const update = {
                    $set: { status: "failed", source: failureSource, errorCode: error.code || "IMAGE_SEED_ERROR", lastAttemptAt: now(), updatedAt: now() },
                    $setOnInsert: { productId: product._id, sourceFingerprint: failureFingerprint, createdAt: now() }
                };
                if (!attemptCounted) update.$inc = { attempts: 1 };
                await productImageAssets.updateOne(
                    { productId: product._id, sourceFingerprint: failureFingerprint },
                    update,
                    { upsert: true }
                );
            }
            log(logger, "error", "product_image_seed_failed", {
                productId: productKey, code: error.code || "IMAGE_SEED_ERROR", message: error.message
            });
        }
    }

    log(logger, "info", "product_image_seed_complete", result);
    return result;
}

