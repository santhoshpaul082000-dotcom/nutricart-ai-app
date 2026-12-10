
const allowedKeywords = [
    "leave",
    "salary",
    "employee",
    "attendance",
    "payroll",
    "company",
    "policy"
];

export async function keywordBasedDomainRestriction(question) {

    const normalizedQuestion = question.toLowerCase();

    const isAllowed = allowedKeywords.some(keyword =>
        normalizedQuestion.includes(keyword)
    );

    return isAllowed;
}

