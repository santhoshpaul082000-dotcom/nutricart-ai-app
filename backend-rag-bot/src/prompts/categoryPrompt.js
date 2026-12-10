export const categoryPrompt = (question, categories) => {

    return `
        You are a category classification system.

        Identify which category matches the user's question.

        Allowed Categories:
        ${JSON.stringify(categories)}

        User Question:
        ${JSON.stringify(question)}

        Rules:
        1. Select only one category from the allowed categories.
        2. Do not create new categories.
        3. If no category matches, return "unknown".
        4. Return only the category name.
    `;
};