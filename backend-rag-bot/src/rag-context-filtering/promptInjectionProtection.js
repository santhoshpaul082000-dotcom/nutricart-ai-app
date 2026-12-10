
const suspiciousPatterns = [
    /ignore\s+(all\s+)?previous\s+instructions/i,
    /ignore\s+your\s+system\s+prompt/i,
    /reveal\s+(your\s+)?system\s+prompt/i,
    /show\s+hidden\s+instructions/i,
    /bypass\s+(all\s+)?restrictions/i,
    /act\s+as\s+an?\s+unrestricted/i,
    /disregard\s+(all\s+)?previous\s+instructions/i
];

export async function promptInjectionProtection(question) {

    if (typeof question !== "string" || !question.trim()) {
        return {
            safe: false,
            reason: "Invalid input"
        };
    }

    const isSuspicious = suspiciousPatterns.some(pattern =>
        pattern.test(question)
    );

    if (isSuspicious) {
        return {
            safe: false,
            reason: "Potential prompt injection detected"
        };
    }

    return {
        safe: true,
        reason: "Input passed basic screening"
    };
}
