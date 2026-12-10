import dotenv from "dotenv";
import { closeDB, connectMarketplaceDB } from "../config/db.js";
import { initializeMarketplaceDatabase } from "./initializeMarketplaceDatabase.js";

dotenv.config();

try {
    const db = await connectMarketplaceDB();
    const result = await initializeMarketplaceDatabase(db);
    console.log(`Marketplace database initialized (${result.collections} collections).`);
} catch (error) {
    console.error("Marketplace database initialization failed:", error.message);
    process.exitCode = 1;
} finally {
    await closeDB();
}
