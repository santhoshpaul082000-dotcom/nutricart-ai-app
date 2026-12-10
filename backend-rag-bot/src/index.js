
import dotenv from "dotenv";
import readline from "readline";

import {
    ChatGoogleGenerativeAI
} from "@langchain/google-genai";

import { searchDocuments } from "./searchDocuments.js";
import { domainPrompt } from "./prompts/domainPrompt.js";
import { answerPrompt } from "./prompts/answerPrompt.js";

dotenv.config();

// 1. Create terminal input interface
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

async function main() {
    try {
        // 2. Get question from user
        const question = await new Promise((resolve) => {
            rl.question( "Enter your question: ", resolve);
        });

        if (!question.trim()) {
            console.log("Please enter a valid question.");
            return;
        }

        // 3. Initialize Gemini LLM
        const llm = new ChatGoogleGenerativeAI({
            model: process.env.LLM_MODEL,
            apiKey: process.env.GOOGLE_API_KEY,
            temperature: 0
        });

        // 4. Call RAG Search Pipeline
        await searchDocuments({
            question,
            domainPrompt,
            buildAnswerPrompt: answerPrompt,
            llm
        });

    } catch (error) {
        console.error("Server Error:", error.message);
    } finally {
        // 5. Close terminal input
        rl.close();
    }
}

main();
