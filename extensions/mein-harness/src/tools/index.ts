/**
 * Tool Catalog for OpenClaw Trading Harness.
 * All tools available to the LLM agent during a harness run.
 *
 * Tool implementations are thin wrappers around the harness clients.
 * If a client isn't initialized yet, execute() throws — the harness can still
 * run in scan/analysis-only mode for the clients that are available.
 *
 * Errors are thrown (not encoded in content), per the AgentTool contract.
 */

import { Type } from "typebox";
import type { TSchema, Static } from "typebox";
import type { AnyAgentTool } from "openclaw/plugin-sdk/agent-harness-runtime";

type ToolResult = {
  content: { type: "text"; text: string }[];
  details: unknown;
};

type HarnessClients = {
  freqtrade?: any;
  aiomql?: any;
  ccxt?: any;
  telegram?: any;
  obsidian?: any;
  riskManager?: any;
};

// ---------------------------------------------------------------------------
// Parameter schemas (TypeBox, shared with AnyAgentTool.parameters)
// ---------------------------------------------------------------------------

const SymbolSchema = Type.String({ description: "Trading symbol, e.g. BTC/USDT, EURUSD, XAUUSD" });
const TimeframeSchema = Type.String({ description: "Timeframe, e.g. 15m, 1h, 4h, M15, H1, H4" });
const SideSchema = Type.Union([Type.Literal("buy"), Type.Literal("sell")]);
const ExchangeSchema = Type.Union([Type.Literal("crypto"), Type.Literal("forex")]);

const MarketDataParams = Type.Object({
  symbol: SymbolSchema,
  timeframe: TimeframeSchema,
  exchange: ExchangeSchema,
});

const PositionsParams = Type.Object({
  exchange: Type.Optional(ExchangeSchema),
});

const AnalyzeSetupParams = Type.Object({
  symbol: SymbolSchema,
  timeframe: TimeframeSchema,
  exchange: ExchangeSchema,
});

const CheckRiskParams = Type.Object({
  symbol: SymbolSchema,
  side: SideSchema,
  volume: Type.Number({ minimum: 0 }),
  entryPrice: Type.Number({ minimum: 0 }),
  exchange: ExchangeSchema,
});

const ExecuteTradeParams = Type.Object({
  symbol: SymbolSchema,
  side: SideSchema,
  volume: Type.Number({ minimum: 0 }),
  price: Type.Number({ minimum: 0 }),
  stopLoss: Type.Number({ minimum: 0 }),
  takeProfit: Type.Number({ minimum: 0 }),
  exchange: ExchangeSchema,
  strategy: Type.String(),
  confidence: Type.Number({ minimum: 0, maximum: 1 }),
});

const ClosePositionParams = Type.Object({
  symbol: SymbolSchema,
  exchange: ExchangeSchema,
  positionId: Type.String({ description: "Position / trade ticket id" }),
});

const SendTelegramParams = Type.Object({
  text: Type.String(),
  chatId: Type.Optional(Type.String()),
});

const LogObsidianParams = Type.Object({
  path: Type.String(),
  content: Type.String(),
  heading: Type.Optional(Type.String()),
});

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

function textResult(text: string, details: unknown): ToolResult {
  return { content: [{ type: "text", text }], details };
}

// ---------------------------------------------------------------------------
// Tool factory
// ---------------------------------------------------------------------------

export function createToolCatalog(
  clients: HarnessClients,
): AnyAgentTool[] {
  const { freqtrade, aiomql, ccxt, telegram, obsidian, riskManager } = clients;

  const tools: AnyAgentTool[] = [];

  // --- Market data -------------------------------------------------------

  tools.push({
    name: "get_market_data",
    label: "Market Data",
    description: "Fetch OHLCV candles + indicators for a symbol/timeframe from Freqtrade (crypto) or aiomql (forex).",
    parameters: MarketDataParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { symbol, timeframe, exchange } = params as Static<typeof MarketDataParams>;
      if (exchange === "crypto" && freqtrade) {
        const candles = await freqtrade.getCandles(symbol, timeframe);
        return textResult(
          `${symbol} ${timeframe}: ${candles.length} candles`,
          { symbol, timeframe, exchange: "crypto", candles, count: candles.length },
        );
      }
      if (exchange === "forex" && aiomql) {
        const rates = await aiomql.getRates(symbol, timeframe);
        return textResult(
          `${symbol} ${timeframe}: ${rates.length} rates`,
          { symbol, timeframe, exchange: "forex", rates, count: rates.length },
        );
      }
      throw new Error(`No ${exchange} client initialized`);
    },
  });

  // --- Positions ---------------------------------------------------------

  tools.push({
    name: "get_positions",
    label: "Positions",
    description: "List all open positions across crypto (Freqtrade) and forex (aiomql).",
    parameters: PositionsParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { exchange } = params as Static<typeof PositionsParams>;
      const results: any[] = [];
      if ((!exchange || exchange === "crypto") && freqtrade) {
        const trades = await freqtrade.getTrades(true);
        for (const t of trades) {
          results.push({
            id: `crypto_${t.trade_id}`,
            symbol: t.pair,
            side: t.is_short ? "short" : "long",
            volume: t.amount,
            entryPrice: t.open_rate,
            pnl: t.profit_abs || 0,
            exchange: "crypto",
          });
        }
      }
      if ((!exchange || exchange === "forex") && aiomql) {
        const positions = await aiomql.getPositions();
        for (const p of positions) {
          results.push({
            id: `forex_${p.ticket}`,
            symbol: p.symbol,
            side: p.type === 0 ? "long" : "short",
            volume: p.volume,
            entryPrice: p.price_open,
            pnl: p.profit,
            exchange: "forex",
          });
        }
      }
      return textResult(`${results.length} open positions`, { positions: results });
    },
  });

  // --- Balance / account -------------------------------------------------

  tools.push({
    name: "get_balance",
    label: "Balance",
    description: "Get account balance for crypto (Freqtrade) or forex (aiomql).",
    parameters: PositionsParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { exchange } = params as Static<typeof PositionsParams>;
      if (exchange === "crypto" && freqtrade) {
        const bal = await freqtrade.getBalance();
        return textResult("Crypto balance", { exchange: "crypto", balance: bal });
      }
      if (exchange === "forex" && aiomql) {
        const acct = await aiomql.getAccount();
        return textResult("Forex account", { exchange: "forex", account: acct });
      }
      throw new Error(`No ${exchange ?? "unknown"} client initialized`);
    },
  });

  // --- Analyze setup -----------------------------------------------------

  tools.push({
    name: "analyze_setup",
    label: "Analyze Setup",
    description: "Run technical analysis + signal for a symbol/timeframe.",
    parameters: AnalyzeSetupParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { symbol, timeframe, exchange } = params as Static<typeof AnalyzeSetupParams>;
      if (exchange === "crypto" && freqtrade) {
        const analysis = await freqtrade.analyzePair(symbol, timeframe);
        return textResult(`${symbol}: ${analysis.signal} (${(analysis.confidence * 100).toFixed(0)}%)`, {
          symbol, timeframe, exchange: "crypto", analysis,
        });
      }
      if (exchange === "forex" && aiomql) {
        const signals = await aiomql.getStrategySignals([symbol], [timeframe]);
        return textResult(`${symbol}: ${signals.length} signals`, { symbol, timeframe, exchange: "forex", signals });
      }
      throw new Error(`No ${exchange} client initialized`);
    },
  });

  // --- Risk check --------------------------------------------------------

  tools.push({
    name: "check_risk",
    label: "Risk Check",
    description: "Run unified risk check for a proposed position before execution.",
    parameters: CheckRiskParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      if (!riskManager) {
        throw new Error("Risk manager not initialized");
      }
      const { symbol, side, volume, entryPrice, exchange } = params as Static<typeof CheckRiskParams>;
      const check = riskManager.checkNewPosition({ symbol, side, volume, entryPrice, exchange });
      return textResult(
        check.allowed ? "Risk check passed" : `Risk check blocked: ${check.reason}`,
        { allowed: check.allowed, reason: check.reason, warnings: check.warnings, metrics: check.metrics },
      );
    },
  });

  // --- Execute trade -----------------------------------------------------

  tools.push({
    name: "execute_trade",
    label: "Execute Trade",
    description: "Execute a trade via Freqtrade forceEntry (crypto) or aiomql sendOrder (forex).",
    parameters: ExecuteTradeParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { symbol, side, volume, price, stopLoss, takeProfit, exchange, strategy, confidence } = params as Static<typeof ExecuteTradeParams>;
      if (exchange === "crypto" && freqtrade) {
        const result = await freqtrade.forceEntry(symbol, side);
        return textResult(`Executed ${side} ${symbol} @ ${price}`, {
          symbol, side, volume, price, stopLoss, takeProfit, exchange: "crypto", strategy, confidence, result,
        });
      }
      if (exchange === "forex" && aiomql) {
        const result = await aiomql.sendOrder({ symbol, side, volume, price, stopLoss, takeProfit });
        return textResult(`Executed ${side} ${symbol} @ ${price}`, {
          symbol, side, volume, price, stopLoss, takeProfit, exchange: "forex", strategy, confidence, result,
        });
      }
      throw new Error(`No ${exchange} client initialized`);
    },
  });

  // --- Close position ----------------------------------------------------

  tools.push({
    name: "close_position",
    label: "Close Position",
    description: "Close an open position by symbol/exchange/positionId.",
    parameters: ClosePositionParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { symbol, exchange, positionId } = params as Static<typeof ClosePositionParams>;
      if (exchange === "crypto" && freqtrade) {
        const tradeId = Number(positionId.replace("crypto_", ""));
        const result = await freqtrade.closeTrade(tradeId);
        return textResult(`Closed crypto ${symbol}`, { symbol, exchange, tradeId, result });
      }
      if (exchange === "forex" && aiomql) {
        const ticket = Number(positionId.replace("forex_", ""));
        const result = await aiomql.closePosition(ticket);
        return textResult(`Closed forex ${symbol}`, { symbol, exchange, ticket, result });
      }
      throw new Error(`No ${exchange} client initialized`);
    },
  });

  // --- Send Telegram -----------------------------------------------------

  tools.push({
    name: "send_telegram",
    label: "Send Telegram",
    description: "Send a message to the configured Telegram chat.",
    parameters: SendTelegramParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { text, chatId } = params as Static<typeof SendTelegramParams>;
      if (!telegram) {
        throw new Error("Telegram client not initialized");
      }
      await telegram.sendMessage(chatId, text);
      return textResult("Telegram message sent", { chatId, text });
    },
  });

  // --- Log to Obsidian ---------------------------------------------------

  tools.push({
    name: "log_obsidian",
    label: "Log Obsidian",
    description: "Append a note to the Obsidian trading vault.",
    parameters: LogObsidianParams as unknown as TSchema,
    execute: async (_toolCallId, params) => {
      const { path, content, heading } = params as Static<typeof LogObsidianParams>;
      if (!obsidian) {
        throw new Error("Obsidian client not initialized");
      }
      await obsidian.appendNote({ path, content, heading });
      return textResult(`Logged to Obsidian: ${path}`, { path, heading });
    },
  });

  return tools;
}

export const TOOL_NAMES = {
  GET_MARKET_DATA: "get_market_data",
  GET_POSITIONS: "get_positions",
  GET_BALANCE: "get_balance",
  ANALYZE_SETUP: "analyze_setup",
  CHECK_RISK: "check_risk",
  EXECUTE_TRADE: "execute_trade",
  CLOSE_POSITION: "close_position",
  SEND_TELEGRAM: "send_telegram",
  LOG_OBSIDIAN: "log_obsidian",
} as const;
