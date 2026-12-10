export function createDatabaseAccess(client, {
    ragDatabaseName = "rag_db",
    marketplaceDatabaseName = "nutricart_marketplace"
} = {}) {
    if (!ragDatabaseName || !marketplaceDatabaseName || ragDatabaseName === marketplaceDatabaseName) {
        throw new Error("RAG and marketplace data must use distinct MongoDB database names");
    }

    let connectionPromise;
    let ragDatabasePromise;
    let marketplaceDatabasePromise;

    async function ensureConnected() {
        if (!connectionPromise) {
            connectionPromise = client.connect().catch((error) => {
                connectionPromise = undefined;
                throw error;
            });
        }
        await connectionPromise;
    }

    return {
        async connectRagDB() {
            if (!ragDatabasePromise) {
                ragDatabasePromise = ensureConnected()
                    .then(() => client.db(ragDatabaseName))
                    .catch((error) => {
                        ragDatabasePromise = undefined;
                        throw error;
                    });
            }
            return ragDatabasePromise;
        },
        async connectMarketplaceDB() {
            if (!marketplaceDatabasePromise) {
                marketplaceDatabasePromise = ensureConnected()
                    .then(() => client.db(marketplaceDatabaseName))
                    .catch((error) => {
                        marketplaceDatabasePromise = undefined;
                        throw error;
                    });
            }
            return marketplaceDatabasePromise;
        },
        async close() {
            if (!connectionPromise) return false;
            await client.close();
            connectionPromise = undefined;
            ragDatabasePromise = undefined;
            marketplaceDatabasePromise = undefined;
            return true;
        }
    };
}
