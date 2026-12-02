/**
 * aiomql Client for OpenClaw Trading Harness
 * Communicates with aiomql FastAPI Service on Vault-Host
 */

import axios, { type AxiosInstance } from "axios";

export interface AiomqlConfig {
  host: string;
  port: number;
  baseUrl: string;
  timeout: number;
}

export interface SymbolInfo {
  name: string;
  bid: number;
  ask: number;
  spread: number;
  point: number;
  digits: number;
  trade_mode: number;
  volume_min: number;
  volume_max: number;
  volume_step: number;
}

export interface RateData {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tick_volume: number;
  spread: number;
  real_volume: number;
}

export interface TickData {
  time: number;
  bid: number;
  ask: number;
  last: number;
  volume: number;
  flags: number;
}

export interface AccountInfo {
  login: number;
  balance: number;
  equity: number;
  margin: number;
  margin_free: number;
  margin_level: number;
  profit: number;
  currency: string;
  leverage: number;
}

export interface PositionData {
  ticket: number;
  symbol: string;
  type: number; // 0=buy, 1=sell
  volume: number;
  price_open: number;
  price_current: number;
  sl: number;
  tp: number;
  profit: number;
  swap: number;
  magic: number;
  comment: string;
  time_open: number;
  time_update: number;
}

export interface OrderRequest {
  symbol: string;
  order_type: number; // 0=buy, 1=sell, 2=buy_limit, 3=sell_limit, 4=buy_stop, 5=sell_stop
  volume: number;
  price?: number;
  sl?: number;
  tp?: number;
  deviation?: number;
  magic?: number;
  comment?: string;
  type_filling?: number;
  type_time?: number;
}

export interface OrderResponse {
  success: boolean;
  ticket?: number;
  order_id?: number;
  volume?: number;
  price?: number;
  comment: string;
  error_code?: number;
  error_description: string;
}

export interface StrategyStatus {
  name: string;
  symbol: string;
  timeframe: string;
  running: boolean;
  positions: number;
  last_signal?: string;
  last_update?: number;
}

export interface ScanRequest {
  symbols?: string[];
  timeframes?: string[];
  strategies?: string[];
}

export interface ScanResult {
  symbol: string;
  timeframe: string;
  strategy: string;
  signal: "buy" | "sell" | "hold";
  confidence: number;
  indicators: Record<string, any>;
  timestamp: number;
}

export interface RiskMetrics {
  account_equity: number;
  total_exposure: number;
  exposure_pct: number;
  open_positions: number;
  daily_pnl: number;
  daily_pnl_pct: number;
  max_risk_per_trade: number;
  max_daily_drawdown: number;
  max_positions: number;
}

export class AiomqlClient {
  private httpClient: AxiosInstance;
  private config: AiomqlConfig;

  constructor(config: AiomqlConfig) {
    this.config = config;
    this.httpClient = axios.create({
      baseURL: config.baseUrl,
      timeout: config.timeout,
      headers: {
        "Content-Type": "application/json",
      },
    });

    // Interceptors
    this.httpClient.interceptors.response.use(
      (resp) => resp,
      (err) => {
        if (err.code === "ECONNREFUSED") {
          throw new Error(`aiomql service unreachable at ${config.baseUrl}`);
        }
        if (err.response?.status === 503) {
          throw new Error("aiomql service not ready (MT5 not connected)");
        }
        throw err;
      }
    );
  }

  // =========================================================================
  // HEALTH & STATUS
  // =========================================================================

  async health(): Promise<{ status: string; mt5_connected: boolean; strategies_loaded: number }> {
    const resp = await this.httpClient.get("/health");
    return resp.data;
  }

  async status(): Promise<{
    mt5_connected: boolean;
    account: AccountInfo | null;
    strategies: Record<string, StrategyStatus>;
  }> {
    const resp = await this.httpClient.get("/status");
    return resp.data;
  }

  async ping(): Promise<boolean> {
    try {
      const health = await this.health();
      return health.status === "healthy";
    } catch {
      return false;
    }
  }

  // =========================================================================
  // MARKET DATA
  // =========================================================================

  async getSymbols(): Promise<SymbolInfo[]> {
    const resp = await this.httpClient.get("/symbols");
    return resp.data;
  }

  async getSymbol(symbolName: string): Promise<SymbolInfo> {
    const resp = await this.httpClient.get(`/symbols/${symbolName}`);
    return resp.data;
  }

  async getRates(
    symbol: string,
    timeframe: string = "M15",
    count: number = 100,
    start?: number,
    end?: number
  ): Promise<RateData[]> {
    const resp = await this.httpClient.get(`/rates/${symbol}`, {
      params: { timeframe, count, start, end },
    });
    return resp.data;
  }

  async getTicks(symbol: string, count: number = 100): Promise<TickData[]> {
    const resp = await this.httpClient.get(`/ticks/${symbol}`, {
      params: { count },
    });
    return resp.data;
  }

  async getLatestRate(symbol: string, timeframe: string = "M15"): Promise<RateData | null> {
    const rates = await this.getRates(symbol, timeframe, 1);
    return rates.length > 0 ? rates[0] : null;
  }

  // =========================================================================
  // ACCOUNT & POSITIONS
  // =========================================================================

  async getAccount(): Promise<AccountInfo> {
    const resp = await this.httpClient.get("/account");
    return resp.data;
  }

  async getPositions(symbol?: string): Promise<PositionData[]> {
    const resp = await this.httpClient.get("/positions", {
      params: { symbol },
    });
    return resp.data;
  }

  async getOrders(symbol?: string): Promise<any[]> {
    const resp = await this.httpClient.get("/orders", {
      params: { symbol },
    });
    return resp.data;
  }

  // =========================================================================
  // TRADE EXECUTION
  // =========================================================================

  async sendOrder(request: OrderRequest): Promise<OrderResponse> {
    const resp = await this.httpClient.post("/order", request);
    return resp.data;
  }

  async buy(symbol: string, volume: number, price: number = 0, sl: number = 0, tp: number = 0): Promise<OrderResponse> {
    return this.sendOrder({
      symbol,
      order_type: 0, // Buy
      volume,
      price,
      sl,
      tp,
    });
  }

  async sell(symbol: string, volume: number, price: number = 0, sl: number = 0, tp: number = 0): Promise<OrderResponse> {
    return this.sendOrder({
      symbol,
      order_type: 1, // Sell
      volume,
      price,
      sl,
      tp,
    });
  }

  async buyLimit(symbol: string, volume: number, price: number, sl: number = 0, tp: number = 0): Promise<OrderResponse> {
    return this.sendOrder({
      symbol,
      order_type: 2, // Buy Limit
      volume,
      price,
      sl,
      tp,
    });
  }

  async sellLimit(symbol: string, volume: number, price: number, sl: number = 0, tp: number = 0): Promise<OrderResponse> {
    return this.sendOrder({
      symbol,
      order_type: 3, // Sell Limit
      volume,
      price,
      sl,
      tp,
    });
  }

  async buyStop(symbol: string, volume: number, price: number, sl: number = 0, tp: number = 0): Promise<OrderResponse> {
    return this.sendOrder({
      symbol,
      order_type: 4, // Buy Stop
      volume,
      price,
      sl,
      tp,
    });
  }

  async sellStop(symbol: string, volume: number, price: number, sl: number = 0, tp: number = 0): Promise<OrderResponse> {
    return this.sendOrder({
      symbol,
      order_type: 5, // Sell Stop
      volume,
      price,
      sl,
      tp,
    });
  }

  async closePosition(ticket: number, volume?: number): Promise<OrderResponse> {
    const resp = await this.httpClient.post(`/position/${ticket}/close`, {
      volume,
    });
    return resp.data;
  }

  async modifyPosition(ticket: number, sl?: number, tp?: number): Promise<OrderResponse> {
    const resp = await this.httpClient.post(`/position/${ticket}/modify`, {
      sl,
      tp,
    });
    return resp.data;
  }

  async closeAllPositions(symbol?: string): Promise<OrderResponse[]> {
    const positions = await this.getPositions(symbol);
    const results: OrderResponse[] = [];
    
    for (const pos of positions) {
      try {
        const result = await this.closePosition(pos.ticket);
        results.push(result);
      } catch (err) {
        results.push({
          success: false,
          comment: `Failed to close ${pos.ticket}: ${err}`,
          error_description: String(err),
        });
      }
    }
    
    return results;
  }

  // =========================================================================
  // STRATEGY MANAGEMENT
  // =========================================================================

  async getStrategies(): Promise<StrategyStatus[]> {
    const resp = await this.httpClient.get("/strategies");
    return resp.data;
  }

  async scanMarkets(request: ScanRequest = {}): Promise<ScanResult[]> {
    const resp = await this.httpClient.post("/scan", request);
    return resp.data;
  }

  async getStrategySignals(
    symbols?: string[],
    timeframes?: string[]
  ): Promise<Record<string, { signal: string; confidence: number }>> {
    const results = await this.scanMarkets({ symbols, timeframes });
    const signals: Record<string, { signal: string; confidence: number }> = {};
    
    for (const r of results) {
      const key = `${r.symbol}_${r.timeframe}_${r.strategy}`;
      signals[key] = { signal: r.signal, confidence: r.confidence };
    }
    
    return signals;
  }

  // =========================================================================
  // RISK MANAGEMENT
  // =========================================================================

  async getRiskMetrics(): Promise<RiskMetrics> {
    const resp = await this.httpClient.get("/risk/metrics");
    return resp.data;
  }

  // =========================================================================
  // BACKTESTING
  // =========================================================================

  async runBacktest(params: {
    strategy: string;
    symbol: string;
    timeframe: string;
    start: string;
    end: string;
  }): Promise<{ status: string; message: string }> {
    const resp = await this.httpClient.post("/backtest", params);
    return resp.data;
  }

  // =========================================================================
  // UTILITY
  // =========================================================================

  getConfig(): AiomqlConfig {
    return { ...this.config };
  }

  async isReady(): Promise<boolean> {
    try {
      const health = await this.health();
      return health.mt5_connected && health.status === "healthy";
    } catch {
      return false;
    }
  }
}

// Factory function
export function createAiomqlClient(config: Partial<AiomqlConfig> = {}): AiomqlClient {
  const fullConfig: AiomqlConfig = {
    host: config.host || "100.110.194.122",
    port: config.port || 8082,
    baseUrl: config.baseUrl || `http://${config.host || "100.110.194.122"}:${config.port || 8082}`,
    timeout: config.timeout || 30000,
  };
  return new AiomqlClient(fullConfig);
}

// MT5 Order Type Constants
export const MT5_ORDER_TYPE = {
  BUY: 0,
  SELL: 1,
  BUY_LIMIT: 2,
  SELL_LIMIT: 3,
  BUY_STOP: 4,
  SELL_STOP: 5,
} as const;

export const MT5_POSITION_TYPE = {
  BUY: 0,
  SELL: 1,
} as const;

export const MT5_FILLING = {
  FOK: 0,  // Fill or Kill
  IOC: 1,  // Immediate or Cancel
  RETURN: 2, // Return
} as const;

export const MT5_TIME = {
  GTC: 0,      // Good Till Cancelled
  DAY: 1,      // Good Till End of Day
  SPECIFIED: 2, // Good Till Specified Time
  SPECIFIED_DAY: 3, // Good Till Specified Day
} as const;