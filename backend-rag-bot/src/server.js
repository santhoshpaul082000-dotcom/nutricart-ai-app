import dotenv from "dotenv";
import {
    ChatGoogleGenerativeAI,
    GoogleGenerativeAIEmbeddings
} from "@langchain/google-genai";

import { validateEnv } from "./config/env.js";
import { loadAppConfig } from "./config/appConfig.js";
import { closeDB, connectMarketplaceDB } from "./config/db.js";
import { createApp } from "./app.js";
import { startReservationExpiryWorker } from "./features/checkout/reservationExpiryWorker.js";

dotenv.config();
validateEnv();

const config = loadAppConfig();
const llm = new ChatGoogleGenerativeAI({
    model: process.env.LLM_MODEL,
    apiKey: process.env.GOOGLE_API_KEY,
    temperature: 0
});
const embeddings = new GoogleGenerativeAIEmbeddings({
    model: process.env.EMBEDDING_MODEL,
    apiKey: process.env.GOOGLE_API_KEY
});
const createAIModel = ({ model, temperature, maxTokens }) => new ChatGoogleGenerativeAI({
    model,
    apiKey: process.env.GOOGLE_API_KEY,
    temperature,
    maxOutputTokens: maxTokens
});

const app = createApp({
    llm,
    embeddings,
    createAIModel,
    config,
    getMarketplaceDb: connectMarketplaceDB
});
const server = app.listen(config.port, () => {
    console.log(JSON.stringify({ level: "info", message: `RAG API running on http://localhost:${config.port}` }));
});
const stopReservationExpiry = app.locals.checkoutService
    ? startReservationExpiryWorker(app.locals.checkoutService, {
        onError: () => console.error(JSON.stringify({ level: "error", message: "Reservation expiry worker failed" }))
    })
    : () => {};

async function shutdown(signal) {
    console.log(JSON.stringify({ level: "info", message: `Received ${signal}, shutting down...` }));
    stopReservationExpiry();
    server.close(async () => {
        await closeDB();
        process.exit(0);
    });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
