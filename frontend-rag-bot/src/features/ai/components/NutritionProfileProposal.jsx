import { useState } from "react";
import { updateNutritionProfile } from "../../auth/api/authApi.js";

export function NutritionProfileProposal({ proposal }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  if (!proposal || typeof proposal !== "object" || Array.isArray(proposal) || !Object.keys(proposal).length) return null;

  async function confirmProposal() {
    setSaving(true);
    setError("");
    try {
      await updateNutritionProfile(proposal);
      setResult("Nutrition preferences updated.");
    } catch (requestError) {
      setError(requestError?.message || "Unable to update nutrition preferences.");
    } finally {
      setSaving(false);
    }
  }

  function cancelProposal() {
    setResult("Proposal dismissed. No changes were saved.");
    setError("");
  }

  return (
    <section aria-label="Nutrition preference change proposal" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-slate-800">
      <h3 className="font-semibold text-amber-950">Proposed nutrition preference changes</h3>
      <p className="mt-1 text-xs text-amber-900">Review the exact values below. Nothing is saved unless you confirm.</p>
      <dl className="mt-3 space-y-2 text-sm">
        {Object.entries(proposal).map(([field, value]) => (
          <div className="grid gap-1 sm:grid-cols-[minmax(8rem,auto)_1fr]" key={field}>
            <dt className="font-medium">{field}</dt>
            <dd><code className="break-all">{JSON.stringify(value)}</code></dd>
          </div>
        ))}
      </dl>
      {error && <p className="mt-3 text-sm text-rose-700" role="alert">{error}</p>}
      {result ? (
        <p className="mt-3 text-sm text-emerald-800" role="status">{result}</p>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            disabled={saving}
            onClick={confirmProposal}
            type="button"
          >
            {saving ? "Saving…" : "Confirm"}
          </button>
          <button
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            disabled={saving}
            onClick={cancelProposal}
            type="button"
          >
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}
