import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { catalogApi } from "../api/catalogApi.js";
import { useAddCartItem } from "../../cart/hooks/useCart.js";

function money(amountMinor, currency) {
  if (!Number.isSafeInteger(amountMinor) || !currency) return "Price unavailable";
  try {
    const digits = new Intl.NumberFormat(undefined, { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amountMinor / (10 ** digits));
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

export function ProductDetailPage() {
  const { productId } = useParams();
  const [variantId, setVariantId] = useState("");
  const productQuery = useQuery({ queryKey: ["catalog", "product", productId], queryFn: ({ signal }) => catalogApi.getProduct(productId, signal) });
  const addMutation = useAddCartItem();
  const product = productQuery.data;
  const selectedVariantId = product?.variants?.some((entry) => entry.id === variantId) ? variantId : product?.variants?.[0]?.id;
  const variant = product?.variants?.find((entry) => entry.id === selectedVariantId);
  const priceMinor = variant ? variant.priceMinor - (variant.sellerDiscountMinor || 0) : null;
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <Link className="text-sm font-semibold text-emerald-800 hover:underline" to="/buyer">← Back to products</Link>
      {productQuery.isPending && <p className="mt-6" role="status">Loading product…</p>}
      {productQuery.isError && <p className="mt-6 rounded-lg bg-rose-50 p-4 text-rose-800" role="alert">{productQuery.error.message}</p>}
      {product && (
        <article className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <p className="text-sm font-medium text-slate-600">{product.brand} · {product.seller?.companyName}</p>
          <h1 className="mt-2 text-3xl font-bold">{product.name}</h1>
          {product.demoData && <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-medium text-amber-950" role="note">DEMO DATA ONLY: ingredient and allergen labels are synthetic, not based on this product&apos;s packaging, and must not be used for real purchase or allergy-safety decisions.</p>}
          {product.description && <p className="mt-4 leading-7 text-slate-700">{product.description}</p>}
          {product.variants?.length > 1 && (
            <label className="mt-6 block text-sm font-medium text-slate-800">
              Variant
              <select className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3" value={selectedVariantId} onChange={(event) => setVariantId(event.target.value)}>
                {product.variants.map((entry) => <option key={entry.id} value={entry.id}>{entry.name || entry.sku}</option>)}
              </select>
            </label>
          )}
          {variant && <p className="mt-5 text-xl font-bold">{variant.sellerDiscountMinor > 0 && <del className="mr-2 text-base font-normal text-slate-500">{money(variant.priceMinor, variant.listingCurrency)}</del>}{money(priceMinor, variant.listingCurrency)}</p>}
          <button className="mt-5 rounded-lg bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50" disabled={!variant || addMutation.isPending} onClick={() => addMutation.mutate({ productId: product.id, variantId: variant.id, quantity: 1 })} type="button">
            {addMutation.isPending ? "Adding…" : "Add to cart"}
          </button>
          {addMutation.error && <p className="mt-3 text-sm text-rose-700" role="alert">{addMutation.error.message}</p>}
          {addMutation.isSuccess && <p className="mt-3 text-sm text-emerald-800" role="status">Added to your cart.</p>}
        </article>
      )}
    </main>
  );
}
