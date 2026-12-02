/**
 * Obsidian Client for OpenClaw Trading Harness
 * Writes trade logs, analysis, and reports to Obsidian Vault via MCP/REST API
 */

import axios, { type AxiosInstance } from "axios";

export interface ObsidianConfig {
  host: string;        // e.g., "100.110.194.122:27123"
  apiKey: string;
  vaultPath: string;   // e.g., "Homelab/Rechner/trading-system.md"
  useMCP?: boolean;    // Use MCP tools instead of direct REST
}

export interface ObsidianNote {
  path: string;
  content: string;
  frontmatter?: Record<string, any>;
}

export interface AppendOptions {
  path: string;
  content: string;
  heading?: string;     // Append under specific heading
  frontmatter?: Record<string, any>;
}

export interface SearchResult {
  path: string;
  matches: Array<{
    context: string;
    match: { start: number; end: number };
  }>;
}

export class ObsidianClient {
  private httpClient: AxiosInstance;
  private config: ObsidianConfig;
  private baseUrl: string;

  constructor(config: ObsidianConfig) {
    this.config = config;
    this.baseUrl = `http://${config.host}`;
    
    this.httpClient = axios.create({
      baseURL: this.baseUrl,
      timeout: 30000,
      headers: {
        "Authorization": `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
    });
  }

  // =========================================================================
  // NOTE OPERATIONS
  // =========================================================================

  async readNote(path: string): Promise<string> {
    const resp = await this.httpClient.get(`/vault/${encodeURIComponent(path)}`);
    return resp.data;
  }

  async writeNote(note: ObsidianNote): Promise<void> {
    await this.httpClient.put(`/vault/${encodeURIComponent(note.path)}`, note.content, {
      headers: { "Content-Type": "text/markdown" },
    });
  }

  async appendNote(options: AppendOptions): Promise<void> {
    let content = options.content;
    
    if (options.heading) {
      content = `\n## ${options.heading}\n\n${content}`;
    }
    
    // Read existing content
    let existing = "";
    try {
      existing = await this.readNote(options.path);
    } catch {
      // Note doesn't exist, will be created
    }
    
    // Append with timestamp
    const timestamp = new Date().toISOString().replace("T", " ").substring(0, 19);
    const newContent = existing + (existing && !existing.endsWith("\n") ? "\n" : "") + 
      `\n---\n*${timestamp}*\n\n${content}\n`;
    
    await this.writeNote({ path: options.path, content: newContent });
  }

  async deleteNote(path: string): Promise<void> {
    await this.httpClient.delete(`/vault/${encodeURIComponent(path)}`);
  }

  async listNotes(folder?: string): Promise<string[]> {
    const resp = await this.httpClient.get("/vault/", {
      params: { path: folder },
    });
    return resp.data.files || [];
  }

  async searchNotes(query: string, limit = 10): Promise<SearchResult[]> {
    const resp = await this.httpClient.post("/search", { query, limit });
    return resp.data.results || [];
  }

  // =========================================================================
  // TRADING-SPECIFIC LOGGING
  // =========================================================================

  async logTrade(trade: {
    timestamp: string;
    symbol: string;
    side: "buy" | "sell";
    volume: number;
    price: number;
    sl?: number;
    tp?: number;
    strategy: string;
    exchange: "crypto" | "forex";
    confidence: number;
    pnl?: number;
    pnlPct?: number;
    closeReason?: string;
  }): Promise<void> {
    const emoji = trade.side === "buy" ? "🟢" : "🔴";
    const pnlStr = trade.pnl !== undefined 
      ? ` | PnL: ${trade.pnl >= 0 ? "+" : ""}${trade.pnl.toFixed(2)} (${trade.pnlPct?.toFixed(2)}%)`
      : "";
    const closeStr = trade.closeReason ? ` | Close: ${trade.closeReason}` : "";
    
    const line = [
      `${emoji} **${trade.symbol}** ${trade.side.toUpperCase()} ${trade.volume} @ ${trade.price}`,
      `   Strategy: ${trade.strategy} | Confidence: ${(trade.confidence * 100).toFixed(1)}%`,
      `   Exchange: ${trade.exchange}`,
      trade.sl ? `   SL: ${trade.sl}` : "",
      trade.tp ? `   TP: ${trade.tp}` : "",
      `${pnlStr}${closeStr}`,
      `   Time: ${trade.timestamp}`,
    ].filter(Boolean).join("\n");

    await this.appendNote({
      path: this.config.vaultPath,
      content: line,
      heading: "📋 Trade Log",
    });
  }

  async logAnalysis(analysis: {
    timestamp: string;
    symbol: string;
    timeframe: string;
    signal: "buy" | "sell" | "hold";
    confidence: number;
    indicators: Record<string, any>;
    freqaiPrediction?: number;
    freqaiSignal?: number;
    reasoning: string;
    exchange: "crypto" | "forex";
  }): Promise<void> {
    const signalEmoji = analysis.signal === "buy" ? "🟢" : analysis.signal === "sell" ? "🔴" : "⚪";
    
    const indicatorsStr = Object.entries(analysis.indicators)
      .map(([k, v]) => `${k}: ${typeof v === "number" ? v.toFixed(4) : v}`)
      .join(", ");

    const line = [
      `${signalEmoji} **${analysis.symbol} (${analysis.timeframe})** → ${analysis.signal.toUpperCase()} (${(analysis.confidence * 100).toFixed(1)}%)`,
      `   Exchange: ${analysis.exchange}`,
      `   Indicators: ${indicatorsStr}`,
      analysis.freqaiPrediction !== undefined ? `   FreqAI Prediction: ${analysis.freqaiPrediction.toFixed(6)}` : "",
      analysis.freqaiSignal !== undefined ? `   FreqAI Signal: ${analysis.freqaiSignal.toFixed(4)}` : "",
      `   Reasoning: ${analysis.reasoning}`,
      `   Time: ${analysis.timestamp}`,
    ].filter(Boolean).join("\n");

    await this.appendNote({
      path: this.config.vaultPath,
      content: line,
      heading: "🔍 Analysis Log",
    });
  }

  async logDailyReport(report: {
    date: string;
    crypto: { trades: number; pnl: number; winRate: number; volume: number };
    forex: { trades: number; pnl: number; winRate: number; volume: number };
    totalPnl: number;
    openPositions: number;
    maxDrawdown: number;
    bestTrade: { symbol: string; pnl: number } | null;
    worstTrade: { symbol: string; pnl: number } | null;
  }): Promise<void> {
    const pnlEmoji = report.totalPnl >= 0 ? "🟢" : "🔴";
    
    const content = [
      `## 📊 Daily Report — ${report.date}`,
      "",
      `${pnlEmoji} **Total PnL: ${report.totalPnl.toFixed(2)}**`,
      `📈 Open Positions: ${report.openPositions} | Max Drawdown: ${report.maxDrawdown.toFixed(2)}%`,
      "",
      "### ₿ Crypto (Freqtrade)",
      `| Metric | Value |`,
      `|--------|-------|`,
      `| Trades | ${report.crypto.trades} |`,
      `| PnL | ${report.crypto.pnl.toFixed(2)} USDT |`,
      `| Win Rate | ${report.crypto.winRate.toFixed(1)}% |`,
      `| Volume | ${report.crypto.volume.toFixed(2)} |`,
      "",
      "### 💱 Forex (aiomql)",
      `| Metric | Value |`,
      `|--------|-------|`,
      `| Trades | ${report.forex.trades} |`,
      `| PnL | ${report.forex.pnl.toFixed(2)} USD |`,
      `| Win Rate | ${report.forex.winRate.toFixed(1)}% |`,
      `| Volume | ${report.forex.volume.toFixed(2)} |`,
      "",
      report.bestTrade ? `🏆 **Best Trade:** ${report.bestTrade.symbol} (+${report.bestTrade.pnl.toFixed(2)})` : "",
      report.worstTrade ? `💀 **Worst Trade:** ${report.worstTrade.symbol} (${report.worstTrade.pnl.toFixed(2)})` : "",
      "",
      `*Generated: ${new Date().toISOString()}*`,
    ].filter(Boolean).join("\n");

    await this.appendNote({
      path: this.config.vaultPath,
      content,
      heading: "📈 Daily Reports",
    });
  }

  async logRiskEvent(event: {
    timestamp: string;
    type: "drawdown" | "exposure" | "correlation" | "margin" | "position_limit";
    severity: "warning" | "critical";
    message: string;
    value: number;
    threshold: number;
    actionTaken?: string;
  }): Promise<void> {
    const emoji = event.severity === "critical" ? "🚨" : "⚠️";
    
    const content = [
      `## ${emoji} Risk Event — ${event.type.toUpperCase()}`,
      "",
      `**Severity:** ${event.severity.toUpperCase()}`,
      `**Message:** ${event.message}`,
      `**Value:** ${event.value.toFixed(4)}`,
      `**Threshold:** ${event.threshold.toFixed(4)}`,
      event.actionTaken ? `**Action:** ${event.actionTaken}` : "",
      `**Time:** ${event.timestamp}`,
    ].filter(Boolean).join("\n");

    await this.appendNote({
      path: this.config.vaultPath,
      content,
      heading: "🛡️ Risk Events",
    });
  }

  async logSystemEvent(event: {
    timestamp: string;
    type: "startup" | "shutdown" | "error" | "reconnect" | "config_change";
    message: string;
    details?: Record<string, any>;
  }): Promise<void> {
    const emojis = {
      startup: "🚀",
      shutdown: "🛑",
      error: "❌",
      reconnect: "🔄",
      config_change: "⚙️",
    };

    const content = [
      `## ${emojis[event.type]} System Event — ${event.type.toUpperCase()}`,
      "",
      `**Message:** ${event.message}`,
      event.details ? `**Details:** \`\`\`json\n${JSON.stringify(event.details, null, 2)}\n\`\`\`` : "",
      `**Time:** ${event.timestamp}`,
    ].filter(Boolean).join("\n");

    await this.appendNote({
      path: this.config.vaultPath,
      content,
      heading: "⚙️ System Events",
    });
  }

  // =========================================================================
  // UTILITY
  // =========================================================================

  async healthCheck(): Promise<boolean> {
    try {
      await this.httpClient.get("/health");
      return true;
    } catch {
      return false;
    }
  }

  getVaultPath(): string {
    return this.config.vaultPath;
  }
}

// Factory
export function createObsidianClient(config: ObsidianConfig): ObsidianClient {
  return new ObsidianClient(config);
}