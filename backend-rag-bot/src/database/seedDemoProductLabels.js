import dotenv from "dotenv";
import { closeDB, connectMarketplaceDB } from "../config/db.js";
import { rollbackDemoProductLabels, seedDemoProductLabels } from "./demoProductLabelSeeder.js";

dotenv.config();

function parseArgs(args) {
    let apply = false;
    let rollbackId = null;
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (argument === "--dry-run") apply = false;
        else if (argument === "--apply") apply = true;
        else if (argument === "--rollback") {
            rollbackId = args[++index];
            if (!rollbackId) throw new Error("--rollback requires one exact product ID.");
        }
        else if (argument === "--help" || argument === "-h") return { help: true };
        else throw new Error(`Unknown demo label seeding option: ${argument}`);
    }
    if (rollbackId && apply) throw new Error("Use --rollback separately from --apply.");
    if (rollbackId && !/^[a-f0-9]{24}$/i.test(rollbackId)) throw new Error("--rollback requires one exact 24-character product ID.");
    return { apply, rollbackId };
}

const HELP = [
    "Usage: npm run db:seed:demo-labels -- [--dry-run|--apply|--rollback <productId>]",
    "",
    "Default is a read-only preview. --apply inserts one clearly labeled synthetic demo product and variant.",
    "Existing records are never truncated or overwritten. --rollback removes only the demo product identified by its exact ID."
].join("\n");

try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
        console.log(HELP);
    } else {
        const db = await connectMarketplaceDB();
        try {
            const report = options.rollbackId
                ? await rollbackDemoProductLabels(db, options.rollbackId)
                : await seedDemoProductLabels(db, options);
            console.log(JSON.stringify(report, null, 2));
        } finally {
            await closeDB();
        }
    }
} catch (error) {
    console.error(JSON.stringify({
        level: "error",
        event: "demo_product_label_seed_failed",
        code: error.code || "DEMO_SEED_ERROR",
        message: "Synthetic demo seeding failed; existing catalog records were not intentionally overwritten."
    }));
    process.exitCode = 1;
}
