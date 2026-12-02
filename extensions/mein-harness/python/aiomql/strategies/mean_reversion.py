"""
MeanReversion Strategy — aiomql / MT5
Bollinger Bands + RSI + VWAP.
Buy: Price < BB Lower + RSI < 30 + Price < VWAP
Sell: Price > BB Upper + RSI > 70 + Price > VWAP
"""

from aiomql import Strategy
import pandas_ta as ta


class MeanReversionStrategy(Strategy):
    name = "MeanReversion"
    timeframe = "M15"
    symbols = ["EURUSD", "GBPUSD", "XAUUSD", "US30", "GER40"]

    def __init__(self, symbol: str, timeframe: str = "M15", **kwargs):
        super().__init__(symbol=symbol, timeframe=timeframe, **kwargs)
        self.bb_period = 20
        self.bb_std = 2.0
        self.rsi_period = 14
        self.rsi_buy_max = 30.0
        self.rsi_sell_min = 70.0
        self.vwap_period = 20

    def calculate_indicators(self, data):
        df = data.copy()
        bb = ta.bbands(df["close"], length=self.bb_period, std=self.bb_std)
        df = df.join(bb)
        df["rsi"] = ta.rsi(df["close"], length=self.rsi_period)
        df["vwap"] = ta.vwap(df["high"], df["low"], df["close"], df["volume"])
        return df

    def generate_signal(self, data):
        if len(data) < self.bb_period + 5:
            return "hold", 0.0, {}

        last = data.iloc[-1]
        close = last["close"]

        bb_lower = last.get("BBL_20_2.0")
        bb_upper = last.get("BBU_20_2.0")
        rsi = last["rsi"]
        vwap = last["vwap"]

        if (
            bb_lower is not None
            and close < bb_lower
            and rsi is not None
            and rsi < self.rsi_buy_max
            and vwap is not None
            and close < vwap
        ):
            confidence = 0.75
            return "buy", confidence, {
                "bb_lower": float(bb_lower),
                "bb_upper": float(bb_upper) if bb_upper else 0.0,
                "rsi": float(rsi),
                "vwap": float(vwap),
            }

        if (
            bb_upper is not None
            and close > bb_upper
            and rsi is not None
            and rsi > self.rsi_sell_min
            and vwap is not None
            and close > vwap
        ):
            confidence = 0.75
            return "sell", confidence, {
                "bb_lower": float(bb_lower) if bb_lower else 0.0,
                "bb_upper": float(bb_upper),
                "rsi": float(rsi),
                "vwap": float(vwap),
            }

        return "hold", 0.0, {}
