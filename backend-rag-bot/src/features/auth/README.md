# Authentication feature

Authentication and authorization modules are organized here. Database initialization continues to use the existing `users` and `sessions` collections.

Nutrition preferences are stored in the authenticated buyer's existing `users.nutritionProfile` document. The profile includes optional `age`, `nutritionGoals`, `allergies`, `avoidedIngredients`, `foodTypePreferences`, `texturePreferences`, `tastePreferences`, server-maintained `profileCompleted`, and `updatedAt`.

- `GET /api/auth/nutrition-profile` reads the signed-in buyer's values.
- `PATCH /api/auth/nutrition-profile` updates only that buyer and requires same-origin plus CSRF validation.
- `POST /api/auth/register` accepts the same editable fields inside an optional `nutritionProfile`; omitting it records an incomplete profile so existing customers and skipped registration steps remain supported.

The endpoints never accept a customer ID from the request body. Profile reads and writes are scoped to the authenticated buyer, and existing users without a profile receive an empty incomplete profile.
