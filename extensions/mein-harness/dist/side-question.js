export async function runMeinSideQuestion(params) {
    // TODO: Implementiere Side-Question Logik
    // Wird für Follow-up Fragen während eines Agent-Runs aufgerufen
    console.log("[mein-harness] runSideQuestion called", {
        question: params.question,
        sessionId: params.sessionId,
    });
    return {
        text: `[mein-harness] Side question received: ${params.question}`,
    };
}
//# sourceMappingURL=side-question.js.map