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
      const [, open, high, low, close] = last;
      const changeNum = ((close - open) / open * 100);
      const change = changeNum.toFixed(2);
      return textResult(
        `BTC/USDT: ${close} | 24h: ${changeNum > 0 ? "+" : ""}${change}% | Range: ${low}-${high}`
      );
    }

    if (question.includes("eth") || question.includes("ethereum")) {
      const marketData = await client.getMarketData("ETH/USDT:USDT", "15m", 100);
      const last = marketData.ohlcv[marketData.ohlcv.length - 1];
      const [, open, high, low, close] = last;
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

    // Default help
    return textResult(
      `I'm not sure how to answer: "${params.question}"\n\nTry asking:\n- "Show my positions"\n- "What's my PnL?"\n- "Analyze BTC/USDT 1h"\n- "What's my risk?"\n- "System status"`
    );
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return textResult(`Error: ${errMsg}`);
  }
}
