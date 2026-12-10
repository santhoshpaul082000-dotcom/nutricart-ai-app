import dotenv from "dotenv";

dotenv.config();

const REQUIRED_ENV_VARS = [
    "MONGO_URI",
    "GOOGLE_API_KEY",
    "LLM_MODEL",
    "EMBEDDING_MODEL"
];

export function validateEnv() {
    const missing = REQUIRED_ENV_VARS.filter((key) => !process.env[key]?.trim());

    if (missing.length > 0) {
        throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
    }
}
