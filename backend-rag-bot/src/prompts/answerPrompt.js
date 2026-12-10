export function answerPrompt(context, question) {
    return `
You are a helpful AI assistant.

Answer the user's question using ONLY the provided context.

If the answer is unavailable, say:
"I don't have enough information to answer this question."

Context:
${context}

User Question:
${question}

Answer:
`;
}