
export async function domainRestriction(question, prompt, llm) {
    try {
        const response = await llm.invoke(
            `${prompt}\n\nUser Question: ${question}`
        );

        const result = response.content.trim().toUpperCase();

        return result === "ALLOW";

    } catch (error) {
        console.error("Domain Restriction Error:", error.message);
        return false;
    }
}
