import { apiRequest } from "../../../shared/api/apiClient.js";

export function login(credentials) {
  return apiRequest("/api/auth/login", { method: "POST", body: credentials });
}

export function register(payload) {
  return apiRequest("/api/auth/register", { method: "POST", body: payload });
}

export function logout() {
  return apiRequest("/api/auth/logout", { method: "POST", body: {} });
}

export function getMe() {
  return apiRequest("/api/auth/me");
}

export function getNutritionProfile() {
  return apiRequest("/api/auth/nutrition-profile");
}

export function updateNutritionProfile(nutritionProfile) {
  return apiRequest("/api/auth/nutrition-profile", {
    method: "PATCH",
    body: { nutritionProfile },
  });
}
