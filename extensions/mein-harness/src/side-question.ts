/**
 * Side Question Handler for OpenClaw Trading Harness
 * Handles follow-up questions during agent runs
 */

import type {
  AgentHarnessSideQuestionParams,
  AgentHarnessSideQuestionResult,
} from "openclaw/plugin-sdk/agent-harness-runtime";

// Configuration constants (mirroring run-attempt.ts)
const DEFAULT_CONFIG = {
  risk: {
    maxTotalExposurePct: 0.10,
    maxCryptoExposurePct: 0.07,
    maxForexExposurePct: 0.05,
    maxDailyDrawdownPct: 0.03,
    maxDrawdownPct: 0.08,
    maxOpenPositions: 15,
  },
};

export async function runMeinSideQuestion(
  params: AgentHarnessSideQuestionParams
): Promise<AgentHarnessSideQuestionResult> {
  const { question, sessionId, sessionStore } = params;
  
  // Load state from session store
  const state = (sessionStore as any)?.harnessState || {};
  const clients = (sessionStore as any)?.clients;
  
  const lowerQuestion = question.toLowerCase().trim();
  
  // =========================================================================
  // POSITION QUERIES
  // =========================================================================
  
  if (lowerQuestion.includes("position") || lowerQuestion.includes("trade") || lowerQuestion.includes("open")) {
    if (clients) {
      try {
        const positions = await clients.freqtrade.getTrades(true);
        const forexPositions = await clients.aiomql.getPositions();
        
        let response = "📋 **Current Positions:**\n\n";
        
        if (positions.length > 0) {
          response += "**₿ Crypto (Freqtrade):**\n";
          for (const pos of positions) {
            const pnl = pos.profit_abs || 0;
            const pnlPct = pos.profit_ratio || 0;
            const emoji = pnl >= 0 ? "🟢" : "🔴";
            response += `${emoji} ${pos.pair} ${pos.is_short ? "SHORT" : "LONG"} ${pos.amount} @ ${pos.open_rate} | PnL: ${pnl.toFixed(2)} (${(pnlPct * 100).toFixed(2)}%)\n`;
          }
        } else {
          response += "₿ Crypto: No open positions\n";
        }
        
        if (forexPositions.length > 0) {
          response += "\n**💱 Forex (aiomql):**\n";
          for (const pos of forexPositions) {
            const emoji = pos.profit >= 0 ? "🟢" : "🔴";
            response += `${emoji} ${pos.symbol} ${pos.type === 0 ? "LONG" : "SHORT"} ${pos.volume} @ ${pos.price_open} | PnL: ${pos.profit.toFixed(2)}\n`;
          }
        } else {
          response += "\n💱 Forex: No open positions\n";
        }
        
        return { text: response };
      } catch (err) {
        return { text: `Error fetching positions: ${err}` };
      }
    }
    return { text: "Clients not initialized yet." };
  }

  // =========================================================================
  // PnL / PERFORMANCE QUERIES
  // =========================================================================
  
  if (lowerQuestion.includes("pnl") || lowerQuestion.includes("profit") || lowerQuestion.includes("performance") || lowerQuestion.includes("how much")) {
    if (clients) {
      try {
        const cryptoProfit = await clients.freqtrade.getProfit();
        const forexAccount = await clients.aiomql.getAccount();
        
        let response = "📊 **Performance Summary:**\n\n";
        response += `**₿ Crypto (Freqtrade):**\n`;
        response += `  Total PnL: ${cryptoProfit.profit_total.toFixed(2)} USDT\n`;
        response += `  Closed PnL: ${cryptoProfit.profit_closed.toFixed(2)} USDT\n`;
        response += `  Open PnL: ${cryptoProfit.profit_open.toFixed(2)} USDT\n`;
        
        response += `\n**💱 Forex (aiomql):**\n`;
        response += `  Account Profit: ${forexAccount.profit.toFixed(2)} ${forexAccount.currency}\n`;
        response += `  Equity: ${forexAccount.equity.toFixed(2)} ${forexAccount.currency}\n`;
        response += `  Balance: ${forexAccount.balance.toFixed(2)} ${forexAccount.currency}\n`;
        
        const totalPnl = cryptoProfit.profit_total + forexAccount.profit;
        response += `\n**💰 Total PnL: ${totalPnl.toFixed(2)}**\n`;
        
        return { text: response };
      } catch (err) {
        return { text: `Error fetching performance: ${err}` };
      }
    }
    return { text: "Clients not initialized yet." };
  }

  // =========================================================================
  // RISK QUERIES
  // =========================================================================
  
  if (lowerQuestion.includes("risk") || lowerQuestion.includes("drawdown") || lowerQuestion.includes("exposure")) {
    if (clients) {
      try {
        const metrics = clients.riskManager.calculateMetrics();
        
        let response = "🛡️ **Risk Metrics:**\n\n";
        response += `**Portfolio Exposure:**\n`;
        response += `  Total: ${(metrics.totalExposurePct * 100).toFixed(2)}% (Limit: ${(DEFAULT_CONFIG.risk.maxTotalExposurePct * 100).toFixed(0)}%)\n`;
        response += `  Crypto: ${(metrics.cryptoExposurePct * 100).toFixed(2)}% (Limit: ${(DEFAULT_CONFIG.risk.maxCryptoExposurePct * 100).toFixed(0)}%)\n`;
        response += `  Forex: ${(metrics.forexExposurePct * 100).toFixed(2)}% (Limit: ${(DEFAULT_CONFIG.risk.maxForexExposurePct * 100).toFixed(0)}%)\n`;
        
        response += `\n**Drawdown:**\n`;
        response += `  Daily: ${(metrics.dailyPnlPct * 100).toFixed(2)}% (Limit: ${(DEFAULT_CONFIG.risk.maxDailyDrawdownPct * 100).toFixed(0)}%)\n`;
        response += `  Max: ${(metrics.maxDrawdownPct * 100).toFixed(2)}% (Limit: ${(DEFAULT_CONFIG.risk.maxDrawdownPct * 100).toFixed(0)}%)\n`;
        
        response += `\n**Positions:** ${metrics.openPositions} / ${DEFAULT_CONFIG.risk.maxOpenPositions}\n`;
        response += `\n**Risk Score:** ${(metrics.riskScore * 100).toFixed(1)}%\n`;
        
        if (metrics.warnings && metrics.warnings.length > 0) {
          response += `\n⚠️ **Warnings:**\n${metrics.warnings.map((w: string) => `  - ${w}`).join("\n")}\n`;
        }
        
        return { text: response };
      } catch (err) {
        return { text: `Error fetching risk metrics: ${err}` };
      }
    }
    return { text: "Clients not initialized yet." };
  }

  // =========================================================================
  // ANALYSIS QUERIES
  // =========================================================================
  
  if (lowerQuestion.includes("analyze") || lowerQuestion.includes("signal") || lowerQuestion.includes("setup")) {
    // Extract symbol from question
    const symbolMatch = question.match(/(BTC|ETH|SOL|BNB|EURUSD|GBPUSD|XAUUSD|US30|GER40)\/?(USDT|USD)?/i);
    const timeframeMatch = question.match(/(15m|1h|4h|M15|H1|H4)/i);
    
    if (symbolMatch && clients) {
      const symbol = symbolMatch[0].toUpperCase();
      const timeframe = timeframeMatch ? timeframeMatch[0] : "15m";
      const isCrypto = symbol.includes("USDT") || ["BTC", "ETH", "SOL", "BNB"].includes(symbol.replace("/USDT", ""));
      
      try {
        if (isCrypto) {
          const analysis = await clients.freqtrade.analyzePair(symbol, timeframe);
          let response = `🔍 **Analysis: ${symbol} (${timeframe})**\n\n`;
          response += `**Signal:** ${analysis.signal.toUpperCase()} (${(analysis.confidence * 100).toFixed(1)}%)\n`;
          response += `**Exchange:** Crypto (Freqtrade)\n`;
          
          if (analysis.indicators) {
            response += `\n**Indicators:**\n`;
            for (const [key, value] of Object.entries(analysis.indicators)) {
              response += `  ${key}: ${typeof value === "number" ? value.toFixed(4) : value}\n`;
            }
          }
          
          if (analysis.freqai_prediction !== null) {
            response += `\n**FreqAI Prediction:** ${analysis.freqai_prediction.toFixed(6)}\n`;
            response += `**FreqAI Signal:** ${analysis.freqai_signal?.toFixed(4)}\n`;
          }
          
          return { text: response };
        } else {
          const signals = await clients.aiomql.getStrategySignals([symbol], [timeframe]);
          const key = `${symbol}_${timeframe}`;
          const signal = signals[key];
          
          let response = `🔍 **Analysis: ${symbol} (${timeframe})**\n\n`;
          if (signal) {
            response += `**Signal:** ${signal.signal.toUpperCase()} (${(signal.confidence * 100).toFixed(1)}%)\n`;
            response += `**Exchange:** Forex (aiomql)\n`;
          } else {
            response += `**Signal:** No data available\n`;
          }
          
          return { text: response };
        }
      } catch (err) {
        return { text: `Error analyzing ${symbol}: ${err}` };
      }
    }
    
    return { text: "Please specify a symbol (e.g., BTC/USDT, EURUSD) and optionally a timeframe." };
  }

  // =========================================================================
  // STRATEGY QUERIES
  // =========================================================================
  
  if (lowerQuestion.includes("strategy") || lowerQuestion.includes("why")) {
    let response = "🧠 **Strategy Logic:**\n\n";
    response += "**₿ Crypto (FreqAIHybridStrategy):**\n";
    response += "  - EMA Trend Alignment (9/21/50)\n";
    response += "  - RSI Filter (< 70 long, > 30 short)\n";
    response += "  - MACD Confirmation\n";
    response += "  - ADX Trend Strength (> 20)\n";
    response += "  - Volume Confirmation\n";
    response += "  - FreqAI ML Prediction (LightGBM)\n";
    response += "  - ATR-based SL/TP\n\n";
    
    response += "**💱 Forex Strategies:**\n";
    response += "  - **TrendFollow:** EMA Crossover + ADX + RSI\n";
    response += "  - **Breakout:** Donchian Channel + Volume\n";
    response += "  - **MeanReversion:** Bollinger Bands + RSI + VWAP\n\n";
    
    response += "**Risk Management:**\n";
    response += "  - Unified Portfolio Risk (10% total, 7% crypto, 5% forex)\n";
    response += "  - Daily Drawdown Limit: 3%\n";
    response += "  - Max Drawdown Limit: 8%\n";
    response += "  - Correlation Filter (max 0.7)\n";
    response += "  - Kelly/Volatility Position Sizing\n";
    
    return { text: response };
  }

  // =========================================================================
  // HELP / STATUS
  // =========================================================================
  
  if (lowerQuestion.includes("help") || lowerQuestion.includes("status") || lowerQuestion.includes("what can")) {
    let response = "🤖 **Trading Harness Commands:**\n\n";
    response += "**Position Queries:**\n";
    response += "  - \"Show my positions\" / \"What trades are open?\"\n";
    response += "  - \"What's my PnL?\" / \"How am I doing?\"\n\n";
    response += "**Analysis:**\n";
    response += "  - \"Analyze BTC/USDT 1h\" / \"Signal for EURUSD H4\"\n";
    response += "  - \"What's the setup for SOL?\"\n\n";
    response += "**Risk:**\n";
    response += "  - \"What's my risk?\" / \"Drawdown status\"\n";
    response += "  - \"Am I over exposed?\"\n\n";
    response += "**Strategy:**\n";
    response += "  - \"Why did you buy BTC?\" / \"Explain the strategy\"\n\n";
    response += "**System:**\n";
    response += "  - \"System status\" / \"Health check\"\n";
    
    return { text: response };
  }

  // =========================================================================
  // DEFAULT RESPONSE
  // =========================================================================
  
  return {
    text: `I'm not sure how to answer: "${question}"\n\nTry asking:\n- "Show my positions"\n- "What's my PnL?"\n- "Analyze BTC/USDT 1h"\n- "What's my risk?"\n- "Explain the strategy"\n- "System status"`,
  };
}