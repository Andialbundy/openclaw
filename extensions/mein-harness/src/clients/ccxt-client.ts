/**
 * CCXT Client for OpenClaw Trading Harness
 * Direct exchange access for market data (fallback when Freqtrade not available)
 */

import ccxt, { type Exchange, type Ticker, type OrderBook, type OHLCV, type Balance, type Balances } from "ccxt";

export interface CCXTConfig {
  exchanges: {
    [key: string]: {
      apiKey: string;
      secret: string;
      password?: string;
      sandbox?: boolean;
      enableRateLimit?: boolean;
      options?: Record<string, any>;
    };
  };
  defaultExchange: string;
  rateLimitBuffer: number; // ms
}

export interface MarketData {
  symbol: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrderBookData {
  symbol: string;
  timestamp: number;
  bids: [number, number][];
  asks: [number, number][];
}

export interface TickerData {
  symbol: string;
  timestamp: number;
  bid: number;
  ask: number;
  last: number;
  high: number;
  low: number;
  open: number;
  close: number;
  volume: number;
  change: number;
  percentage: number;
}

export interface FundingRateData {
  symbol: string;
  timestamp: number;
  rate: number;
  nextFundingTime: number;
}

export class CCXTClient {
  private exchanges: Map<string, Exchange> = new Map();
  private config: CCXTConfig;
  private lastRequestTime: Map<string, number> = new Map();

  constructor(config: CCXTConfig) {
    this.config = config;
  }

  async initialize(): Promise<void> {
    for (const [name, exchangeConfig] of Object.entries(this.config.exchanges)) {
      const exchangeClass = (ccxt as any)[name];
      if (!exchangeClass) {
        console.warn(`[CCXT] Exchange ${name} not supported`);
        continue;
      }

      const exchange = new exchangeClass({
        apiKey: exchangeConfig.apiKey,
        secret: exchangeConfig.secret,
        password: exchangeConfig.password,
        sandbox: exchangeConfig.sandbox ?? false,
        enableRateLimit: exchangeConfig.enableRateLimit ?? true,
        options: exchangeConfig.options,
      });

      try {
        await exchange.loadMarkets();
        this.exchanges.set(name, exchange);
        console.log(`[CCXT] Initialized ${name} with ${exchange.markets?.size || 0} markets`);
      } catch (err) {
        console.error(`[CCXT] Failed to initialize ${name}:`, err);
      }
    }
  }

  getExchange(name?: string): Exchange {
    const exchangeName = name || this.config.defaultExchange;
    const exchange = this.exchanges.get(exchangeName);
    if (!exchange) {
      throw new Error(`Exchange ${exchangeName} not initialized`);
    }
    return exchange;
  }

  async getTicker(symbol: string, exchangeName?: string): Promise<TickerData> {
    const exchange = this.getExchange(exchangeName);
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    
    const ticker = await exchange.fetchTicker(symbol);
    return this.normalizeTicker(ticker, symbol);
  }

  async getTickers(symbols: string[], exchangeName?: string): Promise<Map<string, TickerData>> {
    const exchange = this.getExchange(exchangeName);
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    
    const tickers = await exchange.fetchTickers(symbols);
    const result = new Map<string, TickerData>();
    
    if (tickers) {
      for (const [symbol, ticker] of Object.entries(tickers)) {
        result.set(symbol, this.normalizeTicker(ticker as any, symbol));
      }
    }
    
    return result;
  }

  async getOrderBook(symbol: string, limit: number = 20, exchangeName?: string): Promise<OrderBookData> {
    const exchange = this.getExchange(exchangeName);
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    
    const ob = await exchange.fetchOrderBook(symbol, limit);
    return {
      symbol,
      timestamp: ob.timestamp || Date.now(),
      bids: ob.bids?.map((b: any) => [Number(b[0]), Number(b[1])]) || [],
      asks: ob.asks?.map((a: any) => [Number(a[0]), Number(a[1])]) || [],
    };
  }

  async getOHLCV(
    symbol: string,
    timeframe: string = "15m",
    limit: number = 500,
    since?: number,
    exchangeName?: string
  ): Promise<MarketData[]> {
    const exchange = this.getExchange(exchangeName);
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    
    const ohlcv = await exchange.fetchOHLCV(symbol, timeframe, since, limit);
    return ohlcv.map((candle: OHLCV) => ({
      symbol,
      timestamp: Number(candle[0]),
      open: Number(candle[1]),
      high: Number(candle[2]),
      low: Number(candle[3]),
      close: Number(candle[4]),
      volume: Number(candle[5]),
    }));
  }

  async getFundingRate(symbol: string, exchangeName?: string): Promise<FundingRateData> {
    const exchange = this.getExchange(exchangeName);
    
    if (!exchange.has.fetchFundingRate) {
      throw new Error(`${exchange.id} does not support funding rate`);
    }
    
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    const rate = await exchange.fetchFundingRate(symbol);
    
    return {
      symbol,
      timestamp: rate.timestamp || Date.now(),
      rate: rate.fundingRate || 0,
      nextFundingTime: rate.nextFundingTimestamp || 0,
    };
  }

  async getFundingRates(symbols: string[], exchangeName?: string): Promise<Map<string, FundingRateData>> {
    const exchange = this.getExchange(exchangeName);
    const result = new Map<string, FundingRateData>();
    
    for (const symbol of symbols) {
      try {
        result.set(symbol, await this.getFundingRate(symbol, exchangeName));
      } catch (err) {
        console.warn(`[CCXT] Failed to get funding rate for ${symbol}:`, err);
      }
    }
    
    return result;
  }

  async getBalance(exchangeName?: string): Promise<Balances> {
    const exchange = this.getExchange(exchangeName);
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    return exchange.fetchBalance();
  }

  async getPositions(exchangeName?: string): Promise<any[]> {
    const exchange = this.getExchange(exchangeName);
    
    if (!exchange.has.fetchPositions) {
      throw new Error(`${exchange.id} does not support fetchPositions`);
    }
    
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    return exchange.fetchPositions();
  }

  async getOpenOrders(symbol?: string, exchangeName?: string): Promise<any[]> {
    const exchange = this.getExchange(exchangeName);
    await this.respectRateLimit(exchangeName || this.config.defaultExchange);
    return exchange.fetchOpenOrders(symbol);
  }

  // Market info
  getMarkets(exchangeName?: string): Map<string, any> {
    const exchange = this.getExchange(exchangeName);
    const markets = exchange.markets;
    if (!markets) return new Map();
    return new Map(Object.entries(markets));
  }

  getSymbols(exchangeName?: string): string[] {
    const markets = this.getMarkets(exchangeName);
    return Array.from(markets.keys());
  }

  isSymbolSupported(symbol: string, exchangeName?: string): boolean {
    const markets = this.getMarkets(exchangeName);
    return markets.has(symbol);
  }

  // Rate limiting
  private async respectRateLimit(exchangeName: string): Promise<void> {
    const lastTime = this.lastRequestTime.get(exchangeName) || 0;
    const elapsed = Date.now() - lastTime;
    const minInterval = this.config.rateLimitBuffer || 100;
    
    if (elapsed < minInterval) {
      await new Promise(resolve => setTimeout(resolve, minInterval - elapsed));
    }
    
    this.lastRequestTime.set(exchangeName, Date.now());
  }

  private normalizeTicker(ticker: any, symbol: string): TickerData {
    return {
      symbol,
      timestamp: ticker.timestamp || Date.now(),
      bid: ticker.bid || 0,
      ask: ticker.ask || 0,
      last: ticker.last || ticker.close || 0,
      high: ticker.high || 0,
      low: ticker.low || 0,
      open: ticker.open || 0,
      close: ticker.close || ticker.last || 0,
      volume: ticker.baseVolume || ticker.volume || 0,
      change: ticker.change || 0,
      percentage: ticker.percentage || 0,
    };
  }

  // Cleanup
  async close(): Promise<void> {
    for (const [name, exchange] of this.exchanges) {
      try {
        if (exchange.close) {
          await exchange.close();
        }
      } catch (err) {
        console.warn(`[CCXT] Error closing ${name}:`, err);
      }
    }
    this.exchanges.clear();
  }
}

// Factory
export function createCCXTClient(config: CCXTConfig): CCXTClient {
  return new CCXTClient(config);
}