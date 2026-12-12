import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { catalogApi } from "../api/catalogApi.js";
import {
  useAddCartItem,
  useCart,
  useRemoveCartItem,
  useUpdateCartItem,
} from "../../cart/hooks/useCart.js";

function money(amountMinor, currency) {
  if (!Number.isSafeInteger(amountMinor) || !currency) return "Price unavailable";
  try {
    const digits = new Intl.NumberFormat(undefined, { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
    return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amountMinor / (10 ** digits));
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

function formatNetQuantity(quantity) {
  if (typeof quantity === "string") return quantity;
  if (quantity && Number.isFinite(quantity.amount) && typeof quantity.unit === "string") {
    return `${quantity.amount} ${quantity.unit}`;
  }
  return "";
}

function categoryId(category) {
  return String(category.id || category._id);
}

function categoryIcon(name = "") {
  const value = name.toLowerCase();
  if (/dairy|milk|probiotic|gut/.test(value)) return "🥛";
  if (/protein|amino|recovery/.test(value)) return "🥜";
  if (/vitamin|fruit|organic|superfood/.test(value)) return "🍊";
  if (/herbal|tea|infusion/.test(value)) return "🍵";
  if (/hydration|electrolyte/.test(value)) return "🥤";
  if (/snack|bar/.test(value)) return "🍎";
  if (/omega|healthy fat|\bseed|\bnuts?\b/.test(value)) return "🌰";
  return "🌿";
}

function imageUrl(product) {
  const image = product.images?.find((entry) => typeof entry?.url === "string" && /^https?:\/\//i.test(entry.url));
  return image?.url;
}

function useNearViewport(ref, enabled) {
  const [isNearViewport, setIsNearViewport] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    if (!enabled) return undefined;
    const element = ref.current;
    if (!element) return undefined;
    if (typeof IntersectionObserver === "undefined") return undefined;

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setIsNearViewport(true);
        observer.disconnect();
      }
    }, { rootMargin: "180px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled, ref]);

  return isNearViewport;
}

function ProductImage({ product, category }) {
  const containerRef = useRef(null);
  const source = imageUrl(product);
  const shouldLoad = useNearViewport(containerRef, Boolean(source));
  const [hasError, setHasError] = useState(false);
  const placeholder = categoryIcon(category || product.name);

  return (
    <div
      aria-label={source && shouldLoad && !hasError ? undefined : `Image for ${product.name}`}
      className="relative grid h-44 place-items-center overflow-hidden rounded-xl bg-gradient-to-br from-emerald-50 via-white to-lime-50"
      ref={containerRef}
      role={source && shouldLoad && !hasError ? undefined : "img"}
    >
      {source && shouldLoad && !hasError && (
        <img
          alt={product.images?.find((entry) => entry?.url === source)?.altText || product.name}
          className="absolute inset-0 h-full w-full object-contain p-3"
          decoding="async"
          loading="lazy"
          onError={() => setHasError(true)}
          src={source}
        />
      )}
      {(!source || !shouldLoad || hasError) && (
        <span aria-hidden="true" className="select-none text-7xl drop-shadow-sm">{placeholder}</span>
      )}
    </div>
  );
}

function AddToCartControl({ product, variant, cartItem, onOptimisticDelta }) {
  const add = useAddCartItem();
  const update = useUpdateCartItem();
  const remove = useRemoveCartItem();
  const [optimisticDelta, setOptimisticDelta] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const isPending = add.isPending || update.isPending || remove.isPending;
  const quantity = Math.max(0, (cartItem?.quantity || 0) + optimisticDelta);

  const price = variant
    ? money(variant.priceMinor - (variant.sellerDiscountMinor || 0), variant.listingCurrency)
    : "Unavailable";

  async function run(delta, action, variables, successMessage) {
    if (isPending || !variant) return;
    setFeedback(null);
    setOptimisticDelta(delta);
    onOptimisticDelta(delta);
    try {
      await action.mutateAsync(variables);
      setFeedback({ type: "success", text: successMessage });
    } catch (error) {
      setFeedback({ type: "error", text: error instanceof Error ? error.message : "The cart could not be updated." });
    } finally {
      onOptimisticDelta(-delta);
      setOptimisticDelta(0);
    }
  }

  function increase() {
    if (cartItem) {
      run(1, update, { itemId: cartItem.itemId, body: { quantity: quantity + 1 } }, "Cart updated.");
    } else {
      run(1, add, { productId: product.id, variantId: variant.id, quantity: 1 }, "Added to your cart.");
    }
  }

  function decrease() {
    if (!cartItem) return;
    if (quantity <= 1) {
      run(-1, remove, cartItem.itemId, "Cart updated.");
      return;
    }
    run(-1, update, { itemId: cartItem.itemId, body: { quantity: quantity - 1 } }, "Cart updated.");
  }

  return (
    <div className="mt-3">
      <button
        aria-label={`Quick add ${product.name} to cart`}
        className="absolute right-5 top-5 z-10 grid h-9 w-9 place-items-center rounded-full bg-emerald-600 text-xl font-medium text-white shadow-md transition hover:scale-105 hover:bg-emerald-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50"
        disabled={!variant || isPending}
        onClick={increase}
        type="button"
      >+</button>
      {quantity === 0 ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-lg font-bold tabular-nums text-slate-950">{price}</span>
          <button
            aria-label="Add to cart"
            className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold uppercase tracking-wide text-white transition hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!variant || isPending}
            onClick={increase}
            type="button"
          >
            + Add
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-lg font-bold tabular-nums text-slate-950">{price}</span>
          <div aria-label={`Quantity for ${product.name}`} className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-1" role="group">
            <button
              aria-label={`Decrease quantity for ${product.name}`}
              className="grid h-8 w-8 place-items-center rounded-md text-lg font-bold text-emerald-800 hover:bg-white disabled:opacity-50"
              disabled={isPending}
              onClick={decrease}
              type="button"
            >−</button>
            <span className="min-w-5 text-center text-sm font-bold tabular-nums" data-testid={`quantity-${product.id}`}>{quantity}</span>
            <button
              aria-label={`Increase quantity for ${product.name}`}
              className="grid h-8 w-8 place-items-center rounded-md text-lg font-bold text-emerald-800 hover:bg-white disabled:opacity-50"
              disabled={isPending}
              onClick={increase}
              type="button"
            >+</button>
          </div>
        </div>
      )}
      {feedback && <p className={`mt-2 text-xs ${feedback.type === "error" ? "text-rose-700" : "text-emerald-800"}`} role={feedback.type === "error" ? "alert" : "status"}>{feedback.text}</p>}
    </div>
  );
}

function ProductCard({ product, category, cart, onOptimisticDelta }) {
  const variant = product.variants?.[0];
  const cartItem = cart?.items?.find((item) => (
    item.product?.id === product.id && item.variant?.id === variant?.id
  ));
  const badge = product.demoData
    ? "DEMO DATA ONLY"
    : product.nutrition?.verificationStatus === "verified"
      ? "Nutrition verified"
      : category || "";

  return (
    <article className="group relative flex h-full flex-col rounded-2xl border border-slate-200/90 bg-white p-3 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-lg">
      {badge && <span className="absolute left-5 top-5 z-10 max-w-[70%] truncate rounded-full border border-emerald-100 bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-emerald-900 shadow-sm">{badge}</span>}
      <Link aria-label={`View ${product.name}`} className="block overflow-hidden rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700" to={`/buyer/products/${product.id}`}>
        <ProductImage category={category} product={product} />
      </Link>
      <div className="flex flex-1 flex-col pt-3">
        <p className="min-h-4 truncate text-[11px] font-medium text-slate-500">{product.brand || product.seller?.companyName || "NutriCart pick"}</p>
        <Link className="mt-1 line-clamp-2 min-h-11 font-semibold leading-5 text-slate-900 hover:text-emerald-800" to={`/buyer/products/${product.id}`}>{product.name}</Link>
        {formatNetQuantity(product.netQuantity) && <p className="mt-0.5 text-xs text-slate-500">{formatNetQuantity(product.netQuantity)}</p>}
        <div className="mt-auto pt-2">
          {variant?.sellerDiscountMinor > 0 && <p className="text-xs text-slate-500"><del>{money(variant.priceMinor, variant.listingCurrency)}</del></p>}
          <AddToCartControl cartItem={cartItem} onOptimisticDelta={onOptimisticDelta} product={product} variant={variant} />
        </div>
      </div>
    </article>
  );
}

function ProductCardSkeleton() {
  return (
    <div aria-hidden="true" className="animate-pulse rounded-2xl border border-slate-200 bg-white p-3">
      <div className="h-44 rounded-xl bg-slate-200" />
      <div className="mt-4 h-3 w-1/3 rounded bg-slate-200" />
      <div className="mt-2 h-4 w-4/5 rounded bg-slate-200" />
      <div className="mt-2 h-4 w-2/3 rounded bg-slate-200" />
      <div className="mt-4 flex justify-between">
        <div className="h-6 w-16 rounded bg-slate-200" />
        <div className="h-9 w-20 rounded-lg bg-slate-200" />
      </div>
    </div>
  );
}

function LoadingGrid() {
  return (
    <div aria-label="Loading products" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" role="status">
      {Array.from({ length: 4 }, (_, index) => <ProductCardSkeleton key={index} />)}
      <span className="sr-only">Loading products…</span>
    </div>
  );
}

function sectionProducts(products, categoryNames) {
  const freshPattern = /fresh|produce|fruit|vegetable|greens/i;
  const freshIds = new Set(products
    .filter((product) => freshPattern.test(categoryNames.get(product.categoryId) || ""))
    .map((product) => product.id));
  const nonFresh = products.filter((product) => !freshIds.has(product.id));
  const featured = (nonFresh.length ? nonFresh : products).slice(0, 3);
  const featuredIds = new Set(featured.map((product) => product.id));
  const fresh = products.filter((product) => freshIds.has(product.id) && !featuredIds.has(product.id));
  const essentials = products.filter((product) => !freshIds.has(product.id) && !featuredIds.has(product.id));
  return [
    { id: "nutrition-picks", title: "Featured nutrition", items: featured },
    { id: "essentials", title: "Nutrient-dense essentials", items: essentials },
    { id: "fresh-picks", title: "Farm-to-table fresh", items: fresh },
  ].filter((section) => section.items.length > 0);
}

export function ProductBrowsePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const searchText = searchParams.get("q") || "";
  const [debouncedSearch, setDebouncedSearch] = useState(searchText.trim());
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const outletContext = useOutletContext();
  const onOptimisticDelta = outletContext?.adjustPendingCartCount || (() => {});
  const cartQuery = useCart();
  const categoriesQuery = useQuery({
    queryKey: ["catalog", "categories"],
    queryFn: ({ signal }) => catalogApi.listCategories(signal),
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchText.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const trimmedSearch = debouncedSearch.trim();
  const apiSearch = trimmedSearch.length >= 2 ? trimmedSearch : undefined;
  const productsQuery = useQuery({
    queryKey: ["catalog", "products", { categoryId: selectedCategoryId || undefined, q: apiSearch }],
    queryFn: ({ signal }) => {
      const params = {};
      if (selectedCategoryId) params.categoryId = selectedCategoryId;
      if (apiSearch) params.q = apiSearch;
      return catalogApi.listProducts(params, signal);
    },
  });

  const categoryList = categoriesQuery.data || [];
  const categoryNames = new Map(categoryList.map((category) => [categoryId(category), category.name]));
  const products = productsQuery.data?.items || [];
  const visibleProducts = trimmedSearch.length === 1
    ? products.filter((product) => `${product.name} ${product.brand || ""}`.toLowerCase().includes(trimmedSearch.toLowerCase()))
    : products;
  const sections = trimmedSearch ? [{ id: "search-results", title: "Search results", items: visibleProducts }] : sectionProducts(visibleProducts, categoryNames);
  const isDebouncing = searchText.trim() !== debouncedSearch;
  const isLoading = productsQuery.isPending || productsQuery.isFetching || isDebouncing;
  const cart = cartQuery.data;

  function clearFilters() {
    setSelectedCategoryId("");
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("q");
      return next;
    }, { replace: true });
  }

  return (
    <main className="mx-auto max-w-[1440px] px-4 pb-10 pt-5 sm:px-6 lg:pt-7">
      <section aria-label="Product categories" className="mb-6">
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-800">Shop by category</p>
          <p className="text-xs text-slate-500">{isLoading ? "Loading products..." : `${productsQuery.data?.total ?? visibleProducts.length} products`}</p>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-2" id="category-filters">
          <button
            aria-pressed={!selectedCategoryId}
            className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition ${!selectedCategoryId ? "border-emerald-700 bg-emerald-700 text-white shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50"}`}
            onClick={() => setSelectedCategoryId("")}
            type="button"
          >🌿 All products</button>
          {categoriesQuery.isPending && Array.from({ length: 5 }, (_, index) => <span aria-hidden="true" className="h-10 w-32 shrink-0 animate-pulse rounded-full bg-slate-200" key={index} />)}
          {categoryList.map((category) => {
            const id = categoryId(category);
            const active = selectedCategoryId === id;
            return (
              <button
                aria-pressed={active}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition ${active ? "border-emerald-700 bg-emerald-700 text-white shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50"}`}
                key={id}
                onClick={() => setSelectedCategoryId(id)}
                type="button"
              >
                <span aria-hidden="true">{categoryIcon(category.name)}</span>{category.name}
              </button>
            );
          })}
        </div>
        {categoriesQuery.isError && <p className="mt-1 text-xs text-rose-700" role="alert">Categories could not be loaded: {categoriesQuery.error.message}</p>}
      </section>

      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-800">Nutrition-led grocery shopping</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">{trimmedSearch ? "Search products" : "Good food for every day"}</h1>
          <p className="mt-1 text-sm text-slate-600">Choose from published products and verified nutrition details.</p>
        </div>
        <Link className="rounded-full border border-emerald-200 bg-white px-4 py-2 text-sm font-semibold text-emerald-800 shadow-sm transition hover:bg-emerald-50" to="/buyer/cart">View cart</Link>
      </div>

      {productsQuery.isError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800" role="alert">{productsQuery.error.message}</div>
      )}

      {isLoading && !productsQuery.isError && <LoadingGrid />}

      {!isLoading && !productsQuery.isError && visibleProducts.length === 0 && (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span aria-hidden="true" className="text-4xl">🌱</span>
          <h2 className="mt-3 text-lg font-semibold text-slate-900">{trimmedSearch ? "No matching products" : "No products in this category yet"}</h2>
          <p className="mt-1 text-sm text-slate-600">{trimmedSearch ? `Try another search for “${trimmedSearch}”.` : "Try another category or browse all products."}</p>
          {(trimmedSearch || selectedCategoryId) && (
            <button className="mt-4 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800" onClick={clearFilters} type="button">Browse all products</button>
          )}
        </section>
      )}

      {!isLoading && !productsQuery.isError && visibleProducts.length > 0 && (
        <div className="space-y-8" id="products">
          {sections.map((section) => (
            <section aria-labelledby={`${section.id}-heading`} className="scroll-mt-36" id={section.id} key={section.id}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-sm font-extrabold uppercase tracking-[0.11em] text-slate-900 sm:text-base" id={`${section.id}-heading`}>{section.title}</h2>
                {section.items.length > 3 && <span className="text-xs font-medium text-emerald-800">{section.items.length} products</span>}
              </div>
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {section.items.map((product) => (
                  <li key={product.id}>
                    <ProductCard
                      cart={cart}
                      category={categoryNames.get(product.categoryId)}
                      onOptimisticDelta={onOptimisticDelta}
                      product={product}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
