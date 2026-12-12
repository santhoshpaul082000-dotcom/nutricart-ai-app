import dotenv from "dotenv";
import { closeDB, connectMarketplaceDB } from "../config/db.js";
import { seedProductImages } from "./productImageSeeder.js";

dotenv.config();

function parseArgs(args) {
    const options = { source: "all", limit: Number(process.env.PRODUCT_IMAGE_SEED_LIMIT || 100) };
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (argument === "--source") options.source = args[++index];
        else if (argument === "--limit") options.limit = Number(args[++index]);
        else if (argument === "--product-id") options.productId = args[++index];
        else if (argument === "--force") options.force = true;
        else if (argument === "--dry-run") options.dryRun = true;
        else if (argument === "--help" || argument === "-h") options.help = true;
        else throw new Error(`Unknown image seeding option: ${argument}`);
    }
    return options;
}

const HELP = [
    "Usage: npm run db:seed:images -- [options]",
    "",
    "Options:",
    "  --source all|off|unsplash|pexels  Image providers (default: all)",
    "  --limit <count>                  Maximum published products to scan",
    "  --product-id <id>                Seed one product only",
    "  --force                          Re-check already seeded products",
    "  --dry-run                        Match and validate without Storage/database writes",
    "  --help                           Show this help"
].join("\n");

async function run() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        console.log(HELP);
        return;
    }
    const config = {
        imageStorageMode: process.env.PRODUCT_IMAGE_STORAGE_MODE || "source_url",
        supabaseUrl: process.env.SUPABASE_URL,
        supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        supabaseProductImageBucket: process.env.SUPABASE_PRODUCT_IMAGE_BUCKET || "product-images",
        unsplashAccessKey: process.env.UNSPLASH_ACCESS_KEY,
        pexelsApiKey: process.env.PEXELS_API_KEY,
        openFoodFactsUserAgent: process.env.OPEN_FOOD_FACTS_USER_AGENT
    };
    const db = await connectMarketplaceDB();
    const result = await seedProductImages(db, { ...options, config });
    if (result.failed > 0) process.exitCode = 1;
}

try {
    await run();
} catch (error) {
    console.error(JSON.stringify({
        level: "error",
        event: "product_image_seed_cli_failed",
        code: error.code || "IMAGE_SEED_CLI_ERROR",
        message: error.message,
        timestamp: new Date().toISOString()
    }));
    process.exitCode = 1;
} finally {
    await closeDB();
}
