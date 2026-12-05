"""
HybridStrategy — OpenClaw mein-harness Phase 1

Klassische Indikatoren (EMA-Trend, RSI-Filter, MACD-Bestätigung, ATR für SL/TP).
Funktioniert ohne FreqAI ML — reines TA-Lib. Für Crypto (Spot + Futures) via Freqtrade.
"""

from freqtrade.strategy.interface import IStrategy
from freqtrade.strategy import stoploss_from_absolute
from pandas import DataFrame
import talib.abstract as ta


class HybridStrategy(IStrategy):
    """
    Hybrid: EMA Trend Alignment + RSI Filter + MACD Confirmation + ATR-based SL/TP.
    """

    minimal_roi = {
        "0": 0.05,
        "60": 0.02,
        "120": 0.01,
    }

    stoploss = -0.05
    trailing_stop = False
    startup_candle_count: int = 200
    process_only_new_candles = True
    can_short = True
    timeframe = "15m"

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": True,
        "stoploss_on_exchange_interval": 60,
        "stoploss_on_exchange_market_ratio": 0.99,
        "trailing_stop": "limit",
    }

    plot_config = {
        "main_plot": {
            "ema9": {"color": "orange"},
            "ema21": {"color": "blue"},
            "ema50": {"color": "purple"},
        },
        "subplots": {
            "RSI": {"rsi": {"color": "cyan"}},
            "MACD": {
                "macd": {"color": "green"},
                "macdsignal": {"color": "red"},
                "macdhist": {"color": "gray"},
            },
        },
    }

    def informative_pairs(self):
        return []

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["ema9"] = ta.EMA(dataframe, timeperiod=9)
        dataframe["ema21"] = ta.EMA(dataframe, timeperiod=21)
        dataframe["ema50"] = ta.EMA(dataframe, timeperiod=50)
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=14)
        macd = ta.MACD(dataframe, fastperiod=12, slowperiod=26, signalperiod=9)
        dataframe["macd"] = macd["macd"]
        dataframe["macdsignal"] = macd["macdsignal"]
        dataframe["macdhist"] = macd["macdhist"]
        dataframe["atr"] = ta.ATR(dataframe, timeperiod=14)
        dataframe["volume_mean"] = ta.SMA(dataframe["volume"], timeperiod=20)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        conditions_long = [
            (dataframe["ema9"] > dataframe["ema21"]),
            (dataframe["ema21"] > dataframe["ema50"]),
            (dataframe["rsi"] < 70),
            (dataframe["macd"] > dataframe["macdsignal"]),
            (dataframe["volume"] > dataframe["volume_mean"]),
        ]
        conditions_short = [
            (dataframe["ema9"] < dataframe["ema21"]),
            (dataframe["ema21"] < dataframe["ema50"]),
            (dataframe["rsi"] > 30),
            (dataframe["macd"] < dataframe["macdsignal"]),
            (dataframe["volume"] > dataframe["volume_mean"]),
        ]
        dataframe.loc[
            ta.reduce(lambda a, b: a & b, conditions_long),
            ["enter_long", "enter_tag"],
        ] = (1, "EMA_Trend_MACD")
        dataframe.loc[
            ta.reduce(lambda a, b: a & b, conditions_short),
            ["enter_short", "enter_tag"],
        ] = (1, "EMA_Trend_MACD_Short")
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        conditions_exit_long = [
            (dataframe["ema9"] < dataframe["ema21"]),
            (dataframe["rsi"] > 75),
        ]
        conditions_exit_short = [
            (dataframe["ema9"] > dataframe["ema21"]),
            (dataframe["rsi"] < 25),
        ]
        dataframe.loc[
            ta.reduce(lambda a, b: a | b, conditions_exit_long),
            ["exit_long", "exit_tag"],
        ] = (1, "Trend_Reverse_or_RSI_Extreme")
        dataframe.loc[
            ta.reduce(lambda a, b: a | b, conditions_exit_short),
            ["exit_short", "exit_tag"],
        ] = (1, "Trend_Reverse_or_RSI_Extreme")
        return dataframe
