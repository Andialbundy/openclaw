"""
Breakout Strategy — aiomql / MT5
Donchian Channel Breakout + Volume Confirmation.
Buy: Price > Donchian Upper + Volume > avg
Sell: Price < Donchian Lower + Volume > avg
"""

from aiomql import Strategy
import pandas_ta as ta


class BreakoutStrategy(Strategy):
    name = "Breakout"
    timeframe = "H1"
    symbols = ["EURUSD", "GBPUSD", "XAUUSD", "US30", "GER40"]

    def __init__(self, symbol: str, timeframe: str = "H1", **kwargs):
        super().__init__(symbol=symbol, timeframe=timeframe, **kwargs)
        self.donchian_period = 20
        self.volume_ma_period = 20
        self.volume_multiplier = 1.5

    def calculate_indicators(self, data):
        df = data.copy()
        df["donchian_high"] = ta.highest(df["high"], length=self.donchian_period)
        df["donchian_low"] = ta.lowest(df["low"], length=self.donchian_period)
        df["volume_ma"] = ta.sma(df["volume"], length=self.volume_ma_period)
        return df

    def generate_signal(self, data):
        if len(data) < self.donchian_period + 5:
            return "hold", 0.0, {}

        last = data.iloc[-1]
        prev = data.iloc[-2]

        high = last["high"]
        low = last["low"]
        close = last["close"]
        volume = last["volume"]
        volume_ma = last["volume_ma"]

        donchian_high = last["donchian_high"]
        donchian_low = last["donchian_low"]

        volume_confirmed = volume > volume_ma * self.volume_multiplier if volume_ma else True

        if close > donchian_high and prev["close"] <= prev["donchian_high"] and volume_confirmed:
            confidence = 0.80
            return "buy", confidence, {
                "donchian_high": float(donchian_high),
                "donchian_low": float(donchian_low),
                "volume": float(volume),
                "volume_ma": float(volume_ma),
            }

        if close < donchian_low and prev["close"] >= prev["donchian_low"] and volume_confirmed:
            confidence = 0.80
            return "sell", confidence, {
                "donchian_high": float(donchian_high),
                "donchian_low": float(donchian_low),
                "volume": float(volume),
                "volume_ma": float(volume_ma),
            }

        return "hold", 0.0, {}
