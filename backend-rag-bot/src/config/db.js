import { MongoClient } from "mongodb";
import dotenv from "dotenv";
import { createDatabaseAccess } from "./databaseAccess.js";

dotenv.config();

const mongoURI = process.env.MONGO_URI;

if (!mongoURI) {
    throw new Error("MONGO_URI is missing in .env file");
}

const client = new MongoClient(mongoURI);
const databaseAccess = createDatabaseAccess(client, {
    ragDatabaseName: "rag_db",
    marketplaceDatabaseName: process.env.MARKETPLACE_DB_NAME || "nutricart_marketplace"
});
let hasLoggedConnection = false;

export async function connectDB() {
    try {
        const db = await databaseAccess.connectRagDB();
        if (!hasLoggedConnection) {
            console.log("MongoDB connected successfully!");
            hasLoggedConnection = true;
        }
        return db;
    } catch (error) {
        console.error("MongoDB connection error:", error);
        throw error;
    }
}

export async function connectMarketplaceDB() {
    try {
        return await databaseAccess.connectMarketplaceDB();
    } catch (error) {
        console.error("Marketplace MongoDB connection error:", error);
        throw error;
    }
}

export async function pingDB() {
    const database = await connectDB();
    await database.command({ ping: 1 });
    return true;
}

export async function closeDB() {
    if (await databaseAccess.close()) {
        hasLoggedConnection = false;
        console.log("MongoDB connection closed.");
    }
}


