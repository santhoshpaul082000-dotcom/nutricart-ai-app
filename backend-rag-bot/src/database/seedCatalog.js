import dotenv from "dotenv";
import { closeDB, connectMarketplaceDB } from "../config/db.js";
import { initializeMarketplaceDatabase } from "./initializeMarketplaceDatabase.js";
import { seedMarketplaceCatalog } from "./seedMarketplaceCatalog.js";

dotenv.config();

try {
    const db = await connectMarketplaceDB();
    await initializeMarketplaceDatabase(db);
    const result = await seedMarketplaceCatalog(db);
    console.log(`Catalog seed complete: ${result.seededCategories} categories, ${result.seededProducts} products.`);
} catch (error) {
    console.error("Catalog seed failed:", error.message);
    process.exitCode = 1;
} finally {
    await closeDB();
}
