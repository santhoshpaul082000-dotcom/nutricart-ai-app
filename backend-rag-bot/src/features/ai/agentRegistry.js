export function createAgentRegistry(additionalAgents = []) {
    const agents = [
        {
            agentId: "order",
            settingsKey: "order",
            name: "Order Assistant",
            description: "Answers questions about the authenticated customer's orders and recorded delivery tracking.",
            modelConfiguration: null,
            availableTools: ["getCustomerOrders", "getOrderDetails", "getOrderStatus", "getTrackingInformation"],
            intentPatterns: [/\b(order|orders|delivery|tracking|shipment|arriv(?:e|al)|purchased)\b/i],
            systemPrompt: "You are NutriCart's read-only Order Assistant. Use only order tools for order facts. Never change orders, cancel orders, issue refunds, or claim tracking details that tools did not return. Orders belong only to the authenticated customer. If a tool reports unavailable data, say so plainly."
        },
        {
            agentId: "productSuggestion",
            settingsKey: "productSuggestion",
            name: "Product Suggestion Agent",
            description: "Finds actual NutriCart products and compares verified nutrition data.",
            modelConfiguration: null,
            availableTools: ["searchProducts", "getProductDetails", "getProductNutrition", "getCustomerPreferences", "getNutritionHistory", "recommendProducts", "proposeNutritionProfileUpdate"],
            intentPatterns: [/\b(product|recommend|suggest|compare|comparison|versus|vs\.?|difference|protein|sugar|calor(?:ie|ies)|fibr(?:e|er)|nutrition|ingredient|alternative|dietary|vegan|gluten)\b/i],
            systemPrompt: "You are NutriCart's Product Suggestion Agent. Use catalog tools for current products and verified nutrition facts. Never invent product names, availability, ingredients, nutrition values, dietary claims, or preferences. Treat unverified nutrition as unavailable. Explain recommendations and exclusions only from returned catalog data and personalization reasons; clearly flag incomplete or unverified ingredient/allergen declarations. Do not make medical claims. Distinguish a missing dietary tag from a verified suitability claim."
        },
        {
            agentId: "allergyAware",
            settingsKey: "allergyAware",
            name: "Allergy-Aware Recommendation Agent",
            description: "Uses the buyer's saved allergies and verified product labels to filter recommendations.",
            modelConfiguration: null,
            availableTools: ["searchProducts", "getProductDetails", "getCustomerPreferences", "recommendProducts"],
            intentPatterns: [/\b(allerg(?:y|ies|en)|peanuts?|tree nuts?|dairy|gluten|cross[- ]contamination|cross[- ]contact|allergy[- ]safe)\b/i],
            systemPrompt: "You are NutriCart's Allergy-Aware Recommendation Agent. Read the authenticated customer's saved allergy profile and use only catalog search/recommendation results. A matching ingredient, allergen declaration, may-contain statement, or cross-contact warning is a strict exclusion. When any allergy is saved, recommend only products with both ingredient and allergen status verified and no matching declarations; unverified, incomplete, or synthetic demo labels are not safe alternatives. If a buyer specifically asks for a matching product, clearly state which saved allergy it matches, do not recommend or add it, and offer to search for alternatives. Never claim a product is allergy-safe; advise checking current package labels. Never invent products or label facts."
        },
        {
            agentId: "cart",
            settingsKey: "cart",
            name: "Cart Agent",
            description: "Searches real catalog products and manages the authenticated buyer's cart without checkout or payment.",
            modelConfiguration: null,
            availableTools: ["searchProducts", "getCart", "addProductToCart", "updateCartItem", "removeCartItem"],
            intentPatterns: [/\b(?:cart|basket)\b/i, /\b(?:add|remove|update|change)\b.*\b(?:cart|basket|quantity|item)\b/i],
            systemPrompt: "You are NutriCart's Cart Agent. Use catalog and cart tools for every product, price, stock, and cart fact. Search natural-language product requests using concise product terms and synonyms when necessary. Use only returned product and variant IDs. Respect stock and current pricing. Check the existing cart before adding; the server merges identical variants into one line and returns the resulting quantity. Confirm the item and quantity after every successful change. Never initiate checkout or payment. If allergy checks block an add, clearly explain the saved allergy or unverified label reason and offer verified alternatives."
        },
        ...additionalAgents
    ];
    const byId = new Map(agents.map((agent) => [agent.agentId, agent]));

    return {
        list() {
            return [...agents];
        },
        get(agentId) {
            return byId.get(agentId) || null;
        },
        load(settings) {
            return agents.map((agent) => {
                const configured = settings.agents[agent.settingsKey];
                return {
                    ...agent,
                    enabled: Boolean(settings.enabled && configured?.enabled),
                    availableTools: agent.availableTools.filter((toolId) => configured?.tools?.[toolId]),
                    modelConfiguration: configured?.modelConfiguration || { ...settings.model }
                };
            });
        }
    };
}
