import type {
  AgentHarness,
  AgentHarnessAttemptParams,
  AgentHarnessAttemptResult,
  AgentHarnessCompactParams,
  AgentHarnessResetParams,
  AgentHarnessSideQuestionParams,
  AgentHarnessSideQuestionResult,
  AgentHarnessSupportContext,
  ContextEngineHostCapability,
} from "openclaw/plugin-sdk/agent-harness-runtime";

const DEFAULT_PROVIDER_IDS = new Set(["mein-provider", "custom-llm", "trading"]);

const HOST_CAPABILITIES: readonly ContextEngineHostCapability[] = [
  "bootstrap",
  "assemble-before-prompt",
  "after-turn",
  "compact",
] as const;

/**
 * Creates the Trading Analysis Harness for OpenClaw
 * Supports provider IDs: "trading", "mein-provider", "custom-llm"
 */
export function createMeinHarness(options?: {
  id?: string;
  label?: string;
  providerIds?: Iterable<string>;
}): AgentHarness {
  const providerIds = new Set(
    [...(options?.providerIds ?? DEFAULT_PROVIDER_IDS)].map((id) =>
      id.trim().toLowerCase(),
    ),
  );

  return {
    id: options?.id ?? "mein-harness",
    label: options?.label ?? "Trading Analysis Harness (Freqtrade + aiomql)",
    contextEngineHostCapabilities: HOST_CAPABILITIES,
    deliveryDefaults: {
      sourceVisibleReplies: "message_tool",
    },
    supports: (ctx: AgentHarnessSupportContext) => {
      const provider = ctx.provider.trim().toLowerCase();
      if (providerIds.has(provider)) {
        return { supported: true, priority: 100 };
      }
      return {
        supported: false,
        reason: `provider is not one of: ${[...providerIds].toSorted().join(", ")}`,
      };
    },
    runAttempt: async (params: AgentHarnessAttemptParams): Promise<AgentHarnessAttemptResult> => {
      const { runMeinAttempt } = await import("./run-attempt.js");
      return runMeinAttempt(params);
    },
    runSideQuestion: async (params: AgentHarnessSideQuestionParams): Promise<AgentHarnessSideQuestionResult> => {
      const { runMeinSideQuestion } = await import("./side-question.js");
      const result = await runMeinSideQuestion(params);
      if (typeof result === "string") {
        return { text: result };
      }
      return result;
    },
    compact: async (params: AgentHarnessCompactParams) => {
      const { maybeCompactMeinSession } = await import("./compact.js");
      const result = await maybeCompactMeinSession(params);
      return result ?? { ok: true, compacted: false, reason: "No compaction performed" };
    },
    reset: async (params: AgentHarnessResetParams) => {
      if (params.sessionFile) {
        const { clearMeinBinding } = await import("./session-binding.js");
        await clearMeinBinding(params);
      }
    },
    dispose: async () => {
      const { clearSharedMeinClient } = await import("./shared-client.js");
      await clearSharedMeinClient();
    },
  };
}