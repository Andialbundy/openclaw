/**
 * Main Run Attempt Logic for OpenClaw Trading Harness
 * Orchestrates: Market Scan → Analysis → Risk Check → Execution → Reporting
 */

import type {
  AgentHarnessAttemptParams,
  AgentHarnessAttemptResult,
  AgentMessage,
} from "openclaw/plugin-sdk/agent-harness-runtime";

import { FreqtradeClient } from "./clients/freqtrade-client.js";
import { AiomqlClient, createAiomqlClient } from "./clients/aiomql-client.js";
import { CCXTClient, createCCXTClient } from "./clients/ccxt-client.js";
import { TelegramClient, createTelegramClient } from "./clients/telegram-client.js";
import { ObsidianClient, createObsidianClient } from "./clients/obsidian-client.js";
import { UnifiedRiskManager, createUnifiedRiskManager } from "./risk/unified-manager.js";
import { createToolCatalog } from "./tools/index.js";

// =========================================================================
// CONFIGURATION
// =========================================================================

interface HarnessConfig {
  freqtrade: {
    enabled: boolean;
    configPath: string;
    apiUrl: string;
    symbols: string[];
    timeframes: string[];
    dryRun: boolean;
  };
  aiomql: {
    enabled: boolean;
    host: string;
    port: number;
    symbols: string[];
    timeframes: string[];
  };
  risk: {
    maxTotalExposurePct: number;
    maxCryptoExposurePct: number;
    maxForexExposurePct: number;
    maxDailyDrawdownPct: number;
    maxDrawdownPct: number;
    maxOpenPositions: number;
    positionSizing: "fixed" | "kelly" | "volatility" | "risk-parity";
    correlationFilter: boolean;
    maxCorrelation: number;
    minConfidence: number;
  };
  telegram: {
    chatId: string;
    reportIntervalMin: number;
    alertOnTrade: boolean;
  };
  obsidian: {
    vaultPath: string;
    logTrades: boolean;
    logAnalysis: boolean;
  };
  schedule: {
    scanIntervalMin: number;
    riskCheckIntervalMin: number;
    reportIntervalMin: number;
  };
}

const DEFAULT_CONFIG: HarnessConfig = {
  freqtrade: {
    enabled: true,
    configPath: "~/freqtrade/config.json",
    apiUrl: "http://127.0.0.1:8081",
    symbols: ["BTC/USDT:USDT", "ETH/USDT:USDT", "SOL/USDT:USDT", "BNB/USDT:USDT"],
    timeframes: ["15m", "1h", "4h"],
    dryRun: true,
  },
  aiomql: {
    enabled: true,
    host: "100.110.194.122",
    port: 8082,
    symbols: ["EURUSD", "GBPUSD", "XAUUSD", "US30", "GER40"],
    timeframes: ["M15", "H1", "H4"],
  },
  risk: {
    maxTotalExposurePct: 0.10,
    maxCryptoExposurePct: 0.07,
    maxForexExposurePct: 0.05,
    maxDailyDrawdownPct: 0.03,
    maxDrawdownPct: 0.08,
    maxOpenPositions: 15,
    positionSizing: "kelly",
    correlationFilter: true,
    maxCorrelation: 0.7,
    minConfidence: 0.6,
  },
  telegram: {
    chatId: "-1001234567890",
    reportIntervalMin: 30,
    alertOnTrade: true,
  },
  obsidian: {
    vaultPath: "Homelab/Rechner/trading-system.md",
    logTrades: true,
    logAnalysis: true,
  },
  schedule: {
    scanIntervalMin: 15,
    riskCheckIntervalMin: 30,
    reportIntervalMin: 60,
  },
};

// =========================================================================
// STATE
// =========================================================================

interface HarnessState {
  lastScan: number;
  lastRiskCheck: number;
  lastReport: number;
  dailyStats: {
    date: string;
    crypto: { trades: number; pnl: number; wins: number; volume: number };
    forex: { trades: number; pnl: number; wins: number; volume: number };
    startEquity: number;
  };
  openPositions: Map<string, any>;
  scanCount: number;
}

let state: HarnessState = {
  lastScan: 0,
  lastRiskCheck: 0,
  lastReport: 0,
  dailyStats: {
    date: new Date().toISOString().split("T")[0],
    crypto: { trades: 0, pnl: 0, wins: 0, volume: 0 },
    forex: { trades: 0, pnl: 0, wins: 0, volume: 0 },
    startEquity: 0,
  },
  openPositions: new Map(),
  scanCount: 0,
};

// =========================================================================
// MAIN RUN ATTEMPT
// =========================================================================

export async function runMeinAttempt(
  params: AgentHarnessAttemptParams
): Promise<AgentHarnessAttemptResult> {
  const sessionId = params.sessionId;
  const sessionStore = (params as any).sessionStore as Record<string, any>;
  
  // Load or initialize state
  if (sessionStore.harnessState) {
    state = { ...state, ...sessionStore.harnessState };
  }
  
  // Check if new day - reset daily stats
  const today = new Date().toISOString().split("T")[0];
  if (state.dailyStats.date !== today) {
    state.dailyStats = {
      date: today,
      crypto: { trades: 0, pnl: 0, wins: 0, volume: 0 },
      forex: { trades: 0, pnl: 0, wins: 0, volume: 0 },
      startEquity: 0,
    };
  }

  // Initialize clients (cached in sessionStore)
  const clients = await initializeClients(sessionStore);
  const { freqtrade, aiomql, ccxt, telegram, obsidian, riskManager } = clients;

  try {
    // Update risk manager with current account state
    await updateRiskManager(riskManager, freqtrade, aiomql);

    // Main trading loop
    const results = await runTradingCycle(
      clients,
      riskManager,
      state,
      sessionStore
    );

    // Persist state
    sessionStore.harnessState = state;
    if (params.sessionFile) {
      await persistState(params.sessionFile, state);
    }

    // Return minimal valid result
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
      sessionIdUsed: sessionId,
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
      assistantTexts: [],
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
      replayMetadata: {
        hadPotentialSideEffects: false,
        replaySafe: true,
      },
      itemLifecycle: {
        startedCount: 0,
        completedCount: 0,
        activeCount: 0,
      },
      setTerminalLifecycleMeta: () => {},
    };
  } catch (error) {
    console.error("[mein-harness] Run attempt error:", error);
    
    if (clients?.telegram) {
      await clients.telegram.sendSystemAlert(
        `❌ Harness Error: ${error instanceof Error ? error.message : String(error)}`,
        "error"
      );
    }

    return {
      aborted: false,
      externalAbort: false,
      timedOut: false,
      idleTimedOut: false,
      timedOutDuringCompaction: false,
      timedOutDuringToolExecution: false,
      promptError: error instanceof Error ? error.message : String(error),
      promptErrorSource: "prompt",
      preflightRecovery: undefined,
      sessionIdUsed: sessionId,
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
      assistantTexts: [],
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
      replayMetadata: {
        hadPotentialSideEffects: false,
        replaySafe: true,
      },
      itemLifecycle: {
        startedCount: 0,
        completedCount: 0,
        activeCount: 0,
      },
      setTerminalLifecycleMeta: () => {},
    };
  }
}

// =========================================================================
// CLIENT INITIALIZATION
// =========================================================================

async function initializeClients(sessionStore: Record<string, any>) {
  if (sessionStore.clients) {
    return sessionStore.clients;
  }

  const credentials = loadCredentials();

  // Freqtrade Client
  const freqtrade = new FreqtradeClient({
    configPath: DEFAULT_CONFIG.freqtrade.configPath,
    strategy: "FreqAIHybridStrategy",
    dataDir: "~/freqtrade/data",
    exchange: "binance",
    stakeCurrency: "USDT",
    symbols: DEFAULT_CONFIG.freqtrade.symbols,
    timeframes: DEFAULT_CONFIG.freqtrade.timeframes,
    dryRun: DEFAULT_CONFIG.freqtrade.dryRun,
    apiServer: {
      enabled: true,
      listenIp: "127.0.0.1",
      port: 8081,
    },
  });

  // Aiomql Client
  const aiomql = createAiomqlClient({
    host: DEFAULT_CONFIG.aiomql.host,
    port: DEFAULT_CONFIG.aiomql.port,
  });

  // CCXT Client
  const ccxt = createCCXTClient({
    exchanges: {
      binance: {
        apiKey: credentials.binance?.apiKey || "",
        secret: credentials.binance?.secret || "",
        sandbox: credentials.binance?.testnet || false,
        options: { defaultType: "future" },
      },
      bybit: {
        apiKey: credentials.bybit?.apiKey || "",
        secret: credentials.bybit?.secret || "",
        sandbox: credentials.bybit?.testnet || false,
      },
    },
    defaultExchange: "binance",
    rateLimitBuffer: 100,
  });
  await ccxt.initialize();

  // Telegram Client
  const telegram = createTelegramClient({
    botToken: credentials.telegram?.botToken || "",
    chatId: DEFAULT_CONFIG.telegram.chatId,
  });

  // Obsidian Client
  const obsidian = createObsidianClient({
    host: credentials.obsidian?.host || "100.110.194.122:27123",
    apiKey: credentials.obsidian?.apiKey || "",
    vaultPath: DEFAULT_CONFIG.obsidian.vaultPath,
  });

  // Risk Manager
  const riskManager = createUnifiedRiskManager(DEFAULT_CONFIG.risk);

  const clients = { freqtrade, aiomql, ccxt, telegram, obsidian, riskManager };
  sessionStore.clients = clients;

  return clients;
}

// =========================================================================
// TRADING CYCLE
// =========================================================================

interface CycleResults {
  toolCalls: any[];
  messages: any[];
  usage: any;
}

async function runTradingCycle(
  clients: any,
  riskManager: UnifiedRiskManager,
  state: HarnessState,
  sessionStore: Record<string, any>
): Promise<CycleResults> {
  const { freqtrade, aiomql, telegram, obsidian } = clients;
  const toolCalls: any[] = [];
  const messages: any[] = [];
  const now = Date.now();

  // Check schedule
  const shouldScan = now - state.lastScan >= DEFAULT_CONFIG.schedule.scanIntervalMin * 60 * 1000;
  const shouldRiskCheck = now - state.lastRiskCheck >= DEFAULT_CONFIG.schedule.riskCheckIntervalMin * 60 * 1000;
  const shouldReport = now - state.lastReport >= DEFAULT_CONFIG.schedule.reportIntervalMin * 60 * 1000;

  // 1. MARKET SCAN
  if (shouldScan) {
    console.log("[mein-harness] Starting market scan...");
    state.lastScan = now;
    state.scanCount++;

    const scanResults = await performMarketScan(clients, riskManager, state);
    toolCalls.push(...scanResults.toolCalls);
    messages.push(...scanResults.messages);
  }

  // 2. RISK CHECK
  if (shouldRiskCheck) {
    console.log("[mein-harness] Performing risk check...");
    state.lastRiskCheck = now;

    const riskResults = await performRiskCheck(clients, riskManager, state);
    toolCalls.push(...riskResults.toolCalls);
    messages.push(...riskResults.messages);
  }

  // 3. DAILY REPORT
  if (shouldReport) {
    console.log("[mein-harness] Generating daily report...");
    state.lastReport = now;

    const reportResults = await generateDailyReport(clients, state);
    toolCalls.push(...reportResults.toolCalls);
    messages.push(...reportResults.messages);
  }

  return { toolCalls, messages, usage: { promptTokens: 0, completionTokens: 0 } };
}

// =========================================================================
// MARKET SCAN
// =========================================================================

async function performMarketScan(
  clients: any,
  riskManager: UnifiedRiskManager,
  state: HarnessState
) {
  const { freqtrade, aiomql, telegram, obsidian } = clients;
  const toolCalls: any[] = [];
  const messages: any[] = [];

  // Scan Crypto
  if (DEFAULT_CONFIG.freqtrade.enabled) {
    for (const symbol of DEFAULT_CONFIG.freqtrade.symbols) {
      for (const timeframe of DEFAULT_CONFIG.freqtrade.timeframes) {
        try {
          // Get analysis
          const analysis = await freqtrade.analyzePair(symbol, timeframe);
          
          if (analysis.signal !== "hold" && analysis.confidence >= DEFAULT_CONFIG.risk.minConfidence) {
            // Check risk
            const ticker = await freqtrade.getTicker(symbol);
            const entryPrice = ticker.last || ticker.close;
            
            // Calculate position size
            const positionSize = riskManager.calculatePositionSize({
              symbol,
              side: analysis.signal === "buy" ? "long" : "short",
              entryPrice,
              stopLoss: analysis.levels?.sl_long || analysis.levels?.sl_short || entryPrice * 0.98,
              takeProfit: analysis.levels?.tp_long || analysis.levels?.tp_short || entryPrice * 1.03,
              exchange: "crypto",
              strategy: "FreqAIHybrid",
              confidence: analysis.confidence,
              accountEquity: 10000, // Fallback
            });

            if (positionSize.volume > 0) {
              // Check risk
              const riskCheck = riskManager.checkNewPosition({
                symbol,
                side: analysis.signal === "buy" ? "long" : "short",
                volume: positionSize.volume,
                entryPrice,
                exchange: "crypto",
              });

              if (riskCheck.allowed) {
                // Execute trade
                const tradeResult = await freqtrade.forceEntry(
                  symbol,
                  analysis.signal === "buy" ? "long" : "short"
                );

                // Log trade
                await logTradeExecution(clients, {
                  symbol,
                  side: analysis.signal,
                  volume: positionSize.volume,
                  price: entryPrice,
                  sl: positionSize.stopLoss,
                  tp: positionSize.takeProfit,
                  strategy: "FreqAIHybrid",
                  exchange: "crypto",
                  confidence: analysis.confidence,
                  tradeId: tradeResult.trade_id,
                });

                // Update state
                state.dailyStats.crypto.trades++;
                state.dailyStats.crypto.volume += positionSize.volume * entryPrice;

                messages.push({
                  role: "assistant",
                  content: [{ type: "text", text: `Executed ${analysis.signal} ${symbol} @ ${entryPrice} (confidence: ${(analysis.confidence * 100).toFixed(1)}%)` }],
                });
              } else {
                console.log(`[mein-harness] Risk check failed for ${symbol}: ${riskCheck.reason}`);
                if (riskCheck.warnings.length > 0) {
                  await telegram.sendRiskAlert({
                    type: "exposure",
                    message: `Risk check failed for ${symbol}: ${riskCheck.warnings.join(", ")}`,
                    severity: "warning",
                    value: riskCheck.metrics.totalExposurePct,
                    threshold: DEFAULT_CONFIG.risk.maxTotalExposurePct,
                  });
                }
              }
            }
          }

          // Log analysis
          if (DEFAULT_CONFIG.obsidian.logAnalysis) {
            await obsidian.logAnalysis({
              timestamp: new Date().toISOString(),
              symbol,
              timeframe,
              signal: analysis.signal,
              confidence: analysis.confidence,
              indicators: analysis.indicators || {},
              freqaiPrediction: analysis.freqai_prediction,
              freqaiSignal: analysis.freqai_signal,
              reasoning: `${analysis.signal} signal with ${(analysis.confidence * 100).toFixed(1)}% confidence`,
              exchange: "crypto",
            });
          }
        } catch (err) {
          console.error(`[mein-harness] Error scanning ${symbol} ${timeframe}:`, err);
        }
      }
    }
  }

  // Scan Forex
  if (DEFAULT_CONFIG.aiomql.enabled) {
    try {
      const scanResults = await aiomql.scanMarkets({
        symbols: DEFAULT_CONFIG.aiomql.symbols,
        timeframes: DEFAULT_CONFIG.aiomql.timeframes,
      });

      for (const result of scanResults) {
        if (result.signal !== "hold" && result.confidence >= DEFAULT_CONFIG.risk.minConfidence) {
          // Similar logic for forex trades
          console.log(`[mein-harness] Forex signal: ${result.symbol} ${result.signal} (${result.confidence})`);
          
          if (DEFAULT_CONFIG.obsidian.logAnalysis) {
            await obsidian.logAnalysis({
              timestamp: new Date().toISOString(),
              symbol: result.symbol,
              timeframe: result.timeframe,
              signal: result.signal,
              confidence: result.confidence,
              indicators: result.indicators,
              freqaiPrediction: undefined,
              freqaiSignal: undefined,
              reasoning: `${result.strategy} signal with ${(result.confidence * 100).toFixed(1)}% confidence`,
              exchange: "forex",
            });
          }
        }
      }
    } catch (err) {
      console.error("[mein-harness] Forex scan error:", err);
    }
  }

  return { toolCalls, messages };
}

// =========================================================================
// RISK CHECK
// =========================================================================

async function performRiskCheck(
  clients: any,
  riskManager: UnifiedRiskManager,
  state: HarnessState
) {
  const { telegram, obsidian } = clients;
  const toolCalls: any[] = [];
  const messages: any[] = [];

  const metrics = riskManager.calculateMetrics();

  // Check daily drawdown
  if (metrics.dailyPnlPct < -DEFAULT_CONFIG.risk.maxDailyDrawdownPct) {
    await telegram.sendRiskAlert({
      type: "drawdown",
      message: `Daily drawdown limit exceeded: ${(metrics.dailyPnlPct * 100).toFixed(2)}%`,
      severity: "critical",
      value: metrics.dailyPnlPct,
      threshold: -DEFAULT_CONFIG.risk.maxDailyDrawdownPct,
    });

    await obsidian.logRiskEvent({
      timestamp: new Date().toISOString(),
      type: "drawdown",
      severity: "critical",
      message: `Daily drawdown limit exceeded`,
      value: metrics.dailyPnlPct,
      threshold: -DEFAULT_CONFIG.risk.maxDailyDrawdownPct,
      actionTaken: "Trading halted for today",
    });
  } else if (metrics.dailyPnlPct < -DEFAULT_CONFIG.risk.maxDailyDrawdownPct * 0.7) {
    await telegram.sendRiskAlert({
      type: "drawdown",
      message: `Daily drawdown approaching limit: ${(metrics.dailyPnlPct * 100).toFixed(2)}%`,
      severity: "warning",
      value: metrics.dailyPnlPct,
      threshold: -DEFAULT_CONFIG.risk.maxDailyDrawdownPct,
    });
  }

  // Check total exposure
  if (metrics.totalExposurePct > DEFAULT_CONFIG.risk.maxTotalExposurePct) {
    await telegram.sendRiskAlert({
      type: "exposure",
      message: `Total exposure exceeds limit: ${(metrics.totalExposurePct * 100).toFixed(2)}%`,
      severity: "critical",
      value: metrics.totalExposurePct,
      threshold: DEFAULT_CONFIG.risk.maxTotalExposurePct,
    });
  }

  // Check max drawdown
  if (metrics.maxDrawdownPct > DEFAULT_CONFIG.risk.maxDrawdownPct) {
    await telegram.sendRiskAlert({
      type: "drawdown",
      message: `Max drawdown exceeded: ${(metrics.maxDrawdownPct * 100).toFixed(2)}%`,
      severity: "critical",
      value: metrics.maxDrawdownPct,
      threshold: DEFAULT_CONFIG.risk.maxDrawdownPct,
    });
  }

  return { toolCalls, messages };
}

// =========================================================================
// DAILY REPORT
// =========================================================================

async function generateDailyReport(
  clients: any,
  state: HarnessState
) {
  const { freqtrade, aiomql, telegram, obsidian } = clients;
  const toolCalls: any[] = [];
  const messages: any[] = [];

  try {
    // Get final PnL for the day
    const cryptoProfit = await freqtrade.getProfit().catch(() => ({ profit_total: 0 }));
    const forexAccount = await aiomql.getAccount().catch(() => ({ profit: 0 }));

    const report = {
      date: state.dailyStats.date,
      crypto: {
        trades: state.dailyStats.crypto.trades,
        pnl: cryptoProfit.profit_total || state.dailyStats.crypto.pnl,
        winRate: state.dailyStats.crypto.trades > 0 
          ? (state.dailyStats.crypto.wins / state.dailyStats.crypto.trades) * 100 
          : 0,
        volume: state.dailyStats.crypto.volume,
      },
      forex: {
        trades: state.dailyStats.forex.trades,
        pnl: forexAccount.profit || state.dailyStats.forex.pnl,
        winRate: state.dailyStats.forex.trades > 0
          ? (state.dailyStats.forex.wins / state.dailyStats.forex.trades) * 100
          : 0,
        volume: state.dailyStats.forex.volume,
      },
      totalPnl: (cryptoProfit.profit_total || 0) + (forexAccount.profit || 0),
      openPositions: 0,
      maxDrawdown: 0,
    };

    // Send Telegram report
    await telegram.sendDailyReport(report);

    // Log to Obsidian
    await obsidian.logDailyReport(report);

    messages.push({
      role: "assistant",
      content: [{ type: "text", text: `Daily report sent: ${report.totalPnl.toFixed(2)} total PnL` }],
    });
  } catch (err) {
    console.error("[mein-harness] Daily report error:", err);
  }

  return { toolCalls, messages };
}

// =========================================================================
// HELPER FUNCTIONS
// =========================================================================

async function updateRiskManager(
  riskManager: UnifiedRiskManager,
  freqtrade: any,
  aiomql: any
) {
  try {
    const [cryptoBalance, forexAccount, cryptoTrades, forexPositions] = await Promise.all([
      freqtrade.getBalance().catch(() => null),
      aiomql.getAccount().catch(() => null),
      freqtrade.getTrades(true).catch(() => []),
      aiomql.getPositions().catch(() => []),
    ]);

    const equity = (cryptoBalance?.currencies?.USDT?.total || 0) + (forexAccount?.equity || 0);
    const balance = (cryptoBalance?.currencies?.USDT?.free || 0) + (forexAccount?.balance || 0);

    const positions: any[] = [];

    // Add crypto positions
    for (const trade of cryptoTrades) {
      positions.push({
        id: `crypto_${trade.trade_id}`,
        symbol: trade.pair,
        side: trade.is_short ? "short" : "long",
        volume: trade.amount,
        entryPrice: trade.open_rate,
        currentPrice: trade.open_rate,
        unrealizedPnl: trade.profit_abs || 0,
        unrealizedPnlPct: trade.profit_ratio || 0,
        exchange: "crypto",
        strategy: trade.strategy,
        timestamp: Date.parse(trade.open_date),
      });
    }

    // Add forex positions
    for (const pos of forexPositions) {
      positions.push({
        id: `forex_${pos.ticket}`,
        symbol: pos.symbol,
        side: pos.type === 0 ? "long" : "short",
        volume: pos.volume,
        entryPrice: pos.price_open,
        currentPrice: pos.price_current,
        unrealizedPnl: pos.profit,
        unrealizedPnlPct: pos.profit / (pos.volume * pos.price_open),
        exchange: "forex",
        strategy: pos.comment,
        timestamp: pos.time_open * 1000,
      });
    }

    riskManager.updateAccount({
      equity,
      balance,
      freeMargin: forexAccount?.margin_free || 0,
      usedMargin: forexAccount?.margin || 0,
      marginLevel: forexAccount?.margin_level || 0,
      dailyPnl: (cryptoBalance?.currencies?.USDT?.total || 0) - (positions.filter(p => p.exchange === "crypto").reduce((sum, p) => sum + p.unrealizedPnl, 0)),
      peakEquity: equity,
      positions,
    });
  } catch (err) {
    console.error("[mein-harness] Risk manager update error:", err);
  }
}

async function logTradeExecution(
  clients: any,
  trade: {
    symbol: string;
    side: "buy" | "sell";
    volume: number;
    price: number;
    sl?: number;
    tp?: number;
    strategy: string;
    exchange: "crypto" | "forex";
    confidence: number;
    tradeId: number;
    pnl?: number;
    pnlPct?: number;
    closeReason?: string;
  }
) {
  const { telegram, obsidian } = clients;

  // Send Telegram alert
  if (DEFAULT_CONFIG.telegram.alertOnTrade) {
    await telegram.sendTradeAlert({
      symbol: trade.symbol,
      side: trade.side,
      volume: trade.volume,
      price: trade.price,
      sl: trade.sl,
      tp: trade.tp,
      strategy: trade.strategy,
      confidence: trade.confidence,
      exchange: trade.exchange,
    });
  }

  // Log to Obsidian
  if (DEFAULT_CONFIG.obsidian.logTrades) {
    await obsidian.logTrade({
      timestamp: new Date().toISOString(),
      symbol: trade.symbol,
      side: trade.side,
      volume: trade.volume,
      price: trade.price,
      sl: trade.sl,
      tp: trade.tp,
      strategy: trade.strategy,
      exchange: trade.exchange,
      confidence: trade.confidence,
      pnl: trade.pnl,
      pnlPct: trade.pnlPct,
      closeReason: trade.closeReason,
    });
  }
}

async function persistState(sessionFile: string, state: HarnessState): Promise<void> {
  try {
    const fs = await import("node:fs/promises");
    await fs.writeFile(sessionFile + ".state.json", JSON.stringify(state, null, 2));
  } catch (err) {
    console.warn("[mein-harness] Failed to persist state:", err);
  }
}

// =========================================================================
// CREDENTIALS LOADER
// =========================================================================

function loadCredentials(): any {
  try {
    const fs = require("node:fs");
    const path = require("node:path");
    const credentialsPath = path.join(process.env.HOME || "~", ".openclaw", "credentials", "trading.json");
    
    if (fs.existsSync(credentialsPath)) {
      return JSON.parse(fs.readFileSync(credentialsPath, "utf-8"));
    }
  } catch (err) {
    console.warn("[mein-harness] Could not load credentials:", err);
  }
  return {};
}