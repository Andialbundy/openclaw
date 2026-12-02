/**
 * Freqtrade Client for OpenClaw Trading Harness
 * Communicates with Freqtrade REST API and CLI
 */

import axios, { type AxiosInstance } from "axios";
import { spawn, ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface FreqtradeConfig {
  configPath: string;
  strategy: string;
  dataDir: string;
  exchange: string;
  stakeCurrency: string;
  symbols: string[];
  timeframes: string[];
  dryRun: boolean;
  apiServer: {
    enabled: boolean;
    listenIp: string;
    port: number;
  };
}

export interface FreqtradeStatus {
  state: "running" | "stopped" | "starting" | "error";
  profit: number;
  profit_pct: number;
  open_trades: number;
  trades_today: number;
  daily_profit: number;
  daily_profit_pct: number;
  last_update: number;
}

export interface FreqtradeTrade {
  trade_id: number;
  pair: string;
  is_open: boolean;
  exchange: string;
  amount: number;
  amount_requested: number;
  stake_amount: number;
  strategy: string;
  buy_tag: string | null;
  open_date: string;
  open_rate: number;
  open_rate_requested: number;
  close_date: string | null;
  close_rate: number | null;
  close_profit: number | null;
  close_profit_pct: number | null;
  profit_ratio: number | null;
  profit_pct: number | null;
  profit_abs: number | null;
  fee_open: number;
  fee_close: number | null;
  fee_open_currency: string;
  fee_close_currency: string | null;
  sell_reason: string | null;
  stop_loss_abs: number | null;
  stop_loss_ratio: number | null;
  stop_loss_pct: number | null;
  initial_stop_loss_abs: number | null;
  initial_stop_loss_ratio: number | null;
  initial_stop_loss_pct: number | null;
  max_rate: number;
  min_rate: number;
  has_open_orders: boolean;
  exchange_order_id: string | null;
  enter_tag: string | null;
  leverage: number;
  liquidation_price: number | null;
}

export interface FreqtradePairCandle {
  pair: string;
  timeframe: string;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface FreqtradeAnalysis {
  pair: string;
  signal: "buy" | "sell" | "hold";
  indicators: Record<string, number | boolean>;
  freqai_prediction: number | null;
  freqai_signal: number | null;
}

export class FreqtradeClient extends EventEmitter {
  private httpClient: AxiosInstance;
  private config: FreqtradeConfig;
  private baseUrl: string;
  private process: ChildProcess | null = null;
  private isRunning = false;

  constructor(config: FreqtradeConfig) {
    super();
    this.config = config;
    this.baseUrl = `http://${config.apiServer.listenIp}:${config.apiServer.port}`;
    
    this.httpClient = axios.create({
      baseURL: this.baseUrl,
      timeout: 30000,
      headers: {
        "Content-Type": "application/json",
      },
      auth: {
        username: "freqtrade",
        password: process.env.FREQTRADE_API_PASSWORD || "",
      },
    });

    // Request/Response interceptors
    this.httpClient.interceptors.request.use((cfg) => {
      this.emit("request", { method: cfg.method, url: cfg.url });
      return cfg;
    });

    this.httpClient.interceptors.response.use(
      (resp) => {
        this.emit("response", { status: resp.status, url: resp.config.url });
        return resp;
      },
      (err) => {
        this.emit("error", { error: err.message, url: err.config?.url });
        return Promise.reject(err);
      }
    );
  }

  // =========================================================================
  // LIFECYCLE
  // =========================================================================

  async start(): Promise<void> {
    if (this.isRunning) {
      this.emit("warn", "Freqtrade already running");
      return;
    }

    // Ensure config exists
    await this.ensureConfig();

    return new Promise((resolve, reject) => {
      const args = [
        "trade",
        "--config", this.config.configPath,
        "--strategy", this.config.strategy,
      ];

      if (this.config.dryRun) {
        args.push("--dry-run");
      }

      this.process = spawn("freqtrade", args, {
        cwd: this.config.dataDir,
        env: { ...process.env, PYTHONPATH: this.config.dataDir },
        stdio: ["ignore", "pipe", "pipe"],
      });

      this.process.stdout?.on("data", (data) => {
        const lines = data.toString().split("\n").filter(Boolean);
        for (const line of lines) {
          this.emit("log", line);
          if (line.includes("Starting freqtrade in dry-run mode") || 
              line.includes("Starting freqtrade in live mode")) {
            this.isRunning = true;
            this.emit("started");
            resolve();
          }
        }
      });

      this.process.stderr?.on("data", (data) => {
        this.emit("error", data.toString());
      });

      this.process.on("error", (err) => {
        this.emit("error", err.message);
        if (!this.isRunning) {
          reject(err);
        }
      });

      this.process.on("exit", (code) => {
        this.isRunning = false;
        this.process = null;
        this.emit("exit", code);
      });

      // Timeout after 30s
      setTimeout(() => {
        if (!this.isRunning) {
          reject(new Error("Freqtrade start timeout"));
        }
      }, 30000);
    });
  }

  async stop(): Promise<void> {
    if (this.process) {
      this.process.kill("SIGTERM");
      await new Promise((resolve) => setTimeout(resolve, 5000));
      if (this.process && !this.process.killed) {
        this.process.kill("SIGKILL");
      }
      this.process = null;
    }
    this.isRunning = false;
  }

  async restart(): Promise<void> {
    await this.stop();
    await new Promise((resolve) => setTimeout(resolve, 2000));
    await this.start();
  }

  // =========================================================================
  // CONFIG MANAGEMENT
  // =========================================================================

  private async ensureConfig(): Promise<void> {
    // Config file should exist from template
    // Could validate/update dynamic values here
  }

  async updateConfig(updates: Partial<FreqtradeConfig>): Promise<void> {
    this.config = { ...this.config, ...updates };
    // Would need to rewrite config file and restart
    await this.restart();
  }

  // =========================================================================
  // REST API METHODS
  // =========================================================================

  async getStatus(): Promise<FreqtradeStatus> {
    const resp = await this.httpClient.get("/api/v1/status");
    return resp.data;
  }

  async getTrades(openOnly = true): Promise<FreqtradeTrade[]> {
    const resp = await this.httpClient.get("/api/v1/trades", {
      params: { open: openOnly },
    });
    return resp.data;
  }

  async getTrade(tradeId: number): Promise<FreqtradeTrade> {
    const resp = await this.httpClient.get(`/api/v1/trades/${tradeId}`);
    return resp.data;
  }

  async closeTrade(tradeId: number): Promise<{ success: boolean }> {
    const resp = await this.httpClient.post(`/api/v1/trades/${tradeId}/close`);
    return resp.data;
  }

  async deleteTrade(tradeId: number): Promise<{ success: boolean }> {
    const resp = await this.httpClient.delete(`/api/v1/trades/${tradeId}`);
    return resp.data;
  }

  async getProfit(): Promise<{
    profit_closed: number;
    profit_open: number;
    profit_total: number;
    first_trade_timestamp: number;
    latest_trade_timestamp: number;
  }> {
    const resp = await this.httpClient.get("/api/v1/profit");
    return resp.data;
  }

  async getBalance(): Promise<{
    currencies: Record<string, { free: number; used: number; total: number }>;
  }> {
    const resp = await this.httpClient.get("/api/v1/balance");
    return resp.data;
  }

  async getPairlist(): Promise<string[]> {
    const resp = await this.httpClient.get("/api/v1/pairlist");
    return resp.data;
  }

  async getWhitelist(): Promise<string[]> {
    const resp = await this.httpClient.get("/api/v1/whitelist");
    return resp.data;
  }

  async getBlacklist(): Promise<string[]> {
    const resp = await this.httpClient.get("/api/v1/blacklist");
    return resp.data;
  }

  async forceEntry(pair: string, side: "long" | "short"): Promise<{ success: boolean }> {
    const resp = await this.httpClient.post("/api/v1/forceenter", { pair, side });
    return resp.data;
  }

  async getStrategy(): Promise<{
    strategy: string;
    timeframe: string;
    stake_amount: number;
    max_open_trades: number;
    minimal_roi: Record<string, number>;
    stoploss: number;
    trailing_stop: boolean;
  }> {
    const resp = await this.httpClient.get("/api/v1/strategy");
    return resp.data;
  }

  async getLogs(limit = 100): Promise<string[]> {
    const resp = await this.httpClient.get("/api/v1/logs", { params: { limit } });
    return resp.data;
  }

  async getVersion(): Promise<{ version: string; commit: string }> {
    const resp = await this.httpClient.get("/api/v1/version");
    return resp.data;
  }

  async getPerformance(): Promise<{
    daily: Array<{ date: string; profit: number; profit_pct: number }>;
    weekly: Array<{ week: string; profit: number; profit_pct: number }>;
    monthly: Array<{ month: string; profit: number; profit_pct: number }>;
  }> {
    const resp = await this.httpClient.get("/api/v1/performance");
    return resp.data;
  }

  async getCount(): Promise<{
    current: number;
    max: number;
    open: number;
  }> {
    const resp = await this.httpClient.get("/api/v1/count");
    return resp.data;
  }

  async getHistory(limit = 100, offset = 0): Promise<FreqtradeTrade[]> {
    const resp = await this.httpClient.get("/api/v1/history", {
      params: { limit, offset },
    });
    return resp.data;
  }

  async getLocks(): Promise<Array<{
    lock: string;
    until: number;
    reason: string;
    side: string;
  }>> {
    const resp = await this.httpClient.get("/api/v1/locks");
    return resp.data;
  }

  async lockPair(pair: string, until: number, reason: string, side: "long" | "short" | "*"): Promise<{ success: boolean }> {
    const resp = await this.httpClient.post("/api/v1/locks", { pair, until, reason, side });
    return resp.data;
  }

  async unlockPair(pair: string): Promise<{ success: boolean }> {
    const resp = await this.httpClient.delete(`/api/v1/locks/${pair}`);
    return resp.data;
  }

  async unlockReason(reason: string): Promise<{ success: boolean }> {
    const resp = await this.httpClient.delete(`/api/v1/locks/reason/${reason}`);
    return resp.data;
  }

  // =========================================================================
  // CANDLE DATA (for analysis)
  // =========================================================================

  async getCandles(
    pair: string,
    timeframe: string,
    limit = 500
  ): Promise<FreqtradePairCandle[]> {
    const resp = await this.httpClient.get("/api/v1/candles", {
      params: { pair, timeframe, limit },
    });
    return resp.data;
  }

  // =========================================================================
  // STRATEGY ANALYSIS (custom endpoint - needs freqtrade plugin)
  // =========================================================================

  async analyzePair(pair: string, timeframe: string): Promise<FreqtradeAnalysis> {
    try {
      const resp = await this.httpClient.get("/api/v1/analyze", {
        params: { pair, timeframe },
      });
      return resp.data;
    } catch {
      // Fallback: compute from candles
      return this.computeAnalysis(pair, timeframe);
    }
  }

  private async computeAnalysis(pair: string, timeframe: string): Promise<FreqtradeAnalysis> {
    const candles = await this.getCandles(pair, timeframe, 200);
    if (candles.length < 50) {
      return { pair, signal: "hold", indicators: {}, freqai_prediction: null, freqai_signal: null };
    }

    // Simple analysis from candles
    const closes = candles.map(c => c.close);
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const volumes = candles.map(c => c.volume);

    const currentClose = closes[closes.length - 1];
    
    // EMA
    const ema9 = this.ema(closes, 9);
    const ema21 = this.ema(closes, 21);
    const ema50 = this.ema(closes, 50);
    
    // RSI
    const rsi = this.rsi(closes, 14);
    
    // MACD
    const macd = this.macd(closes);
    
    // ATR
    const atr = this.atr(highs, lows, closes, 14);

    const signal = this.determineSignal({
      close: currentClose,
      ema9: ema9[ema9.length - 1],
      ema21: ema21[ema21.length - 1],
      ema50: ema50[ema50.length - 1],
      rsi: rsi[rsi.length - 1],
      macd: macd,
      atr: atr[atr.length - 1],
    });

    return {
      pair,
      signal,
      indicators: {
        ema9: ema9[ema9.length - 1],
        ema21: ema21[ema21.length - 1],
        ema50: ema50[ema50.length - 1],
        rsi: rsi[rsi.length - 1],
        macd: macd.macd,
        macd_signal: macd.signal,
        macd_hist: macd.hist,
        atr: atr[atr.length - 1],
      },
      freqai_prediction: null,
      freqai_signal: null,
    };
  }

  private determineSignal(data: {
    close: number;
    ema9: number;
    ema21: number;
    ema50: number;
    rsi: number;
    macd: { macd: number; signal: number; hist: number };
    atr: number;
  }): "buy" | "sell" | "hold" {
    const trendUp = data.ema9 > data.ema21 && data.ema21 > data.ema50;
    const trendDown = data.ema9 < data.ema21 && data.ema21 < data.ema50;
    const macdBullish = data.macd.macd > data.macd.signal;
    const macdBearish = data.macd.macd < data.macd.signal;

    if (trendUp && data.rsi < 70 && macdBullish) return "buy";
    if (trendDown && data.rsi > 30 && macdBearish) return "sell";
    return "hold";
  }

  // Technical Indicators
  private ema(values: number[], period: number): number[] {
    const k = 2 / (period + 1);
    const result: number[] = [];
    let ema = values[0];
    for (const v of values) {
      ema = v * k + ema * (1 - k);
      result.push(ema);
    }
    return result;
  }

  private rsi(values: number[], period: number): number[] {
    const result: number[] = [];
    let gains = 0, losses = 0;
    for (let i = 1; i < values.length; i++) {
      const diff = values[i] - values[i - 1];
      if (diff >= 0) gains += diff; else losses -= diff;
      if (i >= period) {
        const avgGain = gains / period;
        const avgLoss = losses / period;
        const rs = avgGain / (avgLoss || 0.001);
        result.push(100 - 100 / (1 + rs));
        // Update rolling
        const oldDiff = values[i - period + 1] - values[i - period];
        if (oldDiff >= 0) gains -= oldDiff; else losses += oldDiff;
      } else {
        result.push(50);
      }
    }
    return result;
  }

  private macd(values: number[]): { macd: number; signal: number; hist: number } {
    const ema12 = this.ema(values, 12);
    const ema26 = this.ema(values, 26);
    const macdLine = ema12.map((v, i) => v - ema26[i]);
    const signalLine = this.ema(macdLine, 9);
    const hist = macdLine.map((v, i) => v - signalLine[i]);
    return {
      macd: macdLine[macdLine.length - 1],
      signal: signalLine[signalLine.length - 1],
      hist: hist[hist.length - 1],
    };
  }

  private atr(highs: number[], lows: number[], closes: number[], period: number): number[] {
    const result: number[] = [];
    let sum = 0;
    for (let i = 1; i < closes.length; i++) {
      const tr = Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1])
      );
      sum += tr;
      if (i >= period) {
        result.push(sum / period);
        const oldTr = Math.max(
          highs[i - period + 1] - lows[i - period + 1],
          Math.abs(highs[i - period + 1] - closes[i - period]),
          Math.abs(lows[i - period + 1] - closes[i - period])
        );
        sum -= oldTr;
      } else {
        result.push(0);
      }
    }
    return result;
  }

  // =========================================================================
  // UTILITY
  // =========================================================================

  isHealthy(): boolean {
    return this.isRunning;
  }

  getConfig(): FreqtradeConfig {
    return { ...this.config };
  }

  async ping(): Promise<boolean> {
    try {
      await this.httpClient.get("/api/v1/ping", { timeout: 5000 });
      return true;
    } catch {
      return false;
    }
  }
}

// Factory function
export function createFreqtradeClient(config: FreqtradeConfig): FreqtradeClient {
  return new FreqtradeClient(config);
}