import { useEffect, useState } from "react";
import { NutritionPreferencesFields } from "../components/NutritionPreferencesFields.jsx";
import {
  emptyNutritionPreferences,
  normalizeNutritionPreferences,
  nutritionPreferencesPayload,
} from "../utils/nutritionPreferences.js";
import { getNutritionProfile, updateNutritionProfile } from "../api/authApi.js";

export function NutritionPreferencesPage() {
  const [preferences, setPreferences] = useState(emptyNutritionPreferences);
  const [loading, setLoading] = useState(true);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let active = true;
    getNutritionProfile()
      .then((result) => {
        if (active) {
          setPreferences(normalizeNutritionPreferences(result?.nutritionProfile));
          setProfileLoaded(true);
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError?.message || "Unable to load nutrition preferences.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [loadAttempt]);

  function updatePreferences(next) {
    setPreferences(next);
    setError("");
    setSuccess("");
  }

  async function save(nextPreferences = preferences) {
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const payload = nutritionPreferencesPayload(nextPreferences, { includeNullAge: true });
      const result = await updateNutritionProfile(payload);
      setPreferences(normalizeNutritionPreferences(result?.nutritionProfile || payload));
      setSuccess("Nutrition preferences saved.");
    } catch (requestError) {
      setError(requestError?.message || "Unable to save nutrition preferences.");
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (!event.currentTarget.checkValidity()) {
      setError("Age must be a whole number from 1 to 120.");
      event.currentTarget.querySelector(":invalid")?.focus();
      return;
    }
    void save();
  }

  async function clearPreferences() {
    const empty = emptyNutritionPreferences();
    await save(empty);
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">User Settings</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-900">Nutrition Preferences</h1>
      <p className="mt-2 max-w-2xl text-slate-600">Update the food preferences used to tailor your NutriCart shopping experience.</p>

      {loading ? <p className="mt-8 text-slate-600" role="status">Loading nutrition preferences…</p> : error && !profileLoaded ? (
        <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" role="alert">
          <p>{error}</p>
          <button className="mt-3 rounded-lg border border-rose-300 px-3 py-2 font-medium hover:bg-rose-100" onClick={() => { setError(""); setLoading(true); setLoadAttempt((attempt) => attempt + 1); }} type="button">Try again</button>
        </div>
      ) : (
        <form className="mt-6 space-y-5" noValidate onSubmit={handleSubmit}>
          <section aria-label="Nutrition preference details" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <fieldset className="space-y-5" disabled={saving}>
              <NutritionPreferencesFields onChange={updatePreferences} onClear={clearPreferences} value={preferences} />
            </fieldset>
          </section>
          {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
          {success && <p className="text-sm text-emerald-800" role="status">{success}</p>}
          <button className="rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50" disabled={saving} type="submit">
            {saving ? "Saving…" : "Save preferences"}
          </button>
        </form>
      )}
    </main>
  );
}
