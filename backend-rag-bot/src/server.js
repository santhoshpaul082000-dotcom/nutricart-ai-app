
import dotenv from "dotenv";

dotenv.config();

import {
    ChatGoogleGenerativeAI,
    GoogleGenerativeAIEmbeddings
} from "@langchain/google-genai";

import { validateEnv } from "./config/env.js";
import { loadAppConfig } from "./config/appConfig.js";
import {
    closeDB,
    connectDB,
    connectMarketplaceDB
} from "./config/db.js";
import { createApp } from "./app.js";
import { startReservationExpiryWorker } from "./features/checkout/reservationExpiryWorker.js";

async function startServer() {
    let server;
    let stopReservationExpiry = () => {};
    let isShuttingDown = false;

    try {
        // 1. Validate environment variables
        validateEnv();

        const config = loadAppConfig();

        // 2. Initialize AI models
        const llm = new ChatGoogleGenerativeAI({
            model: process.env.LLM_MODEL,
            apiKey: process.env.GOOGLE_API_KEY,
            temperature: 0
        });

        const embeddings = new GoogleGenerativeAIEmbeddings({
            model: process.env.EMBEDDING_MODEL,
            apiKey: process.env.GOOGLE_API_KEY
        });

        const createAIModel = ({ model, temperature, maxTokens }) =>
            new ChatGoogleGenerativeAI({
                model,
                apiKey: process.env.GOOGLE_API_KEY,
                temperature,
                maxOutputTokens: maxTokens
            });

        // 3. Connect to both databases
        console.log("Connecting to MongoDB...");

        const [ragDB, marketplaceDB] = await Promise.all([
            connectDB(),
            connectMarketplaceDB()
        ]);

        // 4. Verify both database connections
        await Promise.all([
            ragDB.command({ ping: 1 }),
            marketplaceDB.command({ ping: 1 })
        ]);

        console.log(JSON.stringify({
            level: "info",
            message: "RAG and Marketplace MongoDB connections verified"
        }));

        // 5. Create application after database readiness
        const app = createApp({
            llm,
            embeddings,
            createAIModel,
            config,
            getMarketplaceDb: connectMarketplaceDB
        });

        // 6. Start HTTP server
        server = await new Promise((resolve, reject) => {
            const httpServer = app.listen(config.port, () => {
                resolve(httpServer);
            });

            httpServer.once("error", reject);
        });

        console.log(JSON.stringify({
            level: "info",
            message: `RAG API running on port ${config.port}`
        }));

        // 7. Start background worker only after server startup
        stopReservationExpiry = app.locals.checkoutService
            ? startReservationExpiryWorker(
                app.locals.checkoutService,
                {
                    onError: () => console.error(JSON.stringify({
                        level: "error",
                        message: "Reservation expiry worker failed"
                    }))
                }
            )
            : () => {};

    } catch (error) {
        console.error(JSON.stringify({
            level: "error",
            message: "Backend startup failed",
            error: error.message
        }));

        if (server) {
            await new Promise(resolve => server.close(resolve));
        }

        await closeDB();
        process.exitCode = 1;
    }

    // 8. Graceful shutdown
    async function shutdown(signal) {
        if (isShuttingDown) return;
        isShuttingDown = true;

        console.log(JSON.stringify({
            level: "info",
            message: `Received ${signal}, shutting down...`
        }));

        stopReservationExpiry();

        if (server) {
            await new Promise(resolve => server.close(resolve));
        }

        await closeDB();

        console.log("Backend shutdown completed.");
    }

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
}

startServer();
