/**
 * Session Compaction for OpenClaw Trading Harness
 * Compresses session transcript while preserving trading decisions
 */

import type {
  CompactEmbeddedAgentSessionParams,
  EmbeddedAgentCompactResult,
} from "openclaw/plugin-sdk/agent-harness-runtime";

export async function maybeCompactMeinSession(
  params: CompactEmbeddedAgentSessionParams
): Promise<EmbeddedAgentCompactResult | undefined> {
  // Transcript would need to come from the session store in real implementation
  // For now, return not compacted since we don't have direct access to transcript
  return {
    ok: true,
    compacted: false,
    reason: "Transcript not accessible in harness compaction",
  };
}

// =========================================================================
// CONTEXT ENGINE COMPACTION (for Context Engine integration)
// =========================================================================

interface TradingEvent {
  type: "trade_open" | "trade_close" | "analysis" | "risk_alert" | "report" | "error";
  timestamp: string;
  symbol?: string;
  side?: "buy" | "sell";
  volume?: number;
  price?: number;
  pnl?: number;
  strategy?: string;
  exchange?: "crypto" | "forex";
  signal?: string;
  confidence?: number;
  message?: string;
  severity?: string;
}

function extractTradingEvents(transcript: string): TradingEvent[] {
  const events: TradingEvent[] = [];
  const lines = transcript.split("\n");
  
  let currentEvent: Partial<TradingEvent> | null = null;
  
  for (const line of lines) {
    // Trade execution
    if (line.includes("TRADE EXECUTED") || line.includes("Executed ")) {
      if (currentEvent) events.push(currentEvent as TradingEvent);
      currentEvent = { type: "trade_open", timestamp: new Date().toISOString() };
      
      const symbolMatch = line.match(/(BTC|ETH|SOL|BNB|EURUSD|GBPUSD|XAUUSD|US30|GER40)\/?(USDT|USD)?/i);
      const sideMatch = line.match(/(LONG|SHORT|buy|sell)/i);
      const priceMatch = line.match(/@\s*([\d.]+)/);
      
      if (symbolMatch) currentEvent.symbol = symbolMatch[0].toUpperCase();
      if (sideMatch) currentEvent.side = sideMatch[0].toLowerCase() === "long" || sideMatch[0].toLowerCase() === "buy" ? "buy" : "sell";
      if (priceMatch) currentEvent.price = parseFloat(priceMatch[1]);
      
      events.push(currentEvent as TradingEvent);
      currentEvent = null;
    }
    
    // Trade close
    else if (line.includes("CLOSED") || line.includes("Close:") || line.includes("close_reason")) {
      if (currentEvent) events.push(currentEvent as TradingEvent);
      currentEvent = { type: "trade_close", timestamp: new Date().toISOString() };
      
      const pnlMatch = line.match(/PnL:?\s*([+-]?[\d.]+)/i);
      if (pnlMatch) currentEvent.pnl = parseFloat(pnlMatch[1]);
      
      events.push(currentEvent as TradingEvent);
      currentEvent = null;
    }
    
    // Analysis
    else if (line.includes("ANALYSIS") || line.includes("Signal:") || line.includes("analyze")) {
      if (currentEvent) events.push(currentEvent as TradingEvent);
      currentEvent = { type: "analysis", timestamp: new Date().toISOString() };
      
      const symbolMatch = line.match(/(BTC|ETH|SOL|BNB|EURUSD|GBPUSD|XAUUSD|US30|GER40)\/?(USDT|USD)?/i);
      const signalMatch = line.match(/Signal:\s*(\w+)/i);
      const confidenceMatch = line.match(/Confidence:\s*([\d.]+)%/i);
      
      if (symbolMatch) currentEvent.symbol = symbolMatch[0].toUpperCase();
      if (signalMatch) currentEvent.signal = signalMatch[1].toLowerCase();
      if (confidenceMatch) currentEvent.confidence = parseFloat(confidenceMatch[1]) / 100;
      
      events.push(currentEvent as TradingEvent);
      currentEvent = null;
    }
    
    // Risk alert
    else if (line.includes("RISK ALERT") || line.includes("Risk check failed") || line.includes("drawdown")) {
      if (currentEvent) events.push(currentEvent as TradingEvent);
      currentEvent = { type: "risk_alert", timestamp: new Date().toISOString(), severity: "warning" };
      
      if (line.includes("critical") || line.includes("CRITICAL")) {
        currentEvent.severity = "critical";
      }
      
      events.push(currentEvent as TradingEvent);
      currentEvent = null;
    }
    
    // Daily report
    else if (line.includes("DAILY REPORT") || line.includes("Daily report")) {
      if (currentEvent) events.push(currentEvent as TradingEvent);
      currentEvent = { type: "report", timestamp: new Date().toISOString() };
      events.push(currentEvent as TradingEvent);
      currentEvent = null;
    }
  }
  
  return events;
}

function createCompactTranscript(events: TradingEvent[], originalTranscript: string): string {
  const lines: string[] = [];
  
  // Header
  lines.push("# Compacted Trading Session");
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push(`Events preserved: ${events.length}`);
  lines.push("");
  
  // Summary stats
  const trades = events.filter(e => e.type === "trade_open");
  const closedTrades = events.filter(e => e.type === "trade_close");
  const analyses = events.filter(e => e.type === "analysis");
  const riskAlerts = events.filter(e => e.type === "risk_alert");
  
  lines.push("## Summary");
  lines.push(`- Trades opened: ${trades.length}`);
  lines.push(`- Trades closed: ${closedTrades.length}`);
  lines.push(`- Analyses: ${analyses.length}`);
  lines.push(`- Risk alerts: ${riskAlerts.length}`);
  lines.push("");
  
  // Trade log
  if (trades.length > 0) {
    lines.push("## Trades");
    lines.push("| Time | Symbol | Side | Price | Strategy | Exchange |");
    lines.push("|------|--------|------|-------|----------|----------|");
    
    for (const trade of trades) {
      const time = trade.timestamp.substring(11, 19);
      const symbol = trade.symbol || "-";
      const side = (trade.side || "-").toUpperCase();
      const price = trade.price ? trade.price.toFixed(2) : "-";
      const strategy = trade.strategy || "-";
      const exchange = trade.exchange || "-";
      
      lines.push(`| ${time} | ${symbol} | ${side} | ${price} | ${strategy} | ${exchange} |`);
    }
    lines.push("");
  }
  
  // Closed trades with PnL
  if (closedTrades.length > 0) {
    lines.push("## Closed Trades");
    lines.push("| Time | Symbol | PnL |");
    lines.push("|------|--------|-----|");
    
    for (const trade of closedTrades) {
      const time = trade.timestamp.substring(11, 19);
      const symbol = trade.symbol || "-";
      const pnl = trade.pnl !== undefined ? (trade.pnl >= 0 ? "+" : "") + trade.pnl.toFixed(2) : "-";
      
      lines.push(`| ${time} | ${symbol} | ${pnl} |`);
    }
    lines.push("");
  }
  
  // Key analyses
  if (analyses.length > 0) {
    lines.push("## Key Analyses");
    lines.push("| Time | Symbol | Signal | Confidence | Exchange |");
    lines.push("|------|--------|--------|------------|----------|");
    
    // Only keep highest confidence per symbol
    const bestAnalyses = new Map<string, TradingEvent>();
    for (const a of analyses) {
      const key = a.symbol || "unknown";
      const existing = bestAnalyses.get(key);
      if (!existing || (a.confidence || 0) > (existing.confidence || 0)) {
        bestAnalyses.set(key, a);
      }
    }
    
    for (const [, analysis] of bestAnalyses) {
      const time = analysis.timestamp.substring(11, 19);
      const symbol = analysis.symbol || "-";
      const signal = (analysis.signal || "-").toUpperCase();
      const confidence = analysis.confidence ? (analysis.confidence * 100).toFixed(1) + "%" : "-";
      const exchange = analysis.exchange || "-";
      
      lines.push(`| ${time} | ${symbol} | ${signal} | ${confidence} | ${exchange} |`);
    }
    lines.push("");
  }
  
  // Risk alerts
  if (riskAlerts.length > 0) {
    lines.push("## Risk Alerts");
    for (const alert of riskAlerts) {
      const time = alert.timestamp.substring(11, 19);
      const severity = alert.severity?.toUpperCase() || "WARNING";
      lines.push(`- **${time}** [${severity}]: ${alert.message || "Risk threshold exceeded"}`);
    }
    lines.push("");
  }
  
  // Footer
  lines.push("---");
  lines.push("*Full transcript available in session store*");
  
  return lines.join("\n");
}

// =========================================================================
// CONTEXT ENGINE COMPACTION (for Context Engine integration)
// =========================================================================

export async function compactForContextEngine(
  transcript: string,
  maxTokens: number
): Promise<string> {
  // Rough token estimation: 1 token ≈ 4 chars
  const maxChars = maxTokens * 4;
  
  if (transcript.length <= maxChars) {
    return transcript;
  }

  const events = extractTradingEvents(transcript);
  let compacted = createCompactTranscript(events, transcript);
  
  // If still too long, keep only most recent events
  while (compacted.length > maxChars && events.length > 10) {
    events.splice(0, Math.floor(events.length * 0.2)); // Remove oldest 20%
    compacted = createCompactTranscript(events, transcript);
  }
  
  return compacted;
}