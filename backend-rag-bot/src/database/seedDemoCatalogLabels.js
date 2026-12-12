import mongodb from "mongodb";
import dotenv from "dotenv";
import { open } from "node:fs/promises";
import path from "node:path";
import { closeDB, connectMarketplaceDB } from "../config/db.js";
import { seedDemoCatalogLabels } from "./demoCatalogLabelSeeder.js";

const { EJSON } = mongodb.BSON;
dotenv.config();

function parseArgs(args) {
    const options = { limit: 1000, batchSize: 100, dryRun: true };
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (argument === "--limit") options.limit = Number(args[++index]);
        else if (argument === "--batch-size") options.batchSize = Number(args[++index]);
        else if (argument === "--backup-file") options.backupFile = args[++index];
        else if (argument === "--dry-run") options.dryRun = true;
        else if (argument === "--apply") options.dryRun = false;
        else if (argument === "--help" || argument === "-h") options.help = true;
        else throw new Error(`Unknown demo catalog label seeding option: ${argument}`);
    }
    if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 10000) {
        throw new Error("--limit must be an integer from 1 to 10000.");
    }
    if (!Number.isSafeInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > 500) {
        throw new Error("--batch-size must be an integer from 1 to 500.");
    }
    if (!options.dryRun && !options.backupFile) {
        throw new Error("--apply requires an absolute --backup-file outside the repository.");
    }
    return options;
}

const HELP = [
    "Usage: npm run db:seed:demo-catalog-labels -- [options]",
    "",
    "Safe default: preview only. Apply adds fictional labels to up to 1000 existing products missing labels.",
    "Synthetic labels are visibly marked, remain unverified, and do not overwrite existing label data.",
    "Options:",
    "  --dry-run                       Preview without database writes (default)",
    "  --limit <count>                 Products to inspect (default: 1000)",
    "  --batch-size <count>            Products per write batch (default: 100)",
    "  --apply                         Apply after writing a durable backup",
    "  --backup-file <absolute-path>   Exclusive EJSON preimage backup outside the repository",
    "  --help                          Show this help"
].join("\n");

async function writeDurableBackup(backupFile, snapshot) {
    if (!path.isAbsolute(backupFile)) throw new Error("--backup-file must be an absolute path.");
    const absolutePath = path.resolve(backupFile);
    const repositoryRoot = path.resolve(process.cwd(), "..");
    const relative = path.relative(repositoryRoot, absolutePath);
    if (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)) {
        throw new Error("--backup-file must be outside the repository.");
    }
    const handle = await open(absolutePath, "wx");
    try {
        await handle.writeFile(EJSON.stringify(snapshot, { relaxed: false }), "utf8");
        await handle.sync();
    } finally {
        await handle.close();
    }
}

try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        console.log(HELP);
    } else {
        const db = await connectMarketplaceDB();
        try {
            const report = await seedDemoCatalogLabels(db, {
                ...options,
                ...(options.dryRun ? {} : {
                    writeBackup: (snapshot) => writeDurableBackup(options.backupFile, snapshot)
                })
            });
            if (!options.dryRun && report.imported > 0) report.backupFile = path.resolve(options.backupFile);
            console.log(JSON.stringify(report, null, 2));
        } finally {
            await closeDB();
        }
    }
} catch (error) {
    console.error(JSON.stringify({
        level: "error",
        event: "demo_catalog_label_seed_failed",
        code: error.code || "DEMO_CATALOG_SEED_ERROR",
        errorType: error.name || "Error",
        detail: String(error.message || "No error detail available.")
            .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, "[redacted connection URI]")
            .slice(0, 240),
        message: "Synthetic catalog seeding failed; existing verified records were preserved."
    }));
    process.exitCode = 1;
}
