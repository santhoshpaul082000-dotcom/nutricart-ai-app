import { ObjectId } from "mongodb";

const MAX_MESSAGE_LENGTH = 12000;

export class AIConversationError extends Error {
    constructor(status, message, code = "AI_CONVERSATION_ERROR") {
        super(message);
        this.name = "AIConversationError";
        this.status = status;
        this.code = code;
    }
}

function objectId(value, label) {
    if (!ObjectId.isValid(value)) throw new AIConversationError(400, `${label} is invalid.`, "INVALID_INPUT");
    return new ObjectId(value);
}

function serializeConversation(conversation) {
    return {
        id: String(conversation._id),
        title: conversation.title,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt
    };
}

function serializeMessage(message) {
    return {
        id: String(message._id),
        role: message.role,
        content: message.content,
        messageType: message.messageType,
        metadata: message.metadata || {},
        createdAt: message.createdAt
    };
}

function contextualContent(message) {
    if (message.role !== "assistant") return message.content;
    const products = Array.isArray(message.metadata?.products) ? message.metadata.products : [];
    const productContext = products.slice(0, 8).map((product, index) => {
        const variants = (product.variants || []).slice(0, 5)
            .map((variant) => `${variant.id} (${variant.name || variant.sku || "variant"})`).join(", ");
        return `${index + 1}. ${product.name || product.title || "Product"}; productId=${product.id || "unavailable"}${variants ? `; variants=${variants}` : ""}`;
    });
    const cartItems = Array.isArray(message.metadata?.cart?.items) ? message.metadata.cart.items : [];
    const cartContext = cartItems.slice(0, 20).map((item) =>
        `${item.product?.name || "Cart item"}; itemId=${item.itemId}; variantId=${item.variantId}; quantity=${item.quantity}`
    );
    const structuredContext = [
        ...(productContext.length ? [`Products shown (catalog data):\n${productContext.join("\n")}`] : []),
        ...(cartContext.length ? [`Cart items shown (cart data):\n${cartContext.join("\n")}`] : [])
    ];
    return structuredContext.length ? `${message.content}\n\n${structuredContext.join("\n")}` : message.content;
}

export function createAIConversationService({ getDb, now = () => new Date() } = {}) {
    async function database() {
        if (typeof getDb !== "function") throw new AIConversationError(503, "Conversation storage is unavailable.", "AI_MEMORY_UNAVAILABLE");
        return getDb();
    }

    async function ownedConversation(db, customerId, conversationId) {
        const id = objectId(conversationId, "conversationId");
        const conversation = await db.collection("ai_conversations").findOne({ _id: id, customerId });
        if (!conversation) throw new AIConversationError(404, "Conversation was not found.", "CONVERSATION_NOT_FOUND");
        return conversation;
    }

    async function createConversation(customerIdValue, title = "New conversation") {
        const customerId = objectId(customerIdValue, "customerId");
        const safeTitle = typeof title === "string" ? title.trim().slice(0, 200) : "";
        const timestamp = now();
        const conversation = {
            customerId,
            title: safeTitle || "New conversation",
            summary: "",
            summaryMessageCount: 0,
            createdAt: timestamp,
            updatedAt: timestamp
        };
        const db = await database();
        const result = await db.collection("ai_conversations").insertOne(conversation);
        conversation._id = result.insertedId;
        return serializeConversation(conversation);
    }

    async function getConversations(customerIdValue, limit = 50) {
        const customerId = objectId(customerIdValue, "customerId");
        if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new AIConversationError(400, "limit must be from 1 to 100.", "INVALID_INPUT");
        const db = await database();
        const conversations = await db.collection("ai_conversations").find({ customerId })
            .sort({ updatedAt: -1, _id: -1 }).limit(limit).toArray();
        return conversations.map(serializeConversation);
    }

    async function getConversation(customerIdValue, conversationId) {
        const customerId = objectId(customerIdValue, "customerId");
        const db = await database();
        return serializeConversation(await ownedConversation(db, customerId, conversationId));
    }

    async function getConversationMessages(customerIdValue, conversationId, limit = 100) {
        const customerId = objectId(customerIdValue, "customerId");
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new AIConversationError(400, "limit must be from 1 to 200.", "INVALID_INPUT");
        const db = await database();
        await ownedConversation(db, customerId, conversationId);
        const conversationObjectId = objectId(conversationId, "conversationId");
        const messages = await db.collection("ai_messages").find({ customerId, conversationId: conversationObjectId })
            .sort({ createdAt: -1, _id: -1 }).limit(limit).toArray();
        return messages.reverse().map(serializeMessage);
    }

    async function getRecentContext(customerIdValue, conversationId, contextLimit) {
        const customerId = objectId(customerIdValue, "customerId");
        if (!Number.isInteger(contextLimit) || contextLimit < 2 || contextLimit > 100) {
            throw new AIConversationError(400, "contextLimit must be from 2 to 100.", "INVALID_INPUT");
        }
        const db = await database();
        const conversation = await ownedConversation(db, customerId, conversationId);
        const conversationObjectId = objectId(conversationId, "conversationId");
        const messages = await db.collection("ai_messages").find({ customerId, conversationId: conversationObjectId })
            .sort({ createdAt: -1, _id: -1 }).limit(contextLimit).toArray();
        return {
            summary: conversation.summary || "",
            messages: messages.reverse().map((message) => ({
                role: message.role,
                content: contextualContent(message)
            }))
        };
    }

    async function saveMessage(customerIdValue, conversationId, { role, content, messageType = "text", metadata = {} }) {
        const customerId = objectId(customerIdValue, "customerId");
        if (!["user", "assistant"].includes(role)) throw new AIConversationError(400, "role must be user or assistant.", "INVALID_INPUT");
        if (typeof content !== "string" || !content.trim() || content.length > MAX_MESSAGE_LENGTH) {
            throw new AIConversationError(400, `content must be from 1 to ${MAX_MESSAGE_LENGTH} characters.`, "INVALID_INPUT");
        }
        if (typeof messageType !== "string" || !/^[a-z_]{1,50}$/.test(messageType)) {
            throw new AIConversationError(400, "messageType is invalid.", "INVALID_INPUT");
        }
        if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
            throw new AIConversationError(400, "metadata must be an object.", "INVALID_INPUT");
        }
        const db = await database();
        const conversation = await ownedConversation(db, customerId, conversationId);
        const timestamp = now();
        const message = {
            conversationId: conversation._id,
            customerId,
            role,
            content: content.trim(),
            messageType,
            metadata,
            createdAt: timestamp
        };
        const result = await db.collection("ai_messages").insertOne(message);
        message._id = result.insertedId;
        const update = { updatedAt: timestamp, lastMessageAt: timestamp };
        if (role === "user" && conversation.title === "New conversation") {
            update.title = content.trim().slice(0, 80);
        }
        await db.collection("ai_conversations").updateOne({ _id: conversation._id, customerId }, { $set: update });
        return serializeMessage(message);
    }

    async function summarizeConversation(customerIdValue, conversationId, { contextLimit, summarize }) {
        if (typeof summarize !== "function") throw new TypeError("summarize must be a function");
        const customerId = objectId(customerIdValue, "customerId");
        if (!Number.isInteger(contextLimit) || contextLimit < 2 || contextLimit > 100) {
            throw new AIConversationError(400, "contextLimit must be from 2 to 100.", "INVALID_INPUT");
        }
        const db = await database();
        const conversation = await ownedConversation(db, customerId, conversationId);
        const conversationObjectId = objectId(conversationId, "conversationId");
        const messagesCollection = db.collection("ai_messages");
        const messageCount = await messagesCollection.countDocuments({ customerId, conversationId: conversationObjectId });
        const targetCount = Math.max(0, messageCount - contextLimit);
        const summarizedCount = conversation.summaryMessageCount || 0;
        if (targetCount <= summarizedCount) return conversation.summary || "";
        const messagesToSummarize = await messagesCollection.find({ customerId, conversationId: conversationObjectId })
            .sort({ createdAt: 1, _id: 1 }).skip(summarizedCount).limit(targetCount - summarizedCount).toArray();
        if (!messagesToSummarize.length) return conversation.summary || "";
        const summary = await summarize({
            previousSummary: conversation.summary || "",
            messages: messagesToSummarize.map(({ role, content }) => ({ role, content }))
        });
        if (typeof summary !== "string" || !summary.trim()) throw new AIConversationError(503, "Conversation summary could not be generated.", "SUMMARY_FAILED");
        await db.collection("ai_conversations").updateOne({ _id: conversation._id, customerId }, {
            $set: {
                summary: summary.trim().slice(0, MAX_MESSAGE_LENGTH),
                summaryMessageCount: summarizedCount + messagesToSummarize.length,
                updatedAt: now()
            }
        });
        return summary.trim();
    }

    async function deleteConversation(customerIdValue, conversationId) {
        const customerId = objectId(customerIdValue, "customerId");
        const db = await database();
        const conversation = await ownedConversation(db, customerId, conversationId);
        await db.collection("ai_messages").deleteMany({ customerId, conversationId: conversation._id });
        await db.collection("ai_conversations").deleteOne({ _id: conversation._id, customerId });
        return { deleted: true };
    }

    return {
        createConversation,
        getConversations,
        getConversation,
        getConversationMessages,
        getRecentContext,
        saveMessage,
        summarizeConversation,
        deleteConversation
    };
}
