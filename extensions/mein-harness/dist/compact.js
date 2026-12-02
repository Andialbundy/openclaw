export async function maybeCompactMeinSession(params) {
    // TODO: Implementiere Compaction Logik
    // Wird aufgerufen wenn Session komprimiert werden soll (Token-Limit, etc.)
    console.log("[mein-harness] compact called", {
        sessionId: params.sessionId,
        reason: params.reason,
    });
    return {
        compacted: false,
        reason: "not implemented",
    };
}
//# sourceMappingURL=compact.js.map