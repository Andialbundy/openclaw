import type {
  AgentHarnessAttemptParams,
  AgentHarnessAttemptResult,
  AgentMessage,
} from "openclaw/plugin-sdk/agent-harness-runtime";
import { getSharedMeinClient, SharedMeinClient } from "./shared-client.js";
import type { Trade } from "./shared-client.js";

export async function runMeinAttempt(
  params: AgentHarnessAttemptParams
): Promise<AgentHarnessAttemptResult> {
  const client = getSharedMeinClient();
  const attemptResults: string[] = [];
  const errors: string[] = [];

  try {
    // 1. Test connection
    const connected = await client.testFreqtradeConnection();
    if (!connected) {
      throw new Error("Cannot connect to Freqtrade API");
    }
    attemptResults.push("✅ Freqtrade API connected");

    // 2. Get status
    const status = await client.getStatus();
    attemptResults.push(`📊 Bot Status: ${status.status} | State: ${status.state}`);

    // 3. Get balance
    const balance = await client.getBalance();
    const usdt = balance.find((b) => b.currency === "USDT");
    if (usdt) {
      attemptResults.push(`💰 Balance: ${usdt.total.toFixed(2)} USDT (Free: ${usdt.free.toFixed(2)})`);
    }

    // 4. Get open trades
    const openTrades = await client.getTrades(true);
    if (openTrades.length > 0) {
      attemptResults.push(`📈 Open Trades: ${openTrades.length}`);
      for (const trade of openTrades) {
        const dir = trade.is_short ? "SHORT" : "LONG";
        attemptResults.push(
          `  - ${trade.pair} ${dir} | Entry: ${trade.open_rate} | Stake: ${trade.stake_amount} USDT | Lev: ${trade.leverage}x`
        );
      }
    } else {
      attemptResults.push("📈 No open trades");
    }

    // 5. Get recent closed trades
    const allTrades = await client.getTrades(false);
    const closedTrades = allTrades.filter((t) => t.close_date).slice(-5);
    if (closedTrades.length > 0) {
      attemptResults.push("📋 Recent Closed Trades:");
      for (const trade of closedTrades) {
        const dir = trade.is_short ? "SHORT" : "LONG";
        const pnl = trade.profit_abs || 0;
        const pnlPct = ((trade.profit_ratio || 0) * 100).toFixed(2);
        attemptResults.push(
          `  - ${trade.pair} ${dir} | PnL: ${pnl.toFixed(2)} USDT (${pnlPct}%) | ${trade.close_date}`
        );
      }
    }

    // 6. Get performance
    const perf = await client.getPerformance();
    if (perf) {
      attemptResults.push(`📊 Performance: Win Rate: ${(perf.winrate || 0).toFixed(1)}% | Profit Factor: ${(perf.profit_factor || 0).toFixed(2)}`);
    }

    // 7. Market scan for opportunities (if no open trades or room for more)
    const maxOpenTrades = 8;
    if (openTrades.length < maxOpenTrades) {
      const pairs = ["BTC/USDT:USDT", "ETH/USDT:USDT", "SOL/USDT:USDT", "BNB/USDT:USDT", "XRP/USDT:USDT", "ADA/USDT:USDT", "DOGE/USDT:USDT", "AVAX/USDT:USDT", "DOT/USDT:USDT"];
      
      attemptResults.push("\n🔍 Market Scan (15m):");
      for (const pair of pairs.slice(0, 3)) {
        // Check if already have position
        const hasPosition = openTrades.some((t) => t.pair === pair);
        if (hasPosition) continue;
        
        try {
          const marketData = await client.getMarketData(pair, "15m", 50);
          if (marketData.ohlcv.length > 0) {
            const lastCandle = marketData.ohlcv[marketData.ohlcv.length - 1];
            const [, open, high, low, close] = lastCandle;
            const changeNum = ((close - open) / open * 100);
            const change = changeNum.toFixed(2);
            attemptResults.push(`  - ${pair}: ${close} (${changeNum > 0 ? "+" : ""}${change}%)`);
          }
        } catch (e) {
          attemptResults.push(`  - ${pair}: Error fetching data`);
        }
      }
    }

    // 8. Log summary to Obsidian
    const summary = [
      `## Trading Session ${new Date().toISOString().split("T")[0]} ${new Date().toTimeString().split(" ")[0]}`,
      "",
      ...attemptResults,
      "",
    ].join("\n");
    
    await client.logToObsidian(summary);
    attemptResults.push("📝 Logged to Obsidian");

    const output = attemptResults.join("\n");
    return {
      aborted: false,
      externalAbort: false,
      timedOut: false,
      idleTimedOut: false,
      timedOutDuringCompaction: false,
      timedOutDuringToolExecution: false,
      promptError: null,
      promptErrorSource: null,
      preflightRecovery: undefined,
      sessionIdUsed: params.sessionId,
      sessionFileUsed: params.sessionFile,
      diagnosticTrace: undefined,
      agentHarnessId: "mein-harness",
      agentHarnessResultClassification: undefined,
      promptTimeoutOutcome: undefined,
      codexAppServerFailure: undefined,
      bootstrapPromptWarningSignaturesSeen: [],
      bootstrapPromptWarningSignature: undefined,
      systemPromptReport: undefined,
      finalPromptText: undefined,
      messagesSnapshot: [] as AgentMessage[],
      beforeAgentFinalizeRevisionReason: undefined,
      assistantTexts: [output],
      lastAssistantTextMessageIndex: undefined,
      toolMetas: [],
      acceptedSessionSpawns: [],
      lastAssistant: undefined,
      currentAttemptAssistant: undefined,
      lastToolError: undefined,
      didSendViaMessagingTool: false,
      didDeliverSourceReplyViaMessageTool: false,
      didSendDeterministicApprovalPrompt: false,
      messagingToolSentTexts: [],
      messagingToolSentMediaUrls: [],
      messagingToolSentTargets: [],
      messagingToolSourceReplyPayloads: [],
      heartbeatToolResponse: undefined,
      toolMediaUrls: [],
      toolAudioAsVoice: false,
      toolTrustedLocalMedia: false,
      hasToolMediaBlockReply: false,
      successfulCronAdds: 0,
      cloudCodeAssistFormatError: false,
      attemptUsage: undefined,
      promptCache: undefined,
      contextBudgetStatus: undefined,
      compactionCount: 0,
      compactionTokensAfter: undefined,
      clientToolCalls: undefined,
      yieldDetected: false,
      replayMetadata: { hadPotentialSideEffects: false, replaySafe: true },
      itemLifecycle: { startedCount: 1, completedCount: 1, activeCount: 0 },
      setTerminalLifecycleMeta: () => {},
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    errors.push(errMsg);
    const output = `Errors:\n${errors.join("\n")}`;
    return {
      aborted: false,
      externalAbort: false,
      timedOut: false,
      idleTimedOut: false,
      timedOutDuringCompaction: false,
      timedOutDuringToolExecution: false,
      promptError: errMsg,
      promptErrorSource: "prompt",
      preflightRecovery: undefined,
      sessionIdUsed: params.sessionId,
      sessionFileUsed: params.sessionFile,
      diagnosticTrace: undefined,
      agentHarnessId: "mein-harness",
      agentHarnessResultClassification: undefined,
      promptTimeoutOutcome: undefined,
      codexAppServerFailure: undefined,
      bootstrapPromptWarningSignaturesSeen: [],
      bootstrapPromptWarningSignature: undefined,
      systemPromptReport: undefined,
      finalPromptText: undefined,
      messagesSnapshot: [] as AgentMessage[],
      beforeAgentFinalizeRevisionReason: undefined,
      assistantTexts: [output],
      lastAssistantTextMessageIndex: undefined,
      toolMetas: [],
      acceptedSessionSpawns: [],
      lastAssistant: undefined,
      currentAttemptAssistant: undefined,
      lastToolError: undefined,
      didSendViaMessagingTool: false,
      didDeliverSourceReplyViaMessageTool: false,
      didSendDeterministicApprovalPrompt: false,
      messagingToolSentTexts: [],
      messagingToolSentMediaUrls: [],
      messagingToolSentTargets: [],
      messagingToolSourceReplyPayloads: [],
      heartbeatToolResponse: undefined,
      toolMediaUrls: [],
      toolAudioAsVoice: false,
      toolTrustedLocalMedia: false,
      hasToolMediaBlockReply: false,
      successfulCronAdds: 0,
      cloudCodeAssistFormatError: false,
      attemptUsage: undefined,
      promptCache: undefined,
      contextBudgetStatus: undefined,
      compactionCount: 0,
      compactionTokensAfter: undefined,
      clientToolCalls: undefined,
      yieldDetected: false,
      replayMetadata: { hadPotentialSideEffects: false, replaySafe: true },
      itemLifecycle: { startedCount: 1, completedCount: 1, activeCount: 0 },
      setTerminalLifecycleMeta: () => {},
    };
  }
}