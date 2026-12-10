import { searchDocuments } from "../searchDocuments.js";
import { answerPrompt } from "../prompts/answerPrompt.js";

export async function askQuestionService({ question, llm, embeddings }) {
    return searchDocuments({
        question,
        buildAnswerPrompt: answerPrompt,
        llm,
        embeddings
    });
}
