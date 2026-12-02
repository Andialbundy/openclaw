/**
 * Public contract for @openclaw/mein-harness.
 *
 * Keep this module lightweight: no heavy runtime imports (axios, child_process,
 * fs). Safe to import at plugin startup / discovery time. Anything that needs
 * heavy deps belongs in ./runtime-api.ts.
 */

export const MEIN_HARNESS_PLUGIN_ID = "mein-harness";
export const MEIN_HARNESS_HARNESS_ID = "mein-harness";

export const DEFAULT_PROVIDER_IDS = ["mein-provider", "custom-llm", "trading"] as const;

export type ProviderId = (typeof DEFAULT_PROVIDER_IDS)[number];

export interface MeinHarnessRiskConfig {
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
}

export interface MeinHarnessSchedule {
  scanIntervalMin: number;
  riskCheckIntervalMin: number;
  reportIntervalMin: number;
}

export const DEFAULT_RISK_CONFIG: MeinHarnessRiskConfig = {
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
};

export const DEFAULT_SCHEDULE: MeinHarnessSchedule = {
  scanIntervalMin: 15,
  riskCheckIntervalMin: 30,
  reportIntervalMin: 60,
};

export const TOOL_NAMES = {
  GET_MARKET_DATA: "get_market_data",
  GET_TICKER: "get_ticker",
  GET_ORDERBOOK: "get_orderbook",
  GET_FUNDING_RATE: "get_funding_rate",
  GET_POSITIONS: "get_positions",
  GET_BALANCE: "get_balance",
  GET_ACCOUNT_SUMMARY: "get_account_summary",
  ANALYZE_SETUP: "analyze_setup",
  SCAN_MARKETS: "scan_markets",
  CHECK_RISK: "check_risk",
  CALCULATE_POSITION_SIZE: "calculate_position_size",
  GET_RISK_METRICS: "get_risk_metrics",
  EXECUTE_TRADE: "execute_trade",
  CLOSE_POSITION: "close_position",
  SEND_TELEGRAM: "send_telegram",
  SEND_TRADE_ALERT: "send_trade_alert",
  SEND_DAILY_REPORT: "send_daily_report",
  SEND_RISK_ALERT: "send_risk_alert",
  LOG_TRADE: "log_trade",
  LOG_ANALYSIS: "log_analysis",
  LOG_DAILY_REPORT: "log_daily_report",
  LOG_RISK_EVENT: "log_risk_event",
} as const;

export type ToolName = (typeof TOOL_NAMES)[keyof typeof TOOL_NAMES];
