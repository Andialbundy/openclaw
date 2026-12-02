const DEFAULT_PROVIDER_IDS = new Set(["mein-provider", "custom-llm"]);
const HOST_CAPABILITIES = [
    "bootstrap",
    "assemble-before-prompt",
    "after-turn",
    "compact",
];
export function createMeinHarness(options) {
    const providerIds = new Set([...(options?.providerIds ?? DEFAULT_PROVIDER_IDS)].map((id) => id.trim().toLowerCase()));
    return {
        id: options?.id ?? "mein-harness",
        label: options?.label ?? "Mein Custom Harness",
        contextEngineHostCapabilities: HOST_CAPABILITIES,
        deliveryDefaults: {
            sourceVisibleReplies: "automatic",
        },
        supports: (ctx) => {
            const provider = ctx.provider.trim().toLowerCase();
            if (providerIds.has(provider)) {
                return { supported: true, priority: 100 };
            }
            return {
                supported: false,
                reason: `provider is not one of: ${[...providerIds].toSorted().join(", ")}`,
            };
        },
        runAttempt: async (params) => {
            const { runMeinAttempt } = await import("./run-attempt.js");
            return runMeinAttempt(params);
        },
        runSideQuestion: async (params) => {
            const { runMeinSideQuestion } = await import("./side-question.js");
            return runMeinSideQuestion(params);
        },
        compact: async (params) => {
            const { maybeCompactMeinSession } = await import("./compact.js");
            return maybeCompactMeinSession(params);
        },
        reset: async (params) => {
            if (params.sessionFile) {
                const { clearMeinBinding } = await import("./session-binding.js");
                await clearMeinBinding(params.sessionFile);
            }
        },
        dispose: async () => {
            const { clearSharedMeinClient } = await import("./shared-client.js");
            await clearSharedMeinClient();
        },
    };
}
//# sourceMappingURL=harness.js.map