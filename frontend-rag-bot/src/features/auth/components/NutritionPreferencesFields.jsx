import { useState } from "react";

const preferenceOptions = {
  nutritionGoals: ["Muscle Building", "Weight Management", "High Protein", "Daily Nutrition", "General Wellness", "Other"],
  allergies: ["Peanuts", "Tree Nuts", "Milk", "Soy", "Gluten", "Eggs", "Shellfish", "Sesame"],
  avoidedIngredients: ["Added sugar", "Artificial sweeteners", "Palm oil", "Preservatives", "Caffeine"],
  texturePreferences: ["Crispy", "Crunchy", "Soft", "Chewy / Biteable", "Smooth"],
  tastePreferences: ["Sweet", "Salty", "Spicy", "Sour", "Bitter", "Chocolate", "Fruity", "Neutral", "No Preference"],
};

const fieldClass = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100";

function ChoiceGroup({ legend, name, options, selected, onChange }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-700">{legend}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:border-emerald-300" key={option}>
            <input
              checked={selected.includes(option)}
              className="accent-emerald-700"
              name={`${name}-${option}`}
              onChange={() => onChange(option)}
              type="checkbox"
            />
            {option}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function toggleValue(values, value) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

export function NutritionPreferencesFields({ value, onChange, onClear }) {
  const [customAllergy, setCustomAllergy] = useState("");

  function updateArray(field, option) {
    const current = value[field];
    let updated = toggleValue(current, option);
    if (field === "tastePreferences") {
      if (option === "No Preference" && !current.includes(option)) {
        updated = [option];
      } else if (option !== "No Preference") {
        updated = updated.filter((item) => item !== "No Preference");
      }
    }
    onChange({ ...value, [field]: updated });
  }

  function addCustomAllergy(event) {
    event?.preventDefault();
    const allergy = customAllergy.trim();
    if (!allergy || value.allergies.some((item) => item.toLowerCase() === allergy.toLowerCase())) return;
    onChange({ ...value, allergies: [...value.allergies, allergy] });
    setCustomAllergy("");
  }

  function clearPreferences() {
    setCustomAllergy("");
    onClear();
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
        <p className="font-semibold">Your nutrition preferences are optional.</p>
        <p className="mt-1">They are saved to your account and shared with the configured AI provider to personalize product recommendations. They are not medical advice.</p>
      </div>

      <label className="block text-sm font-medium text-slate-700" htmlFor="nutrition-age">
        Age <span className="font-normal text-slate-500">(optional)</span>
        <input
          className={`${fieldClass} max-w-36`}
          id="nutrition-age"
          max="120"
          min="1"
          onChange={(event) => onChange({ ...value, age: event.target.value })}
          step="1"
          type="number"
          value={value.age}
        />
        <span className="mt-1 block text-xs font-normal text-slate-500">Enter a whole number from 1 to 120.</span>
      </label>

      <ChoiceGroup legend="Nutrition goals" name="nutrition-goal" onChange={(option) => updateArray("nutritionGoals", option)} options={preferenceOptions.nutritionGoals} selected={value.nutritionGoals} />

      <fieldset>
        <legend className="text-sm font-medium text-slate-700">Allergies</legend>
        <label className="mt-2 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
          <input
            checked={value.allergies.length === 0}
            className="accent-emerald-700"
            onChange={() => onChange({ ...value, allergies: [] })}
            type="checkbox"
          />
          No known allergies
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          {preferenceOptions.allergies.map((allergy) => (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:border-emerald-300" key={allergy}>
              <input
                checked={value.allergies.includes(allergy)}
                className="accent-emerald-700"
                onChange={() => updateArray("allergies", allergy)}
                type="checkbox"
              />
              {allergy}
            </label>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="custom-allergy">Add a custom allergy</label>
          <input
            className={`${fieldClass} mt-0 min-w-0 flex-1`}
            id="custom-allergy"
            onKeyDown={(event) => {
              if (event.key === "Enter") addCustomAllergy(event);
            }}
            onChange={(event) => setCustomAllergy(event.target.value)}
            placeholder="Add a custom allergy"
            value={customAllergy}
          />
          <button className="rounded-lg border border-emerald-700 px-3 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-50" onClick={addCustomAllergy} type="button">Add allergy</button>
        </div>
        {value.allergies.filter((allergy) => !preferenceOptions.allergies.includes(allergy)).map((allergy) => (
          <button
            aria-label={`Remove ${allergy}`}
            className="mt-2 mr-2 rounded-full bg-emerald-50 px-3 py-1 text-sm text-emerald-900 hover:bg-emerald-100"
            key={allergy}
            onClick={() => updateArray("allergies", allergy)}
            type="button"
          >
            {allergy} ×
          </button>
        ))}
      </fieldset>

      <ChoiceGroup legend="Ingredients to avoid" name="avoided-ingredient" onChange={(option) => updateArray("avoidedIngredients", option)} options={preferenceOptions.avoidedIngredients} selected={value.avoidedIngredients} />

      <fieldset>
        <legend className="text-sm font-medium text-slate-700">Food type preferences</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {[["", "No preference"], ["Solid", "Solid"], ["Liquid", "Liquid"], ["Both", "Both"]].map(([option, label]) => (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:border-emerald-300" key={label}>
              <input
                checked={value.foodTypePreferences === option}
                className="accent-emerald-700"
                name="food-type-preference"
                onChange={() => onChange({ ...value, foodTypePreferences: option })}
                type="radio"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <ChoiceGroup legend="Texture preferences" name="texture-preference" onChange={(option) => updateArray("texturePreferences", option)} options={preferenceOptions.texturePreferences} selected={value.texturePreferences} />
      <ChoiceGroup legend="Taste preferences" name="taste-preference" onChange={(option) => updateArray("tastePreferences", option)} options={preferenceOptions.tastePreferences} selected={value.tastePreferences} />

      {onClear && (
        <button className="text-sm font-medium text-rose-700 underline decoration-rose-300 underline-offset-2 hover:text-rose-900" onClick={clearPreferences} type="button">
          Clear saved preferences
        </button>
      )}
    </div>
  );
}
