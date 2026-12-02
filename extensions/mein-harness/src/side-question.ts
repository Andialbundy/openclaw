import type {
  AgentHarnessSideQuestionParams,
  AgentHarnessSideQuestionResult,
} from "openclaw/plugin-sdk/agent-harness-runtime";
import { getSharedMeinClient } from "./shared-client.js";

export async function runMeinSideQuestion(
  params: AgentHarnessSideQuestionParams
): Promise<AgentHarnessSideQuestionResult> {
  const client = getSharedMeinClient();
  const question = params.question.toLowerCase();

  const textResult = (text: string): AgentHarnessSideQuestionResult => ({ text });

  try {
    // Crypto-specific questions
    if (question.includes("btc") || question.includes("bitcoin")) {
      const marketData = await client.getMarketData("BTC/USDT:USDT", "15m", 100);
      const last = marketData.ohlcv[marketData.ohlcv.length - 1];
      const [, openStr, highStr, lowStr, closeStr] = last;
      const open = parseFloat(openStr);
      const high = parseFloat(highStr);
      const low = parseFloat(lowStr);
      const close = parseFloat(closeStr);
      const changeNum = ((close - open) / open * 100);
      const change = changeNum.toFixed(2);
      return textResult(
        `BTC/USDT: ${close} | 24h: ${changeNum > 0 ? "+" : ""}${change}% | Range: ${low}-${high}`
      );
    }

    if (question.includes("eth") || question.includes("ethereum")) {
      const marketData = await client.getMarketData("ETH/USDT:USDT", "15m", 100);
      const last = marketData.ohlcv[marketData.ohlcv.length - 1];
      const [, openStr, highStr, lowStr, closeStr] = last;
      const open = parseFloat(openStr);
      const high = parseFloat(highStr);
      const low = parseFloat(lowStr);
      const close = parseFloat(closeStr);
      const changeNum = ((close - open) / open * 100);
      const change = changeNum.toFixed(2);
      return textResult(
        `ETH/USDT: ${close} | 24h: ${changeNum > 0 ? "+" : ""}${change}% | Range: ${low}-${high}`
      );
    }

    // Portfolio questions
    if (question.includes("balance") || question.includes("portfolio") || question.includes("exposure")) {
      const balance = await client.getBalance();
      const usdt = balance.find((b) => b.currency === "USDT");
      const openTrades = await client.getTrades(true);
      const totalStake = openTrades.reduce((sum, t) => sum + t.stake_amount, 0);
      return textResult(
        `Portfolio: ${usdt?.total.toFixed(2) || 0} USDT total | ${openTrades.length} open trades | ${totalStake.toFixed(2)} USDT deployed | Free: ${(usdt?.free || 0).toFixed(2)} USDT`
      );
    }

    if (question.includes("trade") || question.includes("position")) {
      const openTrades = await client.getTrades(true);
      if (openTrades.length === 0) return textResult("No open trades");
      return textResult(
        openTrades.map(t =>
          `${t.pair} ${t.is_short ? "SHORT" : "LONG"} | Entry: ${t.open_rate} | Stake: ${t.stake_amount} | Lev: ${t.leverage}x | Tag: ${t.enter_tag || "none"}`
        ).join("\n")
      );
    }

    if (question.includes("profit") || question.includes("pnl")) {
      const perf = await client.getPerformance();
      const profit = await client.getProfit();
      return textResult(
        `PnL: Total: ${profit?.profit_closed_coin?.toFixed(2) || 0} USDT | Today: ${profit?.profit_day?.toFixed(2) || 0} | Week: ${profit?.profit_week?.toFixed(2) || 0} | Month: ${profit?.profit_month?.toFixed(2) || 0} | Win Rate: ${(perf?.winrate || 0).toFixed(1)}%`
      );
    }

    if (question.includes("risk") || question.includes("drawdown")) {
      const perf = await client.getPerformance();
      return textResult(
        `Risk Metrics: Win Rate: ${(perf?.winrate || 0).toFixed(1)}% | Profit Factor: ${(perf?.profit_factor || 0).toFixed(2)} | Max Drawdown: ${(perf?.max_drawdown || 0).toFixed(2)}% | Expectancy: ${(perf?.expectancy_ratio || 0).toFixed(2)}`
      );
    }

    if (question.includes("scan") || question.includes("opportunity") || question.includes("signal")) {
      const pairs = ["BTC/USDT:USDT", "ETH/USDT:USDT", "SOL/USDT:USDT", "BNB/USDT:USDT", "XRP/USDT:USDT", "ADA/USDT:USDT", "DOGE/USDT:USDT", "AVAX/USDT:USDT", "DOT/USDT:USDT"];
      const openTrades = await client.getTrades(true);
      const results = [];
      
      for (const pair of pairs) {
        if (openTrades.some(t => t.pair === pair)) continue;
        try {
          const md = await client.getMarketData(pair, "15m", 50);
          if (md.ohlcv.length > 0) {
            const last = md.ohlcv[md.ohlcv.length - 1];
            const [, openStr, highStr, lowStr, closeStr] = last;
            const open = parseFloat(openStr);
            const close = parseFloat(closeStr);
            const changeNum = ((close - open) / open * 100);
            const change = changeNum.toFixed(2);
            results.push(`${pair}: ${close} (${changeNum > 0 ? "+" : ""}${change}%)`);
          }
        } catch { /* ignore */ }
      }
      return textResult("Market Scan:\n" + results.join("\n"));
    }

    if (question.includes("status") || question.includes("health")) {
      const status = await client.getStatus();
      return textResult(`Bot: ${status.status} | State: ${status.state} | Uptime: ${status.uptime || "N/A"} | Version: ${status.version || "N/A"}`);
    }

    return textResult(
      `I'm not sure how to answer: "${params.question}"\n\nTry asking:\n- "Show my positions"\n- "What's my PnL?"\n- "Analyze BTC/USDT 1h"\n- "What's my risk?"\n- "System status"`
    );
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return textResult(`Error: ${errMsg}`);
  }
}