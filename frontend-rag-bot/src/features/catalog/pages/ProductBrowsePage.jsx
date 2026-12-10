import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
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

function AddToCart({ product }) {
  const mutation = useAddCartItem();
  const variant = product.variants?.[0];
  const price = variant ? variant.priceMinor - (variant.sellerDiscountMinor || 0) : null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <span className="font-semibold text-slate-900">
        {variant ? <>{variant.sellerDiscountMinor > 0 && <><del className="mr-2 text-sm font-normal text-slate-500">{money(variant.priceMinor, variant.listingCurrency)}</del><span className="sr-only">Discounted price </span></>}{money(price, variant.listingCurrency)}</> : "Unavailable"}
      </span>
      <button
        className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={!variant || mutation.isPending}
        onClick={() => mutation.mutate({ productId: product.id, variantId: variant.id, quantity: 1 })}
        type="button"
      >
        {mutation.isPending ? "Adding…" : "Add to cart"}
      </button>
      {mutation.error && <p className="w-full text-sm text-rose-700" role="alert">{mutation.error.message}</p>}
      {mutation.isSuccess && <p className="w-full text-sm text-emerald-800" role="status">Added to your cart.</p>}
    </div>
  );
}

export function ProductBrowsePage() {
  const query = useQuery({ queryKey: ["catalog", "products"], queryFn: ({ signal }) => catalogApi.listProducts({}, signal) });
  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div><p className="text-sm font-semibold uppercase tracking-wide text-emerald-800">Marketplace</p><h1 className="mt-1 text-3xl font-bold">Shop products</h1></div>
        <Link className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-100" to="/buyer/cart">View cart</Link>
      </div>
      {query.isPending && <p role="status">Loading products…</p>}
      {query.isError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-rose-800" role="alert">{query.error.message}</div>}
      {query.isSuccess && query.data.items.length === 0 && <p className="rounded-lg border border-slate-200 bg-white p-6">No published products are available yet.</p>}
      {query.isSuccess && query.data.items.length > 0 && (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {query.data.items.map((product) => (
            <li className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm" key={product.id}>
              <Link className="font-semibold text-slate-900 hover:text-emerald-800" to={`/buyer/products/${product.id}`}>{product.name}</Link>
              <p className="mt-1 text-sm text-slate-600">{product.brand || ""}{product.seller?.companyName ? ` · ${product.seller.companyName}` : ""}</p>
              <AddToCart product={product} />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
