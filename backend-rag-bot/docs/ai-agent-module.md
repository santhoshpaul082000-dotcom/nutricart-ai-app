# AI Agent Module

The AI assistant uses the existing Gemini key, MongoDB marketplace database, buyer authentication, product catalog, and checkout records. Gemini credentials remain in backend environment configuration and are never returned by AI settings APIs.

## Database setup

The marketplace database initializer now manages `app_settings`, `ai_conversations`, and `ai_messages`, including their validators and indexes. Apply the database changes in the intended environment before enabling the module:

```powershell
npm run db:init
```

Settings are stored as the `ai_assistant` key in `app_settings`. Conversation and message records are scoped to the authenticated `customerId`. No conversation or message is written or read while conversation memory is disabled.

Customer nutrition preferences are stored in the authenticated buyer's existing `users.nutritionProfile` document; no duplicate customer collection is used. Customer nutrition-history and shipment-tracking write APIs remain unavailable. Those tools default to disabled; if enabled, they only return records present in `nutrition_history` or `order_tracking`. Missing data is reported as unavailable rather than generated.

Nutrition-profile chat changes are proposals only. The chat response may include `response.metadata.profileUpdateProposal`; the UI must require an explicit customer confirmation before PATCHing `/api/auth/nutrition-profile`. The agent has no direct profile-write tool. Relevant profile and conversation content is sent to the configured Gemini provider for the requested recommendation; LangChain tracing is suppressed for orchestrator, model, and tool invocations.

## Authorization

- Customer endpoints require the authenticated buyer permission `ai:use`.
- Order tools always scope reads to the authenticated buyer. The model cannot provide a customer ID.
- Admin settings require the explicit `ai:settings:manage` permission (or the existing `*` grant). The `ADMIN` role alone does not grant settings access.
- The model and tool registries enforce the current database settings for each request. Settings are cached for at most two seconds and refreshed immediately after a write on the current server.

## API

All endpoints below require the HttpOnly access cookie. Mutating requests also require same-origin and CSRF validation.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/ai/config` | Return sanitized assistant/UI/memory flags. |
| `POST` | `/api/ai/chat` | Route an authenticated message to an enabled agent. |
| `GET` | `/api/ai/conversations` | List the buyer's conversations when memory is enabled. |
| `POST` | `/api/ai/conversations` | Create a conversation. |
| `GET` | `/api/ai/conversations/:conversationId` | Read one owned conversation. |
| `GET` | `/api/ai/conversations/:conversationId/messages` | Read recent messages for an owned conversation. |
| `DELETE` | `/api/ai/conversations/:conversationId` | Delete an owned conversation and its messages. |
| `GET` | `/api/admin/app-settings/ai-assistant` | Read sanitized AI settings (requires `ai:settings:manage`). |
| `PUT` | `/api/admin/app-settings/ai-assistant` | Save `{ "settings": { ... } }` or reset with `{ "reset": true }`. |

`POST /api/ai/chat` accepts `{ "message": "...", "conversationId": "..." }`. For explicit cart controls, it also accepts an optional `cartAction`: `{ "type": "add", "productId": "...", "variantId": "...", "quantity": 1 }`, `{ "type": "update", "itemId": "...", "quantity": 2 }`, `{ "type": "remove", "itemId": "..." }`, or `{ "type": "view" }`. These actions use the authenticated buyer's existing cart service; the server validates IDs, quantity, permissions, availability, inventory, and saved allergies. This is not a checkout or payment API. `conversationId` is optional. When memory is disabled, any supplied conversation ID is ignored and the request is processed without reading or writing conversation history.

## Agent data boundaries

- The Order Assistant is read-only and can list recent orders or read an order only when it belongs to the authenticated buyer. It does not expose address snapshots, payment credentials, or write operations.
- The Product Suggestion Agent reads published catalog items and uses only verified nutrition data for nutrient filtering. Comparisons normalize supported values to the product serving size. Saved profile fields such as goals, age, texture, and taste are context; the agent does not claim that a catalog item matches unrecorded product attributes.
- The Cart Agent searches the live public catalog and can view, add, update, and remove items from the authenticated buyer's existing cart. Duplicate variants merge through the cart service; the agent does not create orders or initiate payment.
- The Allergy-Aware Recommendation Agent checks the latest saved buyer profile. Matching ingredients, contains/may-contain declarations, and cross-contact warnings are excluded or blocked. When allergies are saved, products without both verified ingredient and allergen data are not treated as compatible. The UI presents only server-returned product/order/cart metadata and never renders model-generated HTML.
- Chat-triggered profile changes are validated proposals only and are not persisted until the customer explicitly confirms in the UI.
- Before product conversations, the agent receives the latest saved nutrition profile directly from the buyer's user record; saved profile values take precedence over conversation summaries. Recommendation searches exclude known allergy and avoided-ingredient matches, including declared cross-contact warnings, and label incomplete ingredient/allergen declarations as unverified. Product labels are never a guarantee of allergy safety.
- Product suitability and personalization are not inferred from missing dietary tags or missing customer preferences.
- The existing stateless `/api/ask` RAG endpoint is unchanged.

## Response style

Agents default to a single concise line. Responses may include typed metadata for product cards, comparison tables, order cards, cart contents, bullet points, and profile-update proposals; the frontend renders these structures with existing UI components while keeping ordinary replies as plain text. The floating chat window's user-selected dimensions are stored locally in the browser. When a customer requests a full explanation, agents start with a brief answer and then explain completely, following the requested level of detail.

The Cart and Allergy-Aware agents use existing settings and APIs. No additional product, cart, buyer, or allergy collections are created for these capabilities.

## Verification

Backend tests:

```powershell
npm test
```
