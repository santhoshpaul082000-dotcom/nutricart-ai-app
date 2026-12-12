export function emptyNutritionPreferences() {
  return {
    age: "",
    nutritionGoals: [],
    allergies: [],
    avoidedIngredients: [],
    foodTypePreferences: "",
    texturePreferences: [],
    tastePreferences: [],
  };
}

export function normalizeNutritionPreferences(profile) {
  const empty = emptyNutritionPreferences();
  return {
    ...empty,
    ...(Number.isInteger(profile?.age) ? { age: String(profile.age) } : {}),
    nutritionGoals: Array.isArray(profile?.nutritionGoals) ? profile.nutritionGoals : [],
    allergies: Array.isArray(profile?.allergies) ? profile.allergies : [],
    avoidedIngredients: Array.isArray(profile?.avoidedIngredients) ? profile.avoidedIngredients : [],
    foodTypePreferences: ["Solid", "Liquid", "Both"].includes(profile?.foodTypePreferences) ? profile.foodTypePreferences : "",
    texturePreferences: Array.isArray(profile?.texturePreferences) ? profile.texturePreferences : [],
    tastePreferences: Array.isArray(profile?.tastePreferences) ? profile.tastePreferences : [],
  };
}

export function nutritionPreferencesPayload(preferences, { includeNullAge = false } = {}) {
  const age = preferences.age === "" ? (includeNullAge ? null : undefined) : Number(preferences.age);
  return {
    ...(age === undefined ? {} : { age }),
    nutritionGoals: preferences.nutritionGoals,
    allergies: preferences.allergies,
    avoidedIngredients: preferences.avoidedIngredients,
    foodTypePreferences: preferences.foodTypePreferences || null,
    texturePreferences: preferences.texturePreferences,
    tastePreferences: preferences.tastePreferences,
  };
}
