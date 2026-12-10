
import dotenv from "dotenv";
import {
    ChatGoogleGenerativeAI,
    GoogleGenerativeAIEmbeddings
} from "@langchain/google-genai";

import { evaluate } from "langsmith/evaluation";

import { searchDocuments } from "../searchDocuments.js";
import { answerPrompt } from "../prompts/answerPrompt.js";

dotenv.config();

// 1. Get dataset name from .env
const datasetName = process.env.LANGSMITH_DATASET_NAME;

if (!datasetName) {
    throw new Error("LANGSMITH_DATASET_NAME is missing in .env");
}

// 2. Initialize Gemini LLM once
const llm = new ChatGoogleGenerativeAI({
    model: process.env.LLM_MODEL,
    apiKey: process.env.GOOGLE_API_KEY,
    temperature: 0
});

// 3. Initialize embeddings once
const embeddings = new GoogleGenerativeAIEmbeddings({
    model: process.env.EMBEDDING_MODEL,
    apiKey: process.env.GOOGLE_API_KEY
});

// 4. Define RAG target function
async function ragTarget(inputs) {
    const result = await searchDocuments({
        question: inputs.question,
        buildAnswerPrompt: answerPrompt,
        llm,
        embeddings
    });

    return {
        answer: result.ok ? result.answer : result.message,
        ok: result.ok,
        status: result.status
    };
}

// 5. Run LangSmith experiment
async function runExperiment() {
    try {
        console.log("Starting LangSmith RAG experiment...");

        const results = await evaluate(ragTarget, {
            data: datasetName,
            experimentPrefix: "RAG-Baseline",
            description: "Baseline evaluation of Gemini RAG application",
            maxConcurrency: 1
        });

        console.log("Experiment completed!");
        console.log(results);

    } catch (error) {
        console.error("Experiment failed:", error);
    }
}

runExperiment();
