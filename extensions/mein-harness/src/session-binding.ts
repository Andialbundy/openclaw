import type { AgentHarnessResetParams } from "openclaw/plugin-sdk/agent-harness-runtime";
import { getSharedMeinClient } from "./shared-client.js";

export async function clearMeinBinding(
  params: AgentHarnessResetParams
): Promise<void> {
  try {
    const client = getSharedMeinClient();

    // Log session end to Obsidian
    await client.logToObsidian([
      `## Session Ended - ${new Date().toISOString()}`,
      "",
      `Session file: ${params.sessionFile ?? "unknown"}`,
      "",
    ].join("\n"));

    console.log("Session binding cleared");
  } catch (error) {
    console.error("Session binding clear error:", error);
  }
}
