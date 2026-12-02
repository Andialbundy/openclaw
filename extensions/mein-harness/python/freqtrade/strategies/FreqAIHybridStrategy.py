"""
FreqAIHybridStrategy — OpenClaw mein-harness Phase 1

Kombiniert klassische Indikatoren (EMA-Trend, RSI-Filter, MACD-Bestätigung)
mit FreqAI ML Predictions (LightGBM). Das LLM im Harness kann Parameter zur
Runtime beeinflussen via Config-Update.

Alle Parameter sind über die Freqtrade Config überschreibbar.
"""

from freqtrade.strategy.interface import IStrategy
from freqtrade.strategy import stoploss_from_absolute
from pandas import DataFrame
import talib.abstract as ta
import freqtrade.vendor.qtpylib.indicators as qtpylib


class FreqAIHybridStrategy(IStrategy):
    """
    Hybrid: EMA Trend Alignment + RSI + MACD + FreqAI ML.
    """

    # Minimal ROI (Config-überschreibbar)
    minimal_roi = {
        "0": 0.05,
        "60": 0.02,
        "120": 0.01,
    }

    # Stoploss (Config-überschreibbar)
    stoploss = -0.05

    # Trailing stop
    trailing_stop = False

    # Startup candle count
    startup_candle_count: int = 200

    # Process only new candles
    process_only_new_candles = True

    # Can this strategy short?
    can_short = True

    # Timeframe
    timeframe = "15m"

    # Order types
    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "trailing_stop": "limit",
    }

    # Plot config
    plot_config = {
        "main_plot": {
            "ema9": {"color": "orange"},
            "ema21": {"color": "blue"},
            "ema50": {"color": "purple"},
        },
        "subplots": {
            "RSI": {
                "rsi": {"color": "cyan"},
            },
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
        # EMA Trend Alignment
        dataframe["ema9"] = ta.EMA(dataframe, timeperiod=9)
        dataframe["ema21"] = ta.EMA(dataframe, timeperiod=21)
        dataframe["ema50"] = ta.EMA(dataframe, timeperiod=50)

        # RSI Filter
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=14)

        # MACD Confirmation
        macd = ta.MACD(dataframe, fastperiod=12, slowperiod=26, signalperiod=9)
        dataframe["macd"] = macd["macd"]
        dataframe["macdsignal"] = macd["macdsignal"]
        dataframe["macdhist"] = macd["macdhist"]

        # ATR for SL/TP
        dataframe["atr"] = ta.ATR(dataframe, timeperiod=14)

        # Volume confirmation
        dataframe["volume_mean"] = ta.SMA(dataframe["volume"], timeperiod=20)

        # FreqAI predictions (populated by FreqAI engine if enabled)
        dataframe["freqai_prediction"] = dataframe.get("freqai_prediction", 0.0)
        dataframe["freqai_signal"] = dataframe.get("freqai_signal", 0.0)

        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        """
        Buy signal: EMA9 > EMA21 > EMA50 + RSI < 70 + MACD bullish + Volume > mean
        Sell signal: EMA9 < EMA21 < EMA50 + RSI > 30 + MACD bearish + Volume > mean
        """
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
        """
        Exit on opposite trend or RSI extreme.
        """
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
