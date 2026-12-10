import dotenv from "dotenv";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";

import { connectDB } from "./config/db.js";
import { promptInjectionProtection } from "./rag-context-filtering/promptInjectionProtection.js";
import { keywordBasedDomainRestriction } from "./rag-context-filtering/keywordBasedDomainRestriction.js";

dotenv.config();

const MIN_SIMILARITY_SCORE = Number(process.env.MIN_SIMILARITY_SCORE || 0.5);

export async function searchDocuments({
    question,
    buildAnswerPrompt,
    llm,
    embeddings
}) {
    // 1. Prompt Injection Protection
    const securityCheck = await promptInjectionProtection(question);

    if (!securityCheck.safe) {
        return {
            ok: false,
            status: 400,
            message: securityCheck.reason || "Prompt injection detected"
        };
    }

    // 2. Keyword-Based Domain Restriction
    const isKeywordAllowed = keywordBasedDomainRestriction(question);

    if (!isKeywordAllowed) {
        return {
            ok: false,
            status: 403,
            message: "Question is outside the allowed domain"
        };
    }

    // 3. Connect to MongoDB
    const db = await connectDB();
    const collection = db.collection("rag_collection");

    // 4. Reuse or initialize Gemini Embeddings
    const embeddingClient = embeddings || new GoogleGenerativeAIEmbeddings({
        model: process.env.EMBEDDING_MODEL,
        apiKey: process.env.GOOGLE_API_KEY
    });

    // 5. Convert question into embedding
    const queryVector = await embeddingClient.embedQuery(question);

    // 6. Search MongoDB using Vector Search
    const results = await collection.aggregate([
        {
            $vectorSearch: {
                index: "vector_index",
                path: "embedding",
                queryVector,
                numCandidates: 50,
                limit: 3
            }
        },
        {
            $project: {
                _id: 0,
                content: 1,
                metadata: 1,
                score: { $meta: "vectorSearchScore" }
            }
        }
    ]).toArray();

    // 7. Filter by minimum similarity score
    const relevantResults = results.filter(
        (result) => typeof result.score === "number" && result.score >= MIN_SIMILARITY_SCORE
    );

    if (relevantResults.length === 0) {
        return {
            ok: false,
            status: 404,
            message: "No relevant documents found"
        };
    }

    // 8. Prepare retrieved context
    const context = relevantResults
        .map((result, index) => `Document ${index + 1}: ${result.content}`)
        .join("\n\n");

    // 9. Build final answer prompt & generate answer
    const prompt = buildAnswerPrompt(context, question);
    const response = await llm.invoke(prompt);

    return {
        ok: true,
        status: 200,
        answer: response.content
    };
}
