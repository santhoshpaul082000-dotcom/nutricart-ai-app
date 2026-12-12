import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { register } from "../api/authApi.js";
import { NutritionPreferencesFields } from "../components/NutritionPreferencesFields.jsx";
import { emptyNutritionPreferences, nutritionPreferencesPayload } from "../utils/nutritionPreferences.js";

export function RegisterPage() {
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [step, setStep] = useState("account");
  const [nutritionPreferences, setNutritionPreferences] = useState(emptyNutritionPreferences);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function createAccount(nutritionProfile) {
    setError("");
    setLoading(true);
    try {
      await register({
        displayName: displayName.trim(),
        email: email.trim(),
        password,
        ...(nutritionProfile ? { nutritionProfile } : {}),
      });
      navigate("/login");
    } catch (err) {
      setError(err?.message || "Registration failed");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (step === "account" && password.length > 0 && password.length < 12) {
      setError("Password must be at least 12 characters.");
      document.getElementById("reg-password")?.focus();
      return;
    }
    if (!event.currentTarget.checkValidity()) {
      const invalidField = event.currentTarget.querySelector(":invalid");
      const messages = {
        "reg-name": "Please enter a display name.",
        "reg-email": "Enter a valid email address.",
        "reg-password": "Password must be at least 12 characters.",
        "nutrition-age": "Age must be a whole number from 1 to 120.",
      };
      setError(messages[invalidField?.id] || "Please correct the form values before continuing.");
      invalidField?.focus();
      return;
    }
    if (step === "account") {
      setStep("nutrition");
      return;
    }
    void createAccount(nutritionPreferencesPayload(nutritionPreferences));
  }

  function skipNutrition() {
    void createAccount(null);
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-semibold text-slate-900">Create a NutriCart account</h1>
        <p className="mt-1 text-sm text-slate-600">Register as a buyer to browse, cart, and checkout.</p>
        <p className="mt-2 text-sm font-medium text-emerald-800" aria-live="polite">
          Step {step === "account" ? "1 of 2 · Account details" : "2 of 2 · Optional nutrition preferences"}
        </p>

        {error && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="mt-5 space-y-4">
          {step === "account" ? (
            <>
              <div>
                <label htmlFor="reg-name" className="block text-sm font-medium text-slate-700">Display name</label>
                <input
                  id="reg-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="reg-email" className="block text-sm font-medium text-slate-700">Email</label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="reg-password" className="block text-sm font-medium text-slate-700">Password</label>
                <input
                  id="reg-password"
                  type="password"
                  required
                  minLength={12}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
              >
                Continue
              </button>
            </>
          ) : (
            <>
              <NutritionPreferencesFields value={nutritionPreferences} onChange={setNutritionPreferences} />
              <div className="flex flex-wrap justify-between gap-3 border-t border-slate-100 pt-4">
                <button
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  onClick={() => { setError(""); setStep("account"); }}
                  type="button"
                >
                  Back
                </button>
                <div className="flex flex-wrap gap-3">
                  <button
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    disabled={loading}
                    onClick={skipNutrition}
                    type="button"
                  >
                    {loading ? "Creating account..." : "Skip"}
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {loading ? "Creating account..." : "Continue"}
                  </button>
                </div>
              </div>
            </>
          )}
        </form>

        <p className="mt-4 text-center text-sm text-slate-600">
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-emerald-700 hover:underline">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
