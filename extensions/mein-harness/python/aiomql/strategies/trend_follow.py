"""
TrendFollow Strategy — aiomql / MT5
EMA Crossover + ADX Trend Strength + RSI Filter.
Buy: EMA9 > EMA21 + ADX > 20 + RSI < 70
Sell: EMA9 < EMA21 + ADX > 20 + RSI > 30
"""

from aiomql import Strategy
import pandas_ta as ta


class TrendFollowStrategy(Strategy):
    name = "TrendFollow"
    timeframe = "M15"
    symbols = ["EURUSD", "GBPUSD", "XAUUSD", "US30", "GER40"]

    def __init__(self, symbol: str, timeframe: str = "M15", **kwargs):
        super().__init__(symbol=symbol, timeframe=timeframe, **kwargs)
        self.fast_ema = 9
        self.slow_ema = 21
        self.adx_period = 14
        self.adx_threshold = 20.0
        self.rsi_period = 14
        self.rsi_buy_max = 70.0
        self.rsi_sell_min = 30.0

    def calculate_indicators(self, data):
        df = data.copy()
        df["ema_fast"] = ta.ema(df["close"], length=self.fast_ema)
        df["ema_slow"] = ta.ema(df["close"], length=self.slow_ema)
        df["adx"] = ta.adx(df["high"], df["low"], df["close"], length=self.adx_period)["ADX_14"]
        df["rsi"] = ta.rsi(df["close"], length=self.rsi_period)
        return df

    def generate_signal(self, data):
        if len(data) < max(self.slow_ema, self.adx_period) + 5:
            return "hold", 0.0, {}

        last = data.iloc[-1]
        ema_fast = last["ema_fast"]
        ema_slow = last["ema_slow"]
        adx = last["adx"]
        rsi = last["rsi"]

        bullish_trend = ema_fast > ema_slow
        bearish_trend = ema_fast < ema_slow
        strong_trend = adx > self.adx_threshold if adx is not None else False

        if bullish_trend and strong_trend and rsi < self.rsi_buy_max:
            confidence = 0.75
            return "buy", confidence, {
                "ema_fast": float(ema_fast),
                "ema_slow": float(ema_slow),
                "adx": float(adx),
                "rsi": float(rsi),
            }

        if bearish_trend and strong_trend and rsi > self.rsi_sell_min:
            confidence = 0.75
            return "sell", confidence, {
                "ema_fast": float(ema_fast),
                "ema_slow": float(ema_slow),
                "adx": float(adx),
                "rsi": float(rsi),
            }

        return "hold", 0.0, {}
