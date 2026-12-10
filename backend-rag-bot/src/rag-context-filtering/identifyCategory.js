import { ChatGoogleGenerativeAI } from "@langchain/google-genai";

import { allowedCategories } from "../config/categories.js";

import { categoryPrompt } from "../prompts/categoryPrompt.js";

export async function identifyCategory(question, llm) {


    const prompt = categoryPrompt(question, allowedCategories);

    const response = await llm.invoke(prompt);

    const category = response.content
        .toString()
        .trim()
        .toLowerCase();

    if (!allowedCategories.includes(category)) {
        return "unknown";
    }

    return category;
}