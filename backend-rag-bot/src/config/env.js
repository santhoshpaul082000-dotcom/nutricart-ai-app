import dotenv from "dotenv";

dotenv.config();

const REQUIRED_ENV_VARS = [
    "MONGO_URI",
    "GOOGLE_API_KEY",
    "LLM_MODEL",
    "EMBEDDING_MODEL",
    "AUTH_JWT_SECRET"
];

export function validateEnv() {
    const missing = REQUIRED_ENV_VARS.filter((key) => !process.env[key]?.trim());

    if (missing.length > 0) {
        throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
    }
    if (Buffer.byteLength(process.env.AUTH_JWT_SECRET) < 32) {
        throw new Error("AUTH_JWT_SECRET must be at least 32 bytes");
    }
}
