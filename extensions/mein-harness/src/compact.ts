import type { AgentHarnessCompactParams } from "openclaw/plugin-sdk/agent-harness-runtime";
import { getSharedMeinClient } from "./shared-client.js";

export async function maybeCompactMeinSession(
  params: AgentHarnessCompactParams
): Promise<void> {
  const client = getSharedMeinClient();
  
  try {
    // Get current state for compact summary
    const [status, balance, openTrades, perf] = await Promise.all([
      client.getStatus(),
      client.getBalance(),
      client.getTrades(true),
      client.getPerformance(),
    ]);

    const usdt = balance.find(b => b.currency === "USDT");
    const totalStake = openTrades.reduce((sum, t) => sum + t.stake_amount, 0);

    // Create compact summary
    const compactSummary = [
      `## Trading Session Compact - ${new Date().toISOString()}`,
      "",
      `**Bot**: ${status.status} | ${status.state}`,
      `**Balance**: ${usdt?.total.toFixed(2) || 0} USDT (Free: ${usdt?.free.toFixed(2) || 0})`,
      `**Open Trades**: ${openTrades.length} | Deployed: ${totalStake.toFixed(2)} USDT`,
      `**Performance**: Win Rate ${(perf?.winrate || 0).toFixed(1)}% | PF ${(perf?.profit_factor || 0).toFixed(2)}`,
      "",
      "### Open Positions:",
      ...openTrades.map(t => 
        `- ${t.pair} ${t.is_short ? "SHORT" : "LONG"} @ ${t.open_rate} | ${t.stake_amount} USDT | ${t.leverage}x`
      ),
      "",
    ].join("\n");

    // Log compact summary to Obsidian
    await client.logToObsidian(compactSummary);
    
    console.log("Session compacted and logged to Obsidian");
  } catch (error) {
    console.error("Compact error:", error);
  }
}