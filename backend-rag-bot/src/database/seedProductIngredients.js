import dotenv from "dotenv";
import { open } from "node:fs/promises";
import path from "node:path";
import { closeDB, connectMarketplaceDB } from "../config/db.js";
import {
    createOpenFoodFactsClient,
    seedProductIngredients,
    serializeProductLabelBackup
} from "./productIngredientSeeder.js";

dotenv.config();

function parseArgs(args) {
    const options = { limit: 25, batchSize: 10, dryRun: true, retryFailed: false, onlyMissing: true };
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (argument === "--limit") options.limit = Number(args[++index]);
        else if (argument === "--batch-size") options.batchSize = Number(args[++index]);
        else if (argument === "--retry-failed") options.retryFailed = true;
        else if (argument === "--only-missing") options.onlyMissing = true;
        else if (argument === "--dry-run") options.dryRun = true;
        else if (argument === "--apply") options.dryRun = false;
        else if (argument === "--backup-file") options.backupFile = args[++index];
        else if (argument === "--help" || argument === "-h") options.help = true;
        else throw new Error(`Unknown product label seeding option: ${argument}`);
    }
    if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 10000) {
        throw new Error("--limit must be an integer from 1 to 10000.");
    }
    if (!Number.isSafeInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > 100) {
        throw new Error("--batch-size must be an integer from 1 to 100.");
    }
    if (!options.dryRun && !options.backupFile) {
        throw new Error("--apply requires --backup-file outside the repository; no database changes were made.");
    }
    return options;
}

const HELP = [
    "Usage: npm run db:seed:product-labels -- [options]",
    "",
    "Safe default: preview only; no database writes.",
    "Options:",
    "  --dry-run                       Fetch and preview without database writes (default)",
    "  --limit <count>                 Maximum products to process (default: 25)",
    "  --batch-size <count>            Products per processing batch (default: 10)",
    "  --retry-failed                  Retry products with a previous failed import",
    "  --only-missing                  Process products missing label data (default)",
    "  --apply                         Apply eligible imports; requires a backup file",
    "  --backup-file <absolute-path>   Exclusive EJSON preimage backup outside the repository",
    "  --help                          Show this help"
].join("\n");

async function writeDurableBackup(backupFile, snapshot) {
    const absolutePath = path.resolve(backupFile);
    if (!path.isAbsolute(backupFile)) throw new Error("--backup-file must be an absolute path.");
    const repositoryRoot = path.resolve(process.cwd(), "..");
    const relativeToRepository = path.relative(repositoryRoot, absolutePath);
    if (relativeToRepository && !relativeToRepository.startsWith(`..${path.sep}`) && relativeToRepository !== "..") {
        throw new Error("--backup-file must be outside the repository.");
    }
    const handle = await open(absolutePath, "wx");
    try {
        await handle.writeFile(serializeProductLabelBackup(snapshot), "utf8");
        await handle.sync();
    } finally {
        await handle.close();
    }
}

async function run() {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        console.log(HELP);
        return;
    }
    const db = await connectMarketplaceDB();
    const sourceClient = createOpenFoodFactsClient({
        userAgent: process.env.OPEN_FOOD_FACTS_USER_AGENT || undefined
    });
    const report = await seedProductIngredients(db, {
        ...options,
        sourceClient,
        ...(options.dryRun ? {} : {
            writeBackup: (snapshot) => writeDurableBackup(options.backupFile, snapshot)
        })
    });
    console.log(JSON.stringify(report, null, 2));
    if (report.failed > 0) process.exitCode = 1;
}

try {
    await run();
} catch (error) {
    console.error(JSON.stringify({
        level: "error",
        event: "product_label_seed_failed",
        code: error.code || "PRODUCT_LABEL_SEED_ERROR",
        message: error.message,
        timestamp: new Date().toISOString()
    }));
    process.exitCode = 1;
} finally {
    await closeDB();
}
