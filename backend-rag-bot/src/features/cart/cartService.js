import { ObjectId } from "mongodb";
import { createInventoryService } from "../inventory/inventoryService.js";

const MAX_CART_QUANTITY = 100;
const MAX_CART_LINES = 100;

export class CartError extends Error {
    constructor(status, message, code = "CART_ERROR") {
        super(message);
        this.name = "CartError";
        this.status = status;
        this.code = code;
    }
}

function objectId(value, label) {
    if (!ObjectId.isValid(value)) throw new CartError(400, `${label} must be a valid ID.`, "INVALID_INPUT");
    return new ObjectId(value);
}

function validQuantity(value) {
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_CART_QUANTITY) {
        throw new CartError(400, `quantity must be a whole number from 1 to ${MAX_CART_QUANTITY}.`, "INVALID_QUANTITY");
    }
    return value;
}

export function validCartPricing(variant) {
    const priceMinor = variant.priceMinor;
    const sellerDiscountMinor = variant.sellerDiscountMinor ?? 0;
    const currency = variant.listingCurrency;
    if (!Number.isSafeInteger(priceMinor) || priceMinor < 0
        || !Number.isSafeInteger(sellerDiscountMinor) || sellerDiscountMinor < 0 || sellerDiscountMinor > priceMinor
        || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
        throw new CartError(503, "Product pricing is temporarily unavailable.", "INVALID_CATALOG_PRICE");
    }
    return { originalPriceMinor: priceMinor, discountMinor: sellerDiscountMinor, effectivePriceMinor: priceMinor - sellerDiscountMinor, currency };
}

export async function getEligibleCartVariant(db, productIdValue, variantIdValue, session) {
    const productId = productIdValue ? objectId(productIdValue, "productId") : null;
    const variantId = objectId(variantIdValue, "variantId");
    const options = session ? { session } : undefined;
    const variant = await db.collection("product_variants").findOne({ _id: variantId, ...(productId ? { productId } : {}), status: "active" }, options);
    if (!variant) throw new CartError(404, "An active variant for this product was not found.", "VARIANT_UNAVAILABLE");
    const product = await db.collection("products").findOne({
        _id: variant.productId,
        sellerId: variant.sellerId,
        status: "published",
        approvalStatus: "approved"
    }, options);
    if (!product || product.deletedAt || product.suspendedAt) {
        throw new CartError(409, "This product is not currently available.", "PRODUCT_UNAVAILABLE");
    }
    const seller = await db.collection("seller_profiles").findOne({ _id: variant.sellerId, verificationStatus: "approved" }, options);
    if (!seller || seller.suspendedAt) throw new CartError(409, "This seller is not currently available.", "SELLER_UNAVAILABLE");
    const sellerUser = seller.userId ? await db.collection("users").findOne({ _id: seller.userId, status: "active" }, options) : null;
    if (seller.userId && !sellerUser) throw new CartError(409, "This seller is not currently available.", "SELLER_UNAVAILABLE");
    return { product, variant, seller, pricing: validCartPricing(variant) };
}

function versionFilter(cart) {
    return cart.version === undefined
        ? { $or: [{ version: { $exists: false } }, { version: 0 }] }
        : { version: cart.version };
}

export function createCartService({ getDb, now = () => new Date() }) {
    const inventory = createInventoryService({ getDb, now });

    async function database() {
        if (typeof getDb !== "function") throw new CartError(503, "Cart service is temporarily unavailable.", "CART_UNAVAILABLE");
        return getDb();
    }

    async function ensureCart(db, buyerId) {
        let cart = await db.collection("carts").findOne({ buyerId });
        if (cart) return cart;
        const timestamp = now();
        const candidate = { buyerId, items: [], version: 0, createdAt: timestamp, updatedAt: timestamp };
        try {
            const result = await db.collection("carts").insertOne(candidate);
            candidate._id = result.insertedId;
            return candidate;
        } catch (error) {
            if (error?.code !== 11000) throw error;
            cart = await db.collection("carts").findOne({ buyerId });
            if (cart) return cart;
            throw error;
        }
    }

    async function mutate(buyerIdValue, transform) {
        const db = await database();
        const buyerId = objectId(buyerIdValue, "buyerId");
        for (let attempt = 0; attempt < 6; attempt += 1) {
            const storedCart = await ensureCart(db, buyerId);
            const expectedVersion = versionFilter({ version: storedCart.version });
            const cart = { ...storedCart, items: (storedCart.items || []).map((item) => ({ ...item })) };
            const outcome = await transform(db, cart);
            if (outcome.noChange) return outcome.value;
            const filter = { _id: storedCart._id, buyerId, ...expectedVersion };
            const result = await db.collection("carts").updateOne(filter, {
                $set: { items: outcome.items, updatedAt: now() },
                $inc: { version: 1 }
            });
            if (result.modifiedCount === 1) return outcome.value;
        }
        throw new CartError(409, "The cart changed during this request. Reload and try again.", "CART_CONFLICT");
    }

    async function requireAvailability(variantId, quantity, sellerId) {
        const { availableQuantity } = await inventory.getVariantAvailability(variantId, sellerId);
        if (quantity > availableQuantity) {
            throw new CartError(409, "There is not enough available stock for that quantity.", "INSUFFICIENT_STOCK");
        }
        return availableQuantity;
    }

    async function getCart(buyerIdValue) {
        const db = await database();
        const buyerId = objectId(buyerIdValue, "buyerId");
        const cart = await ensureCart(db, buyerId);
        const items = await Promise.all((cart.items || []).map(async (item) => {
            let result = {
                itemId: String(item.itemId || item.variantId),
                productId: item.productId ? String(item.productId) : null,
                variantId: String(item.variantId),
                sellerId: item.sellerId ? String(item.sellerId) : null,
                quantity: item.quantity,
                addedAt: item.addedAt,
                updatedAt: item.updatedAt || item.addedAt,
                snapshotUnitPriceMinor: item.snapshotUnitPriceMinor ?? null,
                snapshotCurrency: item.snapshotCurrency || null,
                availabilityStatus: "unavailable",
                availabilityReason: "Product or variant is no longer available.",
                product: null,
                variant: null,
                seller: null,
                currentPricing: null,
                priceChanged: false,
                priceChangeType: "unavailable"
            };
            try {
                const details = await getEligibleCartVariant(db, item.productId, item.variantId);
                const availability = await inventory.getVariantAvailability(item.variantId, details.variant.sellerId);
                let availabilityStatus = "available";
                let availabilityReason = "";
                if (availability.availableQuantity === 0) {
                    availabilityStatus = "out_of_stock";
                    availabilityReason = "This item is currently out of stock.";
                } else if (availability.availableQuantity < item.quantity) {
                    availabilityStatus = "insufficient_stock";
                    availabilityReason = `Only ${availability.availableQuantity} unit${availability.availableQuantity === 1 ? " is" : "s are"} currently available.`;
                }
                const pricing = details.pricing;
                const lineTotalMinor = pricing.effectivePriceMinor * item.quantity;
                if (!Number.isSafeInteger(lineTotalMinor)) throw new CartError(409, "This cart line exceeds the supported monetary range.", "LINE_TOTAL_OUT_OF_RANGE");
                const hasSnapshot = Number.isSafeInteger(item.snapshotUnitPriceMinor) && typeof item.snapshotCurrency === "string";
                const priceChanged = !hasSnapshot || item.snapshotUnitPriceMinor !== pricing.effectivePriceMinor || item.snapshotCurrency !== pricing.currency;
                const priceChangeType = item.snapshotCurrency && item.snapshotCurrency !== pricing.currency
                    ? "currency_changed"
                    : !hasSnapshot ? "snapshot_missing"
                        : !priceChanged ? "unchanged"
                        : pricing.effectivePriceMinor > item.snapshotUnitPriceMinor ? "increased" : "decreased";
                result = {
                    ...result,
                    sellerId: String(details.variant.sellerId),
                    availabilityStatus,
                    availabilityReason,
                    product: { id: String(details.product._id), name: details.product.title, brand: details.product.brand || "", images: details.product.images || [] },
                    variant: { id: String(details.variant._id), name: details.variant.name || "", sku: details.variant.sku, attributes: details.variant.attributes || {} },
                    seller: { id: String(details.seller._id), companyName: details.seller.companyName },
                    currentPricing: {
                        originalPriceMinor: pricing.originalPriceMinor,
                        discountMinor: pricing.discountMinor,
                        effectivePriceMinor: pricing.effectivePriceMinor,
                        currency: pricing.currency,
                        lineTotalMinor
                    },
                    availableQuantity: availability.availableQuantity,
                    priceChanged,
                    priceChangeType
                };
            } catch (error) {
                if (!(error instanceof CartError) || !["VARIANT_UNAVAILABLE", "PRODUCT_UNAVAILABLE", "SELLER_UNAVAILABLE"].includes(error.code)) throw error;
                result.availabilityReason = error.message;
                result.availabilityStatus = error.code === "VARIANT_UNAVAILABLE" ? "variant_unavailable"
                    : error.code === "SELLER_UNAVAILABLE" ? "seller_unavailable" : "product_unavailable";
            }
            return result;
        }));
        const currencySubtotals = {};
        for (const item of items) {
            if (!item.currentPricing || item.availabilityStatus !== "available") continue;
            const { currency, lineTotalMinor } = item.currentPricing;
            const subtotal = (currencySubtotals[currency] || 0) + lineTotalMinor;
            if (!Number.isSafeInteger(subtotal)) throw new CartError(409, "This currency subtotal exceeds the supported monetary range.", "SUBTOTAL_OUT_OF_RANGE");
            currencySubtotals[currency] = subtotal;
        }
        return { cartId: String(cart._id), version: cart.version || 0, items, currencySubtotals, updatedAt: cart.updatedAt };
    }

    async function addItem(buyerIdValue, input) {
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new CartError(400, "Cart item details are required.", "INVALID_INPUT");
        const quantity = validQuantity(input.quantity);
        return mutate(buyerIdValue, async (db, cart) => {
            const details = await getEligibleCartVariant(db, input.productId, input.variantId);
            const currentIndex = cart.items.findIndex((item) => String(item.variantId) === String(details.variant._id));
            const existing = currentIndex >= 0 ? cart.items[currentIndex] : null;
            if (existing && (existing.snapshotUnitPriceMinor !== details.pricing.effectivePriceMinor || existing.snapshotCurrency !== details.pricing.currency)) {
                throw new CartError(409, "Review and acknowledge the current price before adding more of this item.", "PRICE_ACKNOWLEDGMENT_REQUIRED");
            }
            const nextQuantity = quantity + (existing?.quantity || 0);
            validQuantity(nextQuantity);
            await requireAvailability(details.variant._id, nextQuantity, details.variant.sellerId);
            const timestamp = now();
            const line = {
                ...(existing || {}),
                itemId: existing ? (existing.itemId || details.variant._id) : new ObjectId(),
                productId: details.product._id,
                variantId: details.variant._id,
                sellerId: details.variant.sellerId,
                quantity: nextQuantity,
                snapshotUnitPriceMinor: details.pricing.effectivePriceMinor,
                snapshotCurrency: details.pricing.currency,
                addedAt: existing ? existing.addedAt : timestamp,
                updatedAt: timestamp
            };
            if (currentIndex >= 0) cart.items[currentIndex] = line;
            else {
                if (cart.items.length >= MAX_CART_LINES) throw new CartError(409, `A cart can contain at most ${MAX_CART_LINES} distinct items.`, "CART_LIMIT_REACHED");
                cart.items.push(line);
            }
            return { items: cart.items, value: true };
        }).then(() => getCart(buyerIdValue));
    }

    async function updateItem(buyerIdValue, itemIdValue, input) {
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new CartError(400, "Cart item update is required.", "INVALID_INPUT");
        const allowed = new Set(["quantity", "acknowledgePriceChange", "expectedCurrentPriceMinor", "expectedCurrentCurrency"]);
        if (Object.keys(input).some((key) => !allowed.has(key)) || Object.keys(input).length === 0) throw new CartError(400, "Cart item update contains unsupported fields.", "INVALID_INPUT");
        if (Object.hasOwn(input, "acknowledgePriceChange") && input.acknowledgePriceChange !== true) throw new CartError(400, "acknowledgePriceChange must be true when supplied.", "INVALID_INPUT");
        const quantity = Object.hasOwn(input, "quantity") ? validQuantity(input.quantity) : undefined;
        let itemId;
        try { itemId = objectId(itemIdValue, "itemId"); }
        catch { throw new CartError(404, "Cart item was not found.", "CART_ITEM_NOT_FOUND"); }

        return mutate(buyerIdValue, async (db, cart) => {
            const index = cart.items.findIndex((item) => String(item.itemId || item.variantId) === String(itemId));
            if (index < 0) throw new CartError(404, "Cart item was not found.", "CART_ITEM_NOT_FOUND");
            const item = { ...cart.items[index] };
            const details = await getEligibleCartVariant(db, item.productId, item.variantId);
            item.productId = details.variant.productId;
            item.sellerId = details.variant.sellerId;
            item.itemId ||= details.variant._id;
            if (input.acknowledgePriceChange) {
                if (!Number.isSafeInteger(input.expectedCurrentPriceMinor) || input.expectedCurrentPriceMinor < 0
                    || typeof input.expectedCurrentCurrency !== "string" || !/^[A-Z]{3}$/.test(input.expectedCurrentCurrency)) {
                    throw new CartError(400, "Expected current price and currency are required for acknowledgment.", "INVALID_ACKNOWLEDGMENT");
                }
                if (details.pricing.effectivePriceMinor !== input.expectedCurrentPriceMinor || details.pricing.currency !== input.expectedCurrentCurrency) {
                    throw new CartError(409, "The price changed again. Review the current price before acknowledging it.", "STALE_PRICE_ACKNOWLEDGMENT");
                }
                item.snapshotUnitPriceMinor = details.pricing.effectivePriceMinor;
                item.snapshotCurrency = details.pricing.currency;
            } else if (Object.hasOwn(input, "expectedCurrentPriceMinor") || Object.hasOwn(input, "expectedCurrentCurrency")) {
                throw new CartError(400, "Expected price fields are only valid when acknowledging a price change.", "INVALID_INPUT");
            }
            const nextQuantity = quantity ?? item.quantity;
            if (quantity !== undefined) await requireAvailability(item.variantId, nextQuantity, details.variant.sellerId);
            item.quantity = nextQuantity;
            item.updatedAt = now();
            cart.items[index] = item;
            return { items: cart.items, value: true };
        }).then(() => getCart(buyerIdValue));
    }

    async function removeItem(buyerIdValue, itemIdValue) {
        let itemId;
        try { itemId = objectId(itemIdValue, "itemId"); }
        catch { throw new CartError(404, "Cart item was not found.", "CART_ITEM_NOT_FOUND"); }
        await mutate(buyerIdValue, async (_db, cart) => {
            const items = cart.items.filter((item) => String(item.itemId || item.variantId) !== String(itemId));
            if (items.length === cart.items.length) throw new CartError(404, "Cart item was not found.", "CART_ITEM_NOT_FOUND");
            return { items, value: true };
        });
        return getCart(buyerIdValue);
    }

    async function clearCart(buyerIdValue) {
        await mutate(buyerIdValue, async (_db, cart) => ({ items: [], value: true, noChange: cart.items.length === 0 }));
        return getCart(buyerIdValue);
    }

    return { getCart, addItem, updateItem, removeItem, clearCart };
}
