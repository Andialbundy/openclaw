/**
 * Unified Risk Manager for OpenClaw Trading Harness
 * Manages portfolio-level risk across Crypto (Freqtrade) and Forex (aiomql)
 */

export interface RiskConfig {
  maxTotalExposurePct: number;      // Max total portfolio exposure (e.g., 0.10 = 10%)
  maxCryptoExposurePct: number;     // Max crypto exposure (e.g., 0.07 = 7%)
  maxForexExposurePct: number;      // Max forex exposure (e.g., 0.05 = 5%)
  maxDailyDrawdownPct: number;      // Max daily drawdown (e.g., 0.03 = 3%)
  maxDrawdownPct: number;           // Max total drawdown (e.g., 0.08 = 8%)
  maxOpenPositions: number;         // Max total open positions
  positionSizing: "fixed" | "kelly" | "volatility" | "risk-parity";
  correlationFilter: boolean;       // Enable correlation-based position limits
  maxCorrelation: number;           // Max correlation between positions (e.g., 0.7)
}

export interface Position {
  id: string;
  symbol: string;
  side: "long" | "short";
  volume: number;
  entryPrice: number;
  currentPrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  exchange: "crypto" | "forex";
  strategy: string;
  timestamp: number;
}

export interface AccountSnapshot {
  equity: number;
  balance: number;
  freeMargin: number;
  usedMargin: number;
  marginLevel: number;
  dailyPnl: number;
  peakEquity: number;
  positions: Position[];
  timestamp: number;
}

export interface RiskMetrics {
  totalExposure: number;
  totalExposurePct: number;
  cryptoExposure: number;
  cryptoExposurePct: number;
  forexExposure: number;
  forexExposurePct: number;
  openPositions: number;
  dailyPnl: number;
  dailyPnlPct: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  correlationMatrix: Map<string, Map<string, number>>;
  riskScore: number; // 0-1, higher = riskier
}

export interface PositionSizeResult {
  volume: number;
  riskAmount: number;
  riskPct: number;
  leverage: number;
  stopLoss: number;
  takeProfit: number;
  reason: string;
}

export interface RiskCheckResult {
  allowed: boolean;
  reason?: string;
  warnings: string[];
  metrics: RiskMetrics;
  suggestedSize?: PositionSizeResult;
}

const DEFAULT_CONFIG: RiskConfig = {
  maxTotalExposurePct: 0.10,
  maxCryptoExposurePct: 0.07,
  maxForexExposurePct: 0.05,
  maxDailyDrawdownPct: 0.03,
  maxDrawdownPct: 0.08,
  maxOpenPositions: 15,
  positionSizing: "kelly",
  correlationFilter: true,
  maxCorrelation: 0.7,
};

export class UnifiedRiskManager {
  private config: RiskConfig;
  private accountSnapshots: AccountSnapshot[] = [];
  private maxSnapshots = 1000;
  private peakEquity = 0;
  private dailyStartEquity = 0;
  private lastDailyReset = 0;

  constructor(config: Partial<RiskConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  // =========================================================================
  // ACCOUNT STATE MANAGEMENT
  // =========================================================================

  updateAccount(snapshot: Omit<AccountSnapshot, "timestamp">): void {
    const now = Date.now();
    const fullSnapshot: AccountSnapshot = {
      ...snapshot,
      timestamp: now,
    };

    // Update peak equity
    if (snapshot.equity > this.peakEquity) {
      this.peakEquity = snapshot.equity;
    }

    // Reset daily tracking if new day
    const dayStart = this.getDayStart(now);
    if (this.lastDailyReset < dayStart) {
      this.dailyStartEquity = snapshot.equity;
      this.lastDailyReset = dayStart;
    }

    this.accountSnapshots.push(fullSnapshot);
    
    // Trim old snapshots
    if (this.accountSnapshots.length > this.maxSnapshots) {
      this.accountSnapshots = this.accountSnapshots.slice(-this.maxSnapshots);
    }
  }

  private getDayStart(timestamp: number): number {
    const date = new Date(timestamp);
    date.setHours(0, 0, 0, 0);
    return date.getTime();
  }

  getCurrentSnapshot(): AccountSnapshot | null {
    return this.accountSnapshots[this.accountSnapshots.length - 1] || null;
  }

  getSnapshots(since?: number): AccountSnapshot[] {
    if (!since) return [...this.accountSnapshots];
    return this.accountSnapshots.filter(s => s.timestamp >= since);
  }

  // =========================================================================
  // RISK METRICS CALCULATION
  // =========================================================================

  calculateMetrics(): RiskMetrics {
    const snapshot = this.getCurrentSnapshot();
    if (!snapshot) {
      return this.emptyMetrics();
    }

    const positions = snapshot.positions;
    const equity = snapshot.equity;

    // Total exposure
    const totalExposure = positions.reduce((sum, p) => sum + p.volume * p.currentPrice, 0);
    const totalExposurePct = equity > 0 ? totalExposure / equity : 0;

    // Crypto exposure
    const cryptoPositions = positions.filter(p => p.exchange === "crypto");
    const cryptoExposure = cryptoPositions.reduce((sum, p) => sum + p.volume * p.currentPrice, 0);
    const cryptoExposurePct = equity > 0 ? cryptoExposure / equity : 0;

    // Forex exposure
    const forexPositions = positions.filter(p => p.exchange === "forex");
    const forexExposure = forexPositions.reduce((sum, p) => sum + p.volume * p.currentPrice, 0);
    const forexExposurePct = equity > 0 ? forexExposure / equity : 0;

    // Daily PnL
    const dailyPnl = snapshot.dailyPnl;
    const dailyPnlPct = this.dailyStartEquity > 0 ? dailyPnl / this.dailyStartEquity : 0;

    // Max Drawdown
    const maxDrawdown = this.peakEquity - equity;
    const maxDrawdownPct = this.peakEquity > 0 ? maxDrawdown / this.peakEquity : 0;

    // Correlation Matrix
    const correlationMatrix = this.calculateCorrelationMatrix(positions);

    // Risk Score (0-1)
    const riskScore = this.calculateRiskScore({
      totalExposurePct,
      cryptoExposurePct,
      forexExposurePct,
      dailyPnlPct,
      maxDrawdownPct,
      openPositions: positions.length,
    });

    return {
      totalExposure,
      totalExposurePct,
      cryptoExposure,
      cryptoExposurePct,
      forexExposure,
      forexExposurePct,
      openPositions: positions.length,
      dailyPnl,
      dailyPnlPct,
      maxDrawdown,
      maxDrawdownPct,
      correlationMatrix,
      riskScore,
    };
  }

  private emptyMetrics(): RiskMetrics {
    return {
      totalExposure: 0,
      totalExposurePct: 0,
      cryptoExposure: 0,
      cryptoExposurePct: 0,
      forexExposure: 0,
      forexExposurePct: 0,
      openPositions: 0,
      dailyPnl: 0,
      dailyPnlPct: 0,
      maxDrawdown: 0,
      maxDrawdownPct: 0,
      correlationMatrix: new Map(),
      riskScore: 0,
    };
  }

  private calculateCorrelationMatrix(positions: Position[]): Map<string, Map<string, number>> {
    const matrix = new Map<string, Map<string, number>>();
    
    // For now, use static correlation estimates based on asset class
    // In production, compute from historical returns
    const correlations: Record<string, Record<string, number>> = {
      "BTC/USDT": { "ETH/USDT": 0.85, "SOL/USDT": 0.75, "BNB/USDT": 0.70 },
      "ETH/USDT": { "BTC/USDT": 0.85, "SOL/USDT": 0.80, "BNB/USDT": 0.75 },
      "SOL/USDT": { "BTC/USDT": 0.75, "ETH/USDT": 0.80, "BNB/USDT": 0.70 },
      "BNB/USDT": { "BTC/USDT": 0.70, "ETH/USDT": 0.75, "SOL/USDT": 0.70 },
      "EURUSD": { "GBPUSD": 0.85, "XAUUSD": -0.30, "US30": 0.40 },
      "GBPUSD": { "EURUSD": 0.85, "XAUUSD": -0.25, "US30": 0.35 },
      "XAUUSD": { "EURUSD": -0.30, "GBPUSD": -0.25, "US30": -0.20 },
      "US30": { "EURUSD": 0.40, "GBPUSD": 0.35, "XAUUSD": -0.20 },
      "GER40": { "US30": 0.75, "EURUSD": 0.30 },
    };

    for (const p1 of positions) {
      const row = new Map<string, number>();
      for (const p2 of positions) {
        if (p1.id === p2.id) {
          row.set(p2.id, 1.0);
        } else {
          const corr = correlations[p1.symbol]?.[p2.symbol] ?? 
                       correlations[p2.symbol]?.[p1.symbol] ?? 0;
          row.set(p2.id, corr);
        }
      }
      matrix.set(p1.id, row);
    }

    return matrix;
  }

  private calculateRiskScore(params: {
    totalExposurePct: number;
    cryptoExposurePct: number;
    forexExposurePct: number;
    dailyPnlPct: number;
    maxDrawdownPct: number;
    openPositions: number;
  }): number {
    let score = 0;

    // Exposure risk (40% weight)
    score += Math.min(1, params.totalExposurePct / this.config.maxTotalExposurePct) * 0.4;
    score += Math.min(1, params.cryptoExposurePct / this.config.maxCryptoExposurePct) * 0.1;
    score += Math.min(1, params.forexExposurePct / this.config.maxForexExposurePct) * 0.1;

    // Drawdown risk (30% weight)
    score += Math.min(1, Math.abs(params.dailyPnlPct) / this.config.maxDailyDrawdownPct) * 0.15;
    score += Math.min(1, params.maxDrawdownPct / this.config.maxDrawdownPct) * 0.15;

    // Position count risk (10% weight)
    score += Math.min(1, params.openPositions / this.config.maxOpenPositions) * 0.1;

    // Correlation risk (10% weight) - simplified
    if (this.config.correlationFilter) {
      score += 0.05; // Base correlation risk
    }

    return Math.min(1, Math.max(0, score));
  }

  // =========================================================================
  // POSITION SIZING
  // =========================================================================

  calculatePositionSize(params: {
    symbol: string;
    side: "long" | "short";
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    accountEquity: number;
    exchange: "crypto" | "forex";
    strategy: string;
    confidence: number;
    atr?: number;
    volatility?: number;
    winRate?: number;
    avgWinLossRatio?: number;
  }): PositionSizeResult {
    const riskAmount = this.calculateRiskAmount(params);
    const distanceToSL = Math.abs(params.entryPrice - params.stopLoss);
    
    if (distanceToSL <= 0) {
      return this.defaultSize(params, "Invalid stop loss distance");
    }

    // Base volume from risk amount
    let volume = riskAmount / distanceToSL;

    // Adjust for exchange-specific factors
    if (params.exchange === "crypto") {
      // Crypto: typically higher leverage available
      volume *= 1.0;
    } else {
      // Forex: lower leverage, different lot sizes
      volume *= 0.1; // Convert to lots
    }

    // Apply sizing method
    switch (this.config.positionSizing) {
      case "kelly":
        volume = this.kellySizing(volume, params);
        break;
      case "volatility":
        volume = this.volatilitySizing(volume, params);
        break;
      case "risk-parity":
        volume = this.riskParitySizing(volume, params);
        break;
      case "fixed":
      default:
        // Fixed fractional already applied via riskAmount
        break;
    }

    // Apply confidence scaling
    volume *= Math.max(0.3, Math.min(1.5, params.confidence * 1.5));

    // Apply correlation filter
    if (this.config.correlationFilter) {
      volume = this.applyCorrelationFilter(volume, params);
    }

    // Hard caps
    const maxRiskPerTrade = params.accountEquity * 0.03; // Max 3% per trade
    const maxVolume = maxRiskPerTrade / distanceToSL;
    volume = Math.min(volume, maxVolume);

    // Minimum volume check
    const minVolume = params.exchange === "crypto" ? 0.001 : 0.01;
    if (volume < minVolume) {
      return this.defaultSize(params, "Volume below minimum");
    }

    return {
      volume: Number(volume.toFixed(params.exchange === "crypto" ? 6 : 2)),
      riskAmount,
      riskPct: riskAmount / params.accountEquity,
      leverage: params.exchange === "crypto" ? 10 : 30,
      stopLoss: params.stopLoss,
      takeProfit: params.takeProfit,
      reason: `Risk: ${(riskAmount / params.accountEquity * 100).toFixed(2)}% of equity`,
    };
  }

  private calculateRiskAmount(params: {
    accountEquity: number;
    confidence: number;
    exchange: "crypto" | "forex";
  }): number {
    // Base risk: 1-2% per trade depending on exchange
    const baseRiskPct = params.exchange === "crypto" ? 0.015 : 0.01; // 1.5% crypto, 1% forex
    
    // Scale by confidence (0.5x to 1.5x)
    const confidenceMult = Math.max(0.5, Math.min(1.5, params.confidence * 1.5));
    
    // Scale by current drawdown (reduce risk when in drawdown)
    const metrics = this.calculateMetrics();
    const drawdownMult = Math.max(0.3, 1 - metrics.maxDrawdownPct / this.config.maxDrawdownPct);
    
    return params.accountEquity * baseRiskPct * confidenceMult * drawdownMult;
  }

  private kellySizing(baseVolume: number, params: any): number {
    // Kelly Criterion: f = (p * b - q) / b
    // where p = win rate, q = 1-p, b = avg win / avg loss
    const winRate = params.winRate || 0.55;
    const avgWinLoss = params.avgWinLossRatio || 1.5;
    
    const kellyFraction = (winRate * avgWinLoss - (1 - winRate)) / avgWinLoss;
    const safeKelly = Math.max(0, Math.min(0.25, kellyFraction * 0.5)); // Half-Kelly, max 25%
    
    return baseVolume * (safeKelly / 0.02); // Normalize to 2% base risk
  }

  private volatilitySizing(baseVolume: number, params: any): number {
    // Inverse volatility scaling
    const volatility = params.volatility || params.atr / params.entryPrice || 0.02;
    const targetVolatility = 0.02; // Target 2% daily vol
    
    const volMult = Math.max(0.3, Math.min(2.0, targetVolatility / volatility));
    return baseVolume * volMult;
  }

  private riskParitySizing(baseVolume: number, params: any): number {
    // Equal risk contribution across positions
    // Simplified: reduce size if many correlated positions
    const metrics = this.calculateMetrics();
    const positionCount = metrics.openPositions;
    
    if (positionCount <= 1) return baseVolume;
    
    // Reduce by sqrt(n) for diversification
    const parityMult = 1 / Math.sqrt(positionCount);
    return baseVolume * Math.max(0.5, parityMult);
  }

  private applyCorrelationFilter(volume: number, params: any): number {
    const snapshot = this.getCurrentSnapshot();
    if (!snapshot) return volume;

    // Check correlation with existing positions
    let maxCorr = 0;
    for (const pos of snapshot.positions) {
      // Simplified correlation lookup
      const corr = this.getCorrelation(params.symbol, pos.symbol);
      maxCorr = Math.max(maxCorr, corr);
    }

    if (maxCorr > this.config.maxCorrelation) {
      // Reduce position size proportionally
      const reduction = (maxCorr - this.config.maxCorrelation) / (1 - this.config.maxCorrelation);
      return volume * (1 - reduction * 0.5);
    }

    return volume;
  }

  private getCorrelation(symbol1: string, symbol2: string): number {
    const correlations: Record<string, Record<string, number>> = {
      "BTC/USDT": { "ETH/USDT": 0.85, "SOL/USDT": 0.75, "BNB/USDT": 0.70 },
      "ETH/USDT": { "BTC/USDT": 0.85, "SOL/USDT": 0.80, "BNB/USDT": 0.75 },
      "SOL/USDT": { "BTC/USDT": 0.75, "ETH/USDT": 0.80, "BNB/USDT": 0.70 },
      "BNB/USDT": { "BTC/USDT": 0.70, "ETH/USDT": 0.75, "SOL/USDT": 0.70 },
      "EURUSD": { "GBPUSD": 0.85, "XAUUSD": -0.30, "US30": 0.40 },
      "GBPUSD": { "EURUSD": 0.85, "XAUUSD": -0.25, "US30": 0.35 },
      "XAUUSD": { "EURUSD": -0.30, "GBPUSD": -0.25, "US30": -0.20 },
      "US30": { "EURUSD": 0.40, "GBPUSD": 0.35, "XAUUSD": -0.20 },
      "GER40": { "US30": 0.75, "EURUSD": 0.30 },
    };

    return correlations[symbol1]?.[symbol2] ?? 
           correlations[symbol2]?.[symbol1] ?? 0;
  }

  private defaultSize(params: any, reason: string): PositionSizeResult {
    return {
      volume: 0,
      riskAmount: 0,
      riskPct: 0,
      leverage: 1,
      stopLoss: params.stopLoss,
      takeProfit: params.takeProfit,
      reason,
    };
  }

  // =========================================================================
  // RISK CHECKS
  // =========================================================================

  checkNewPosition(params: {
    symbol: string;
    side: "long" | "short";
    volume: number;
    entryPrice: number;
    exchange: "crypto" | "forex";
  }): RiskCheckResult {
    const metrics = this.calculateMetrics();
    const warnings: string[] = [];
    let allowed = true;
    let reason = "";

    // Check total exposure
    const newExposure = params.volume * params.entryPrice;
    const projectedTotalPct = (metrics.totalExposure + newExposure) / 
      (this.getCurrentSnapshot()?.equity || 1);

    if (projectedTotalPct > this.config.maxTotalExposurePct) {
      allowed = false;
      reason = `Total exposure would exceed limit: ${(projectedTotalPct * 100).toFixed(1)}% > ${(this.config.maxTotalExposurePct * 100).toFixed(1)}%`;
    } else if (projectedTotalPct > this.config.maxTotalExposurePct * 0.8) {
      warnings.push(`Total exposure approaching limit: ${(projectedTotalPct * 100).toFixed(1)}%`);
    }

    // Check exchange-specific exposure
    if (params.exchange === "crypto") {
      const projectedCryptoPct = (metrics.cryptoExposure + newExposure) / 
        (this.getCurrentSnapshot()?.equity || 1);
      
      if (projectedCryptoPct > this.config.maxCryptoExposurePct) {
        allowed = false;
        reason = `Crypto exposure would exceed limit: ${(projectedCryptoPct * 100).toFixed(1)}%`;
      }
    } else {
      const projectedForexPct = (metrics.forexExposure + newExposure) / 
        (this.getCurrentSnapshot()?.equity || 1);
      
      if (projectedForexPct > this.config.maxForexExposurePct) {
        allowed = false;
        reason = `Forex exposure would exceed limit: ${(projectedForexPct * 100).toFixed(1)}%`;
      }
    }

    // Check position count
    if (metrics.openPositions >= this.config.maxOpenPositions) {
      allowed = false;
      reason = `Max open positions reached: ${metrics.openPositions}`;
    }

    // Check daily drawdown
    if (metrics.dailyPnlPct < -this.config.maxDailyDrawdownPct) {
      allowed = false;
      reason = `Daily drawdown limit exceeded: ${(metrics.dailyPnlPct * 100).toFixed(2)}%`;
    } else if (metrics.dailyPnlPct < -this.config.maxDailyDrawdownPct * 0.7) {
      warnings.push(`Daily drawdown approaching limit: ${(metrics.dailyPnlPct * 100).toFixed(2)}%`);
    }

    // Check max drawdown
    if (metrics.maxDrawdownPct > this.config.maxDrawdownPct) {
      allowed = false;
      reason = `Max drawdown exceeded: ${(metrics.maxDrawdownPct * 100).toFixed(2)}%`;
    }

    // Check correlation
    if (this.config.correlationFilter && this.getCurrentSnapshot()) {
      const snapshot = this.getCurrentSnapshot()!;
      let maxCorr = 0;
      
      for (const pos of snapshot.positions) {
        const corr = this.getCorrelation(params.symbol, pos.symbol);
        maxCorr = Math.max(maxCorr, corr);
      }

      if (maxCorr > this.config.maxCorrelation) {
        warnings.push(`High correlation with existing positions: ${maxCorr.toFixed(2)}`);
      }
    }

    return {
      allowed,
      reason,
      warnings,
      metrics,
    };
  }

  // =========================================================================
  // CONFIG
  // =========================================================================

  updateConfig(config: Partial<RiskConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): RiskConfig {
    return { ...this.config };
  }

  reset(): void {
    this.accountSnapshots = [];
    this.peakEquity = 0;
    this.dailyStartEquity = 0;
    this.lastDailyReset = 0;
  }
}

// Factory
export function createUnifiedRiskManager(config?: Partial<RiskConfig>): UnifiedRiskManager {
  return new UnifiedRiskManager(config);
}