/**
 * Tool Catalog Export for OpenClaw Trading Harness
 * All tools available to the LLM agent
 * 
 * NOTE: This is a minimal stub - full tool definitions need proper AnyAgentTool types
 */

import type { AnyAgentTool } from "openclaw/plugin-sdk/agent-harness-runtime";

export function createToolCatalog(
  _freqtrade: any,
  _aiomql: any,
  _ccxt: any,
  _telegram: any,
  _obsidian: any,
  _riskManager: any
): AnyAgentTool[] {
  return [];
}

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