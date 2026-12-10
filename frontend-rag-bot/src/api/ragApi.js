import { apiRequest } from "../shared/api/apiClient";
import { logger } from "../utils/logger";

export async function checkHealth() {
  const startedAt = performance.now();
  try {
    const data = await apiRequest("/");
    logger.info("HealthCheck", "Backend is healthy", {
      durationMs: Math.round(performance.now() - startedAt),
    });
    return data;
  } catch (error) {
    logger.error("HealthCheck", "Unable to reach backend", {
      status: error.status,
      durationMs: Math.round(performance.now() - startedAt),
      error: error.message,
    });
    throw error;
  }
}

export async function askQuestion(question) {
  const trimmed = question.trim();
  const startedAt = performance.now();
  logger.info("AskAPI", "Sending question", { length: trimmed.length });

  try {
    const data = await apiRequest("/api/ask", {
      method: "POST",
      body: { question: trimmed },
    });
    if (data?.success === false) {
      throw new Error(data.message || "The RAG request failed.");
    }
    logger.info("AskAPI", "Answer received", {
      durationMs: Math.round(performance.now() - startedAt),
    });
    return data;
  } catch (error) {
    logger.error("AskAPI", "Question request failed", {
      status: error.status,
      durationMs: Math.round(performance.now() - startedAt),
      error: error.message,
    });
    throw error;
  }
}
