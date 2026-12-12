import mongodb from "mongodb";

const { EJSON } = mongodb.BSON;

const OFF_BASE_URL = "https://world.openfoodfacts.org";
const OFF_FIELDS = [
    "code", "status", "product_name", "product_name_en", "brands", "quantity",
    "ingredients_text", "ingredients_text_en", "ingredients", "ingredients_tags",
    "allergens", "allergens_tags", "traces", "traces_tags"
].join(",");
const DEFAULT_USER_AGENT = "NutriCartAI-ProductIngredientSeeder/1.0";
const ALLERGEN_GROUPS = [
    ["Peanuts", ["peanut", "peanuts", "groundnut", "groundnuts", "arachis hypogaea"]],
    ["Tree nuts", ["tree nut", "tree nuts", "nuts", "almond", "almonds", "walnut", "walnuts", "cashew", "cashews", "hazelnut", "hazelnuts", "pecan", "pecans", "pistachio", "pistachios", "macadamia", "brazil nut"]],
    ["Milk", ["milk", "dairy", "cow milk"]],
    ["Eggs", ["egg", "eggs"]],
    ["Soy", ["soy", "soya", "soybean", "soybeans"]],
    ["Wheat", ["wheat"]],
    ["Gluten", ["gluten"]],
    ["Fish", ["fish"]],
    ["Crustaceans", ["crustacean", "crustaceans", "shrimp", "prawn", "crab", "lobster"]],
    ["Molluscs", ["mollusc", "molluscs", "mollusk", "mollusks", "clam", "oyster", "mussel", "squid"]],
    ["Sesame", ["sesame", "sesame seeds"]],
    ["Mustard", ["mustard"]],
    ["Celery", ["celery"]],
    ["Lupin", ["lupin", "lupine"]],
    ["Sulphites", ["sulphite", "sulphites", "sulfite", "sulfites", "sulfur dioxide", "sulphur dioxide"]]
];

export const ALLERGEN_TAXONOMY = Object.freeze(ALLERGEN_GROUPS.map(([name]) => name));

function normalizedWords(value) {
    return String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/^(?:[a-z]{2}:)/, "")
        .replace(/[_-]+/g, " ")
        .replace(/[^a-z0-9.]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

export function normalizeIngredientName(value) {
    return normalizedWords(value).replace(/\./g, "").trim();
}

export function normalizeAllergenName(value) {
    const normalized = normalizedWords(value).replace(
        /^(?:may contain(?: traces of)?|may contain traces of|contains?|traces of)\s+/,
        ""
    );
    for (const [canonical, aliases] of ALLERGEN_GROUPS) {
        const segments = normalized.split(/\s+(?:and|or)\s+|[,;]/);
        if (normalized === canonical.toLowerCase() || segments.some((segment) => aliases.includes(segment.trim()))) return canonical;
    }
    return typeof value === "string" ? value.trim() : "";
}

function rawString(value) {
    if (typeof value !== "string") return "";
    const text = value.trim();
    if (text.length > 10000) throw Object.assign(new Error("Source label exceeds the supported length."), { code: "OFF_LABEL_TOO_LONG" });
    return text;
}

function validateSourceTerm(value, { maximum = 500, code = "OFF_INVALID_LABEL_TERM" } = {}) {
    const term = String(value || "").trim();
    if (!term || term.length > maximum) {
        throw Object.assign(new Error("Source label contains an invalid term."), { code });
    }
    return term;
}

function sourceTerms(value) {
    if (Array.isArray(value)) {
        return value.map((entry) => {
            if (typeof entry === "string") return entry.trim();
            if (!entry || typeof entry !== "object") return "";
            return String(entry.text || entry.name || entry.id || "").trim();
        }).filter(Boolean);
    }
    if (typeof value !== "string") return [];
    return value.split(/[;,]|\s+\band\b\s+/i).map((term) => term.trim()).filter(Boolean);
}

function safeSourceUrl(record) {
    if (typeof record.sourceUrl === "string") {
        const url = new URL(record.sourceUrl);
        if (url.protocol === "https:" && url.hostname === "world.openfoodfacts.org" && !url.username && !url.password) {
            return url.toString();
        }
    }
    return `${OFF_BASE_URL}/product/${encodeURIComponent(String(record.code))}`;
}

export function parseOpenFoodFactsRecord(record, retrievedAt = new Date()) {
    if (!record || typeof record !== "object" || typeof record.code !== "string" || !record.code.trim()) {
        throw Object.assign(new Error("Open Food Facts record has no product code."), { code: "OFF_INVALID_RECORD" });
    }
    const source = {
        provider: "open_food_facts",
        sourceId: record.code.trim(),
        sourceUrl: safeSourceUrl(record),
        license: "Open Database License (ODbL)",
        retrievedAt
    };
    const originalText = rawString(record.ingredients_text_en || record.ingredients_text);
    const rawIngredients = sourceTerms(record.ingredients);
    const ingredients = rawIngredients.length
        ? rawIngredients
        : sourceTerms(record.ingredients_tags);
    const entries = ingredients.map((sourceTerm) => {
        const name = normalizeIngredientName(sourceTerm);
        const originalTerm = validateSourceTerm(sourceTerm);
        if (name.length > 200) throw Object.assign(new Error("Ingredient term exceeds the supported length."), { code: "OFF_INVALID_LABEL_TERM" });
        return name ? { name, normalizedName: name, sourceTerm: originalTerm } : null;
    }).filter(Boolean);

    const containsTerms = sourceTerms(record.allergens_tags).length
        ? sourceTerms(record.allergens_tags)
        : sourceTerms(record.allergens);
    const mayContainTerms = sourceTerms(record.traces_tags).length
        ? sourceTerms(record.traces_tags)
        : sourceTerms(record.traces);
    const allergens = [
        ...containsTerms.map((sourceTerm) => ({ sourceTerm, status: "contains" })),
        ...mayContainTerms.map((sourceTerm) => ({ sourceTerm, status: "may_contain" }))
    ].map(({ sourceTerm, status }) => ({
        name: normalizeAllergenName(sourceTerm) || validateSourceTerm(sourceTerm, { maximum: 100 }),
        status,
        sourceTerm: validateSourceTerm(sourceTerm),
        sourceUrl: source.sourceUrl
    }));

    return {
        source,
        ingredientLabel: {
            originalText,
            entries,
            source,
            evidenceReference: source.sourceUrl
        },
        ingredientStatus: originalText && entries.length ? "unverified" : "incomplete",
        allergenLabel: {
            containsStatements: [rawString(record.allergens)].filter(Boolean).concat(sourceTerms(record.allergens_tags)),
            mayContainStatements: [rawString(record.traces)].filter(Boolean).concat(sourceTerms(record.traces_tags)),
            crossContactWarnings: [rawString(record.traces)].filter(Boolean).concat(sourceTerms(record.traces_tags)),
            source,
            evidenceReference: source.sourceUrl
        },
        allergens,
        allergenStatus: containsTerms.length || mayContainTerms.length ? "unverified" : "incomplete",
        hasIngredientData: Boolean(originalText || entries.length),
        hasAllergenData: Boolean(containsTerms.length || mayContainTerms.length)
    };
}

function normalizedBarcode(value) {
    return typeof value === "string" ? value.replace(/\D/g, "") : "";
}

function validGtin(value) {
    const digits = normalizedBarcode(value);
    if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return false;
    const checkDigit = Number(digits.at(-1));
    let sum = 0;
    let weight = 3;
    for (let index = digits.length - 2; index >= 0; index -= 1) {
        sum += Number(digits[index]) * weight;
        weight = weight === 3 ? 1 : 3;
    }
    return (10 - (sum % 10)) % 10 === checkDigit;
}

function normalizedQuantity(value) {
    if (value && typeof value === "object" && Number.isFinite(value.amount) && typeof value.unit === "string") {
        value = `${value.amount}${value.unit}`;
    }
    const match = String(value || "").toLowerCase().replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(kg|g|mg|l|ml|count|capsules?|tablets?|sachets?)/);
    if (!match) return "";
    const amount = Number(match[1]);
    const unit = match[2];
    if (!Number.isFinite(amount)) return "";
    if (unit === "kg") return `${amount * 1000}g`;
    if (unit === "mg") return `${amount / 1000}g`;
    if (unit === "l") return `${amount * 1000}ml`;
    if (["capsule", "capsules", "tablet", "tablets", "sachet", "sachets"].includes(unit)) return `${amount}count`;
    return `${amount}${unit}`;
}

function productPackage(product, variant) {
    return normalizedQuantity(product.netQuantity)
        || normalizedQuantity(variant?.title)
        || normalizedQuantity(product.title);
}

function identityName(value, brand) {
    const ignored = new Set(normalizedWords(brand).split(" ").filter(Boolean));
    return normalizedWords(value).split(" ").filter((word) => {
        if (/^\d+(?:\.\d+)?$/.test(word)) return false;
        if (["kg", "g", "mg", "l", "ml", "count", "capsule", "capsules", "tablet", "tablets", "sachet", "sachets"].includes(word)) return false;
        return !ignored.has(word);
    }).join(" ").trim();
}

export function matchProductIdentity(product, candidate, { barcode = "", variant = null } = {}) {
    const productBarcode = normalizedBarcode(barcode);
    const candidateBarcode = normalizedBarcode(candidate?.code);
    const candidateBrand = normalizedWords(String(candidate?.brands || "").split(",")[0]);
    const productBrand = normalizedWords(product?.brand);
    const candidateName = candidate?.product_name_en || candidate?.product_name || "";

    if (productBarcode) {
        if (!validGtin(productBarcode) || !validGtin(candidateBarcode) || productBarcode !== candidateBarcode) {
            return { matched: false, reason: "gtin_mismatch" };
        }
        if (productBrand && candidateBrand && productBrand !== candidateBrand) {
            return { matched: false, reason: "brand_mismatch" };
        }
        const expectedPackage = productPackage(product, variant);
        const actualPackage = normalizedQuantity(candidate?.quantity);
        if (!validGtin(candidateBarcode)) return { matched: false, reason: "invalid_source_gtin" };
        if (expectedPackage && actualPackage && expectedPackage !== actualPackage) {
            return { matched: false, reason: "package_size_mismatch" };
        }
        return { matched: true, method: "gtin" };
    }

    const expectedPackage = productPackage(product, variant);
    const actualPackage = normalizedQuantity(candidate?.quantity);
    if (!productBrand || !candidateBrand || productBrand !== candidateBrand) {
        return { matched: false, reason: "brand_not_exact" };
    }
    if (!expectedPackage || !actualPackage || expectedPackage !== actualPackage) {
        return { matched: false, reason: "package_size_not_exact" };
    }
    if (!candidateName || identityName(product.title, product.brand) !== identityName(candidateName, candidate.brands)) {
        return { matched: false, reason: "product_name_not_exact" };
    }
    return { matched: true, method: "exact_brand_name_package" };
}

function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function requestJson(fetchImpl, url, { attempts, retryDelayMs, sleep, userAgent }) {
    let lastCode = "OFF_NETWORK_ERROR";
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        let retryAfterMs = 0;
        try {
            const response = await fetchImpl(url, {
                headers: { "User-Agent": userAgent, Accept: "application/json" },
                signal: AbortSignal.timeout(15000)
            });
            if (response.ok) {
                try {
                    return await response.json();
                } catch {
                    throw Object.assign(new Error("Invalid provider JSON."), { code: "OFF_INVALID_JSON" });
                }
            }
            lastCode = `OFF_HTTP_${response.status}`;
            if (![408, 429].includes(response.status) && response.status < 500) break;
            const retryAfter = response.headers?.get?.("Retry-After");
            const retryAfterSeconds = Number(retryAfter);
            if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
                retryAfterMs = Math.min(retryAfterSeconds * 1000, 30000);
            } else if (retryAfter) {
                const retryAt = Date.parse(retryAfter);
                if (Number.isFinite(retryAt)) retryAfterMs = Math.min(Math.max(0, retryAt - Date.now()), 30000);
            }
        } catch (error) {
            lastCode = error?.code || "OFF_NETWORK_ERROR";
            if (lastCode === "OFF_INVALID_JSON") break;
        }
        if (attempt < attempts) await sleep(retryAfterMs || retryDelayMs * (2 ** (attempt - 1)));
    }
    throw Object.assign(new Error("Open Food Facts request failed after retries."), { code: lastCode });
}

export function createOpenFoodFactsClient({
    fetchImpl = globalThis.fetch,
    attempts = 3,
    retryDelayMs = 500,
    minRequestIntervalMs = 750,
    sleep = delay,
    userAgent = DEFAULT_USER_AGENT,
    now = () => new Date()
} = {}) {
    if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
    let lastRequestAt = 0;
    async function fetchJson(url) {
        const wait = minRequestIntervalMs - (Date.now() - lastRequestAt);
        if (wait > 0) await sleep(wait);
        lastRequestAt = Date.now();
        return requestJson(fetchImpl, url, { attempts, retryDelayMs, sleep, userAgent });
    }

    async function findForProduct(product, variants) {
        const barcodes = [...new Set(variants.map((variant) => normalizedBarcode(variant.barcode)).filter(Boolean))];
        if (barcodes.length > 1) return { record: null, reason: "multiple_variant_barcodes" };
        if (barcodes.length === 1) {
            if (!validGtin(barcodes[0])) return { record: null, reason: "invalid_gtin" };
            const url = new URL(`${OFF_BASE_URL}/api/v2/product/${encodeURIComponent(barcodes[0])}.json`);
            url.searchParams.set("fields", OFF_FIELDS);
            const response = await fetchJson(url);
            const record = response.product;
            if (response.status !== 1 || !record) return { record: null, reason: "gtin_not_found" };
            const match = matchProductIdentity(product, record, { barcode: barcodes[0], variant: variants[0] });
            return match.matched ? { record, match } : { record: null, reason: match.reason };
        }

        const variant = variants.length === 1 ? variants[0] : null;
        const query = [product.brand, product.title, variant?.title].filter(Boolean).join(" ");
        const url = new URL(`${OFF_BASE_URL}/cgi/search.pl`);
        url.searchParams.set("search_terms", query);
        url.searchParams.set("search_simple", "1");
        url.searchParams.set("action", "process");
        url.searchParams.set("json", "1");
        url.searchParams.set("page_size", "20");
        url.searchParams.set("fields", OFF_FIELDS);
        const response = await fetchJson(url);
        const candidates = Array.isArray(response.products) ? response.products : [];
        const exact = candidates.flatMap((record) => {
            const match = matchProductIdentity(product, record, { variant });
            return match.matched ? [{ record, match }] : [];
        });
        if (exact.length !== 1) return { record: null, reason: exact.length ? "ambiguous_exact_matches" : "no_exact_identity_match" };
        return exact[0];
    }

    return { findForProduct, now };
}

function ingredientDataMissing(product) {
    return product.ingredientStatus !== "verified"
        && !product.ingredientLabel
        && !(Array.isArray(product.ingredients) && product.ingredients.length);
}

function allergenDataMissing(product) {
    return product.allergenStatus !== "verified"
        && !product.allergenLabel
        && !(Array.isArray(product.allergens) && product.allergens.length);
}

function sameLabel(current, next) {
    if (!current || !next) return false;
    const withoutFetchTime = (label) => ({
        ...label,
        source: label.source ? { ...label.source, retrievedAt: undefined } : undefined
    });
    return JSON.stringify(withoutFetchTime(current)) === JSON.stringify(withoutFetchTime(next));
}

function increment(target, key) {
    target[key] = (target[key] || 0) + 1;
}

function labelPreview(product, parsed, match = {}) {
    return {
        productId: String(product._id),
        title: product.title,
        matchMethod: match.method || "unknown",
        source: parsed.source.provider,
        sourceId: parsed.source.sourceId,
        sourceUrl: parsed.source.sourceUrl,
        ingredientStatus: parsed.ingredientStatus,
        ingredientCount: parsed.ingredientLabel.entries.length,
        ingredientNames: parsed.ingredientLabel.entries.map((entry) => entry.name).slice(0, 30),
        allergenStatus: parsed.allergenStatus,
        allergens: parsed.allergens.map((entry) => ({ name: entry.name, status: entry.status, sourceTerm: entry.sourceTerm }))
    };
}

export async function seedProductIngredients(db, {
    dryRun = true,
    limit = 100,
    batchSize = 10,
    retryFailed = false,
    onlyMissing = true,
    sourceClient = createOpenFoodFactsClient(),
    now = () => new Date(),
    writeBackup
} = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new RangeError("limit must be an integer from 1 to 10000.");
    if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new RangeError("batchSize must be an integer from 1 to 100.");

    const productsCollection = db.collection("products");
    const totalProducts = await productsCollection.countDocuments({});
    const allProducts = await productsCollection.find({}).sort({ _id: 1 }).toArray();
    const eligible = allProducts.filter((product) => {
        if (retryFailed) return product.ingredientSeedState?.status === "failed";
        return !onlyMissing || ingredientDataMissing(product) || allergenDataMissing(product);
    });
    const candidates = eligible.slice(0, limit);
    const variants = candidates.length
        ? await db.collection("product_variants").find({ productId: { $in: candidates.map((product) => product._id) } }).toArray()
        : [];
    const variantsByProduct = new Map();
    for (const variant of variants) {
        const key = String(variant.productId);
        const items = variantsByProduct.get(key) || [];
        items.push(variant);
        variantsByProduct.set(key, items);
    }

    const report = {
        generatedAt: now().toISOString(),
        dryRun,
        totalExistingProducts: totalProducts,
        scanned: candidates.length,
        notSelected: Math.max(0, totalProducts - candidates.length),
        matched: 0,
        productsWithImportedIngredients: 0,
        productsWithAllergenInformation: 0,
        wouldImportIngredients: 0,
        wouldImportAllergenInformation: 0,
        stillUnverified: allProducts.filter((product) =>
            product.ingredientStatus !== "verified" || product.allergenStatus !== "verified"
        ).length,
        skipped: 0,
        failed: 0,
        preservedVerifiedRecords: 0,
        wouldUpdate: 0,
        imported: 0,
        sourceDistribution: {},
        skippedReasons: {},
        failures: [],
        preview: []
    };
    const changes = [];
    const failedProducts = [];
    const timestamp = now();

    for (let offset = 0; offset < candidates.length; offset += batchSize) {
        const batch = candidates.slice(offset, offset + batchSize);
        for (const product of batch) {
            const productVariants = variantsByProduct.get(String(product._id)) || [];
            try {
                const result = await sourceClient.findForProduct(product, productVariants);
                if (!result?.record) {
                    report.skipped += 1;
                    increment(report.skippedReasons, result?.reason || "no_match");
                    continue;
                }
                const parsed = parseOpenFoodFactsRecord(result.record, timestamp);
                report.matched += 1;
                increment(report.sourceDistribution, parsed.source.provider);
                const set = {};

                if (ingredientDataMissing(product)) {
                    set.ingredientLabel = parsed.ingredientLabel;
                    set.ingredientStatus = parsed.ingredientStatus;
                    if (parsed.hasIngredientData) report.wouldImportIngredients += 1;
                }
                if (allergenDataMissing(product)) {
                    set.allergenLabel = parsed.allergenLabel;
                    set.allergens = parsed.allergens;
                    set.allergenStatus = parsed.allergenStatus;
                    if (parsed.hasAllergenData) report.wouldImportAllergenInformation += 1;
                }
                if (set.ingredientLabel && sameLabel(product.ingredientLabel, set.ingredientLabel)) {
                    delete set.ingredientLabel;
                    delete set.ingredientStatus;
                }
                if (set.allergenLabel && sameLabel(product.allergenLabel, set.allergenLabel)) {
                    delete set.allergenLabel;
                    delete set.allergenStatus;
                }

                if (Object.keys(set).length) {
                    set.updatedAt = timestamp;
                    changes.push({
                        product,
                        set,
                        importsIngredients: Boolean(set.ingredientLabel && parsed.hasIngredientData),
                        importsAllergens: Boolean(set.allergenLabel && parsed.hasAllergenData)
                    });
                    report.wouldUpdate += 1;
                    report.preview.push(labelPreview(product, parsed, result.match));
                } else {
                    report.skipped += 1;
                    increment(report.skippedReasons, "existing_data_preserved");
                }
            } catch (error) {
                report.failed += 1;
                const code = error?.code || "SOURCE_PROCESSING_ERROR";
                report.failures.push({ productId: String(product._id), title: product.title, code });
                failedProducts.push({ product, code });
            }
        }
    }

    report.preservedVerifiedRecords = allProducts.filter((product) =>
        product.ingredientStatus === "verified" || product.allergenStatus === "verified"
    ).length;

    if (!dryRun && (changes.length || failedProducts.length)) {
        if (typeof writeBackup !== "function") throw new Error("A durable backup writer is required before applying product label changes.");
        await writeBackup({
            formatVersion: 1,
            createdAt: timestamp,
            products: [...changes, ...failedProducts.map((item) => ({ product: item.product }))].map(({ product }) => product)
        });
        for (const { product, set } of changes) {
            await productsCollection.updateOne(
                { _id: product._id },
                { $set: set, $unset: { ingredientSeedState: "" } }
            );
        }
        for (const { product, code } of failedProducts) {
            await productsCollection.updateOne({ _id: product._id }, {
                $set: { ingredientSeedState: { status: "failed", attemptedAt: timestamp, errorCode: code } }
            });
        }
        report.imported = changes.length;
        report.productsWithImportedIngredients = changes.filter((change) => change.importsIngredients).length;
        report.productsWithAllergenInformation = changes.filter((change) => change.importsAllergens).length;
    }

    return report;
}

export function serializeProductLabelBackup(snapshot) {
    return EJSON.stringify(snapshot, { relaxed: false });
}
