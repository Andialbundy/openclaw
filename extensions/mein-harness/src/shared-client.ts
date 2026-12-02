import type { ContextEngineHostCapability } from "openclaw/plugin-sdk/agent-harness-runtime";
import { z } from "zod";
import axios from "axios";

const FREQTRADE_API_URL = process.env.FREQTRADE_API_URL || "http://127.0.0.1:8081";
const FREQTRADE_API_USER = process.env.FREQTRADE_API_USER || "freqtrade";
const FREQTRADE_API_PASS = process.env.FREQTRADE_API_PASS || "freqtrade-openclaw-api-pass-2026";
const OBSIDIAN_API_URL = process.env.OBSIDIAN_API_URL || "http://100.110.194.122:27123";
const OBSIDIAN_API_KEY = process.env.OBSIDIAN_API_KEY || "";
const OBSIDIAN_VAULT_PATH = process.env.OBSIDIAN_VAULT_PATH || "Homelab/Rechner/trading-system.md";

const freqtradeApi = axios.create({
  baseURL: FREQTRADE_API_URL,
  auth: {
    username: FREQTRADE_API_USER,
    password: FREQTRADE_API_PASS,
  },
  timeout: 10000,
});

const obsidianApi = axios.create({
  baseURL: OBSIDIAN_API_URL,
  headers: {
    Authorization: `Bearer ${OBSIDIAN_API_KEY}`,
    "Content-Type": "application/json",
  },
  timeout: 10000,
});

export interface Trade {
  trade_id: number;
  pair: string;
  is_short: boolean;
  stake_amount: number;
  open_rate: number;
  close_rate?: number;
  profit_abs?: number;
  profit_ratio?: number;
  open_date: string;
  close_date?: string;
  leverage: number;
  exchange: string;
  enter_tag?: string;
  exit_reason?: string;
}

export interface Balance {
  currency: string;
  free: number;
  used: number;
  total: number;
}

export interface MarketData {
  pair: string;
  timeframe: string;
  ohlcv: Array<[number, number, number, number, number]>; // [timestamp, open, high, low, close, volume]
}

let sharedClient: SharedMeinClient | null = null;

export class SharedMeinClient {
  private freqtradeConnected = false;

  async testFreqtradeConnection(): Promise<boolean> {
    try {
      const resp = await freqtradeApi.get("/api/v1/ping");
      this.freqtradeConnected = resp.data.status === "pong";
      return this.freqtradeConnected;
    } catch {
      this.freqtradeConnected = false;
      return false;
    }
  }

  async getStatus(): Promise<any> {
    const resp = await freqtradeApi.get("/api/v1/status");
    return resp.data;
  }

  async getBalance(): Promise<Balance[]> {
    const resp = await freqtradeApi.get("/api/v1/balance");
    return resp.data;
  }

  async getTrades(openOnly = false): Promise<Trade[]> {
    const resp = await freqtradeApi.get("/api/v1/trades", {
      params: { open: openOnly },
    });
    return resp.data;
  }

  async getProfit(): Promise<any> {
    const resp = await freqtradeApi.get("/api/v1/profit");
    return resp.data;
  }

  async getPerformance(): Promise<any> {
    const resp = await freqtradeApi.get("/api/v1/performance");
    return resp.data;
  }

  async getMarketData(pair: string, timeframe: string, limit = 100): Promise<MarketData> {
    const resp = await freqtradeApi.get("/api/v1/data", {
      params: { pair, timeframe, limit },
    });
    return resp.data;
  }

  async startBot(): Promise<any> {
    const resp = await freqtradeApi.post("/api/v1/start");
    return resp.data;
  }

  async stopBot(): Promise<any> {
    const resp = await freqtradeApi.post("/api/v1/stop");
    return resp.data;
  }

  async forceBuy(pair: string, price?: number): Promise<any> {
    const resp = await freqtradeApi.post("/api/v1/forcebuy", { pair, price });
    return resp.data;
  }

  async forceSell(tradeId: number): Promise<any> {
    const resp = await freqtradeApi.post("/api/v1/forcesell", { tradeid: tradeId });
    return resp.data;
  }

  async logToObsidian(content: string): Promise<boolean> {
    try {
      await obsidianApi.post(`/vault/${OBSIDIAN_VAULT_PATH}/append`, {
        content,
      });
      return true;
    } catch (error) {
      console.error("Obsidian log error:", error);
      return false;
    }
  }

  async sendTelegram(message: string): Promise<boolean> {
    // Telegram is handled by freqtrade directly
    // This is a fallback via API if needed
    return true;
  }
}

export function getSharedMeinClient(): SharedMeinClient {
  if (!sharedClient) {
    sharedClient = new SharedMeinClient();
  }
  return sharedClient;
}

export async function clearSharedMeinClient(): Promise<void> {
  sharedClient = null;
}