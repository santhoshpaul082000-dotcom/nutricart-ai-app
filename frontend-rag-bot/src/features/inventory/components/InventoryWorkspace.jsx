import { useState } from "react";
import {
  useCreateInventoryBatch,
  useInventory,
  useSellerVariants,
  useUpdateInventoryBatch,
} from "../hooks/useInventory.js";

function ErrorMessage({ error }) {
  if (!error) return null;
  const message = error.status === 401
    ? "Your session is missing or expired. Sign in and try again."
    : error.status === 403
      ? "This action is not allowed for your account."
      : error.status === 404
        ? "This inventory batch is no longer available to your account."
        : error.status === 409
          ? "The batch changed or the requested quantity is unavailable. Reload the inventory and try again."
          : error.message || "Inventory could not be loaded. Try again.";
  return <p className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{message}</p>;
}

function StatusBadge({ status }) {
  const classes = status === "active" ? "bg-emerald-100 text-emerald-800"
    : status === "quarantined" ? "bg-amber-100 text-amber-900"
      : "bg-slate-200 text-slate-700";
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${classes}`}>{status}</span>;
}

function BatchTable({ batches, selectedId, role, onSelect }) {
  if (!batches.length) return <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">No inventory batches yet.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
          <tr><th className="px-4 py-3">Lot</th><th className="px-4 py-3">Variant</th><th className="px-4 py-3">Available</th><th className="px-4 py-3">Reserved</th><th className="px-4 py-3">Expiry</th><th className="px-4 py-3">Status</th><th className="px-4 py-3"><span className="sr-only">Actions</span></th></tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {batches.map((batch) => (
            <tr className={selectedId === batch.id ? "bg-emerald-50/60" : ""} key={batch.id}>
              <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-900">{batch.lotCode}</td>
              <td className="max-w-56 truncate px-4 py-3 text-slate-700" title={batch.variantId}>{batch.variantId}</td>
              <td className="px-4 py-3 tabular-nums">{batch.availableQuantity}</td>
              <td className="px-4 py-3 tabular-nums">{batch.reservedQuantity}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-700">{batch.expiryDate ? new Date(batch.expiryDate).toLocaleDateString() : "—"}</td>
              <td className="px-4 py-3"><StatusBadge status={batch.status} /></td>
              <td className="whitespace-nowrap px-4 py-3 text-right">
                {batch.status !== "expired" && (role === "seller" || batch.permissions?.includes("inventory:update") || batch.permissions?.includes("batches:manage"))
                  && <button className="font-semibold text-emerald-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700" onClick={() => onSelect(batch)} type="button">
                    {selectedId === batch.id ? "Selected" : "Update"}
                  </button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CreateBatchForm({ variants, createMutation }) {
  async function submit(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const expiryDate = form.get("expiryDate");
    try {
      await createMutation.mutateAsync({
        variantId: form.get("variantId"),
        lotCode: form.get("lotCode").trim(),
        receivedQuantity: Number(form.get("receivedQuantity")),
        ...(expiryDate ? { expiryDate: new Date(`${expiryDate}T00:00:00.000Z`).toISOString() } : {}),
      });
    } catch {
      return;
    }
    formElement.reset();
  }

  return (
    <form className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-2" onSubmit={submit}>
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">Product variant
        <select className="rounded-lg border border-slate-300 bg-white px-3 py-2.5" name="variantId" required defaultValue="">
          <option value="" disabled>Select a variant</option>
          {variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.productTitle} · {variant.sku}</option>)}
        </select>
      </label>
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">Lot code
        <input className="rounded-lg border border-slate-300 px-3 py-2.5" maxLength={100} name="lotCode" required />
      </label>
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">Received quantity
        <input className="rounded-lg border border-slate-300 px-3 py-2.5" min="1" max="10000000" name="receivedQuantity" required type="number" />
      </label>
      <label className="grid gap-1.5 text-sm font-medium text-slate-800">Expiry date <span className="font-normal text-slate-500">(optional)</span>
        <input className="rounded-lg border border-slate-300 px-3 py-2.5" name="expiryDate" type="date" />
      </label>
      <div className="md:col-span-2">
        <ErrorMessage error={createMutation.error} />
        <button className="mt-3 rounded-lg bg-emerald-700 px-4 py-2.5 font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60" disabled={createMutation.isPending || variants.length === 0} type="submit">
          {createMutation.isPending ? "Creating…" : "Create batch"}
        </button>
        {variants.length === 0 && <p className="mt-2 text-sm text-slate-600">Add an active product variant before creating inventory.</p>}
      </div>
    </form>
  );
}

function UpdateBatchForm({ batch, role, updateMutation, onRefresh }) {
  const isSeller = role === "seller";
  const canAdjustQuantity = isSeller || batch.permissions?.includes("inventory:update");
  const canManageDetails = isSeller || batch.permissions?.includes("batches:manage");
  async function submit(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const availableDelta = form.get("availableDelta");
    const expiryDate = form.get("expiryDate");
    const body = { expectedVersion: batch.version, reason: form.get("reason").trim() };
    if (canAdjustQuantity && availableDelta) body.availableDelta = Number(availableDelta);
    if (canManageDetails) {
      body.lotCode = form.get("lotCode").trim();
      const status = form.get("status");
      if (status !== "unchanged") body.status = status;
      if (expiryDate) body.expiryDate = new Date(`${expiryDate}T00:00:00.000Z`).toISOString();
    }
    try {
      await updateMutation.mutateAsync({ batchId: batch.id, body });
    } catch {
      return;
    }
    formElement.reset();
  }

  return (
    <form className="grid gap-4 rounded-xl border border-emerald-200 bg-emerald-50/50 p-5 md:grid-cols-2" onSubmit={submit}>
      <h2 className="text-lg font-semibold md:col-span-2">Update lot {batch.lotCode}</h2>
      {canAdjustQuantity && <label className="grid gap-1.5 text-sm font-medium text-slate-800">Available quantity adjustment
        <input className="rounded-lg border border-slate-300 bg-white px-3 py-2.5" name="availableDelta" step="1" type="number" placeholder="Use positive or negative amount" />
      </label>}
      {canManageDetails && <>
        <label className="grid gap-1.5 text-sm font-medium text-slate-800">Lot code
          <input className="rounded-lg border border-slate-300 bg-white px-3 py-2.5" defaultValue={batch.lotCode} maxLength={100} name="lotCode" required />
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-slate-800">Expiry date <span className="font-normal text-slate-500">(blank keeps current date)</span>
          <input className="rounded-lg border border-slate-300 bg-white px-3 py-2.5" defaultValue={batch.expiryDate ? new Date(batch.expiryDate).toISOString().slice(0, 10) : ""} name="expiryDate" type="date" />
        </label>
        <label className="grid gap-1.5 text-sm font-medium text-slate-800">Batch status
          <select className="rounded-lg border border-slate-300 bg-white px-3 py-2.5" defaultValue="unchanged" name="status">
            <option value="unchanged">No status change</option>
            <option value="active">Active</option>
            <option value="quarantined">Quarantined</option>
          </select>
        </label>
      </>}
      <label className="grid gap-1.5 text-sm font-medium text-slate-800 md:col-span-2">Reason for change
        <textarea className="rounded-lg border border-slate-300 bg-white px-3 py-2.5" minLength={3} maxLength={500} name="reason" required rows="2" />
      </label>
      <div className="md:col-span-2">
        <p className="mb-2 text-xs text-slate-600">Reserved quantity ({batch.reservedQuantity}) is read-only. Update version: {batch.version}.</p>
        <ErrorMessage error={updateMutation.error} />
        {updateMutation.error?.status === 409 && <button className="mt-2 font-semibold text-emerald-800 underline" onClick={() => { updateMutation.reset(); onRefresh(); }} type="button">Dismiss and reload inventory</button>}
        <button className="mt-3 rounded-lg bg-emerald-700 px-4 py-2.5 font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60" disabled={updateMutation.isPending} type="submit">
          {updateMutation.isPending ? "Saving…" : `Save ${role === "stocker" ? "assigned batch" : "batch"}`}
        </button>
      </div>
    </form>
  );
}

export function InventoryWorkspace({ role }) {
  const isSeller = role === "seller";
  const inventoryQuery = useInventory(role);
  const variantsQuery = useSellerVariants(isSeller);
  const createMutation = useCreateInventoryBatch();
  const updateMutation = useUpdateInventoryBatch(role);
  const [selectedId, setSelectedId] = useState("");
  const batches = inventoryQuery.data?.items || [];
  const selected = batches.find((batch) => batch.id === selectedId);

  return (
    <main className="mx-auto grid w-full max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:py-10">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">{isSeller ? "Seller workspace" : "Stocker workspace"}</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Inventory batches</h1>
        <p className="mt-2 max-w-2xl text-slate-600">Track lot quantities, expiry dates, and batch status. Reserved quantities are protected from manual adjustments.</p>
      </header>

      {inventoryQuery.isLoading && <p className="rounded-lg bg-white p-5 text-slate-700" role="status">Loading inventory…</p>}
      {inventoryQuery.isError && <ErrorMessage error={inventoryQuery.error} />}
      {createMutation.isSuccess && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" role="status">Batch created successfully.</p>}
      {updateMutation.isSuccess && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900" role="status">Inventory updated successfully.</p>}

      {isSeller && (
        <section className="grid gap-4" aria-labelledby="create-batch-heading">
          <h2 className="text-xl font-semibold" id="create-batch-heading">Create inventory batch</h2>
          {variantsQuery?.isLoading && <p role="status">Loading product variants…</p>}
          {variantsQuery?.isError && <ErrorMessage error={variantsQuery.error} />}
          {!variantsQuery?.isLoading && !variantsQuery?.isError && <CreateBatchForm variants={variantsQuery.data?.variants || []} createMutation={createMutation} />}
        </section>
      )}

      <section className="grid gap-4" aria-labelledby="batch-list-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold" id="batch-list-heading">{isSeller ? "Your batches" : "Assigned batches"}</h2>
            <p className="mt-1 text-sm text-slate-600">{inventoryQuery.data?.total ?? 0} batch{inventoryQuery.data?.total === 1 ? "" : "es"}</p>
          </div>
          <button className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50" onClick={() => inventoryQuery.refetch()} type="button">Refresh</button>
        </div>
        {!inventoryQuery.isLoading && !inventoryQuery.isError && <BatchTable batches={batches} selectedId={selectedId} role={role} onSelect={(batch) => { updateMutation.reset(); setSelectedId(batch.id); }} />}
      </section>

      {selected && <section aria-label="Batch update"><UpdateBatchForm key={`${selected.id}:${selected.version}`} batch={selected} role={role} updateMutation={updateMutation} onRefresh={() => inventoryQuery.refetch()} /></section>}
    </main>
  );
}
