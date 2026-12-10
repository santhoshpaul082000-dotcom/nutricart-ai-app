
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { fileURLToPath } from "url";

import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";

import { connectDB } from "./config/db.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function main() {

    const db = await connectDB();

    try {

        // 1. Read document
        const filePath = path.join(__dirname, "../docs/info.txt");
        const content = fs.readFileSync(filePath, "utf-8");

        console.log("Document loaded successfully!");

        // 2. Initialize Text Splitter
        const splitter = new RecursiveCharacterTextSplitter({
            chunkSize: 500,
            chunkOverlap: 50,
        });

        // 3. Split document
        const chunks = await splitter.splitText(content);

        console.log("Total Chunks:", chunks.length);

        // 4. Initialize Google Embeddings
        const embeddings = new GoogleGenerativeAIEmbeddings({
            model: process.env.EMBEDDING_MODEL,
            apiKey: process.env.GOOGLE_API_KEY,
        });

        // 5. Generate embeddings for all chunks
        const vectors = await embeddings.embedDocuments(chunks);

        // 6. Display chunks and embeddings
        chunks.forEach((chunk, index) => {

            console.log(`\nChunk ${index + 1}:`);
            console.log(chunk);

            console.log("Vector Dimensions:", vectors[index].length);
            console.log("Embedding:", vectors[index]);

        });

        // 7. Store chunks in MongoDB
        const collection = db.collection("rag_collection");

        const documents = chunks.map((chunk, index) => ({
            content: chunk,
            embedding: vectors[index],
            metadata: {
                source: "info.txt",
                chunkIndex: index
            }
        }));
        await collection.deleteMany({});

        await collection.insertMany(documents);

        console.log("Chunks and embeddings stored successfully!");

    } catch (error) {

        console.error("RAG Processing Error:", error.message);

    }
}

main();
