import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabaseAccess } from "../src/config/databaseAccess.js";

test("shares one connection while separating RAG and marketplace databases", async () => {
    const calls = { connect: 0, db: [], close: 0 };
    const client = {
        async connect() { calls.connect += 1; },
        db(name) { calls.db.push(name); return { name }; },
        async close() { calls.close += 1; }
    };
    const access = createDatabaseAccess(client, {
        ragDatabaseName: "rag_db",
        marketplaceDatabaseName: "test_marketplace"
    });

    const [rag, marketplace, ragAgain] = await Promise.all([
        access.connectRagDB(),
        access.connectMarketplaceDB(),
        access.connectRagDB()
    ]);

    assert.equal(rag.name, "rag_db");
    assert.equal(ragAgain, rag);
    assert.equal(marketplace.name, "test_marketplace");
    assert.equal(calls.connect, 1);
    assert.deepEqual(calls.db.sort(), ["rag_db", "test_marketplace"]);
    assert.equal(await access.close(), true);
    assert.equal(calls.close, 1);
    assert.equal(await access.close(), false);
});

test("rejects configuration that co-locates marketplace and RAG databases", () => {
    assert.throws(
        () => createDatabaseAccess({}, { ragDatabaseName: "rag_db", marketplaceDatabaseName: "rag_db" }),
        /distinct MongoDB database names/
    );
});
