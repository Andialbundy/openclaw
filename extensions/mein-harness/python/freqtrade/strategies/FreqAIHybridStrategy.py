"""
FreqAI Hybrid Strategy for OpenClaw Trading Harness

Combines:
- Classical Technical Indicators (EMA, RSI, MACD, Bollinger Bands, ATR)
- FreqAI ML Predictions (LightGBM Regression for price direction)
- Dynamic Risk Management (ATR-based SL/TP, Kelly Sizing)
- LLM-Configurable Parameters (via config updates)

Designed to be controlled by OpenClaw Harness via Freqtrade REST API.
"""

from freqtrade.strategy import IStrategy, merge_informative_pair
from freqtrade.strategy.interface import IntParameter, DecimalParameter, CategoricalParameter
from pandas import DataFrame, Series
import talib.abstract as ta
import freqtrade.vendor.qtpylib.indicators as qtpylib
import numpy as np
from typing import Dict, List, Optional
from datetime import datetime, timezone


class FreqAIHybridStrategy(IStrategy):
    """
    Hybrid Strategy: Classical Indicators + FreqAI ML
    
    Entry Logic:
    - Long:  EMA Trend Up + RSI < 70 + MACD Bullish + FreqAI Prediction > Threshold
    - Short: EMA Trend Down + RSI > 30 + MACD Bearish + FreqAI Prediction < -Threshold
    
    Exit Logic:
    - Stop Loss: ATR-based (configurable multiplier)
    - Take Profit: ATR-based (configurable multiplier) or Trailing
    - FreqAI Reversal Signal
    - Time-based: Max hold time
    """

    # Strategy Interface Version
    INTERFACE_VERSION = 3

    # Can this strategy go short?
    can_short: bool = True

    # Minimal ROI - disabled, we use dynamic exits
    minimal_roi: Dict[str, float] = {}

    # Stoploss - disabled, we use custom stoploss
    stoploss: float = -0.99

    # Trailing stop
    trailing_stop: bool = False
    trailing_stop_positive: float = 0.01
    trailing_stop_positive_offset: float = 0.02
    trailing_only_offset_is_reached: bool = True

    # Timeframe
    timeframe: str = "15m"
    informative_timeframe: str = "1h"

    # Process only new candles
    process_only_new_candles: bool = True

    # Startup candles needed
    startup_candle_count: int = 200

    # Order types
    order_types: Dict = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": True,
        "stoploss_on_exchange_interval": 60,
        "stoploss_on_exchange_market_ratio": 0.99,
    }

    # =========================================================================
    # HYPEROPT PARAMETERS (Configurable via OpenClaw Harness)
    # =========================================================================

    # EMA Periods
    ema_short_period = IntParameter(8, 21, default=9, space="buy", optimize=True)
    ema_medium_period = IntParameter(20, 50, default=21, space="buy", optimize=True)
    ema_long_period = IntParameter(50, 200, default=50, space="buy", optimize=True)

    # RSI
    rsi_period = IntParameter(7, 21, default=14, space="buy", optimize=True)
    rsi_overbought = IntParameter(65, 85, default=70, space="sell", optimize=True)
    rsi_oversold = IntParameter(15, 35, default=30, space="buy", optimize=True)

    # MACD
    macd_fast = IntParameter(8, 16, default=12, space="buy", optimize=True)
    macd_slow = IntParameter(20, 30, default=26, space="buy", optimize=True)
    macd_signal = IntParameter(7, 12, default=9, space="buy", optimize=True)

    # Bollinger Bands
    bb_period = IntParameter(15, 25, default=20, space="buy", optimize=True)
    bb_std = DecimalParameter(1.5, 3.0, default=2.0, space="buy", optimize=True)

    # ATR for SL/TP
    atr_period = IntParameter(10, 20, default=14, space="sell", optimize=True)
    atr_sl_mult = DecimalParameter(1.0, 3.0, default=1.5, space="sell", optimize=True)
    atr_tp_mult = DecimalParameter(2.0, 5.0, default=3.0, space="sell", optimize=True)

    # FreqAI Threshold
    freqai_threshold = DecimalParameter(0.001, 0.01, default=0.003, space="buy", optimize=True)
    freqai_weight = DecimalParameter(0.3, 0.8, default=0.5, space="buy", optimize=True)

    # Volume Filter
    volume_factor = DecimalParameter(1.0, 3.0, default=1.5, space="buy", optimize=True)

    # Trend Filter (ADX)
    adx_period = IntParameter(10, 20, default=14, space="buy", optimize=True)
    adx_threshold = IntParameter(15, 30, default=20, space="buy", optimize=True)

    # Max Hold Time (candles)
    max_hold_candles = IntParameter(24, 168, default=48, space="sell", optimize=True)

    # =========================================================================
    # FREQAI CONFIGURATION
    # =========================================================================

    freqai_info: Dict = {
        "identifier": "freqai_lightgbm",
        "feature_parameters": {
            "include_timeframes": ["5m", "15m", "1h", "4h"],
            "include_corr_pairlist": ["BTC/USDT:USDT", "ETH/USDT:USDT"],
            "label_period_candles": 24,
            "include_shifted_candles": 2,
            "DI_threshold": 0.015,
            "principal_component_analysis": True,
            "use_SVM_to_remove_outliers": True,
            "n_jobs": -1,
        },
        "model_training_parameters": {
            "n_estimators": 800,
            "max_depth": 8,
            "learning_rate": 0.03,
            "subsample": 0.8,
            "colsample_bytree": 0.8,
            "min_child_weight": 1,
            "random_state": 42,
            "n_jobs": -1,
            "early_stopping_rounds": 50,
        },
        "data_split_parameters": {
            "test_size": 0.3,
            "shuffle": False,
        },
        "label_period_candles": 24,
        "fit_live_predictions_candles": 100,
        "train_period_days": 60,
        "backtest_period_days": 7,
        "retrain_interval_days": 1,
        "min_train_data": 1000,
        "continue_training": True,
    }

    # =========================================================================
    # INDICATORS
    # =========================================================================

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        """Populate all indicators needed for strategy"""

        # ----- Classical Indicators -----

        # EMAs
        dataframe["ema_short"] = ta.EMA(dataframe, timeperiod=self.ema_short_period.value)
        dataframe["ema_medium"] = ta.EMA(dataframe, timeperiod=self.ema_medium_period.value)
        dataframe["ema_long"] = ta.EMA(dataframe, timeperiod=self.ema_long_period.value)

        # EMA Trend
        dataframe["ema_trend_up"] = (dataframe["ema_short"] > dataframe["ema_medium"]) & \
                                     (dataframe["ema_medium"] > dataframe["ema_long"])
        dataframe["ema_trend_down"] = (dataframe["ema_short"] < dataframe["ema_medium"]) & \
                                       (dataframe["ema_medium"] < dataframe["ema_long"])

        # RSI
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=self.rsi_period.value)

        # MACD
        macd = ta.MACD(
            dataframe,
            fastperiod=self.macd_fast.value,
            slowperiod=self.macd_slow.value,
            signalperiod=self.macd_signal.value
        )
        dataframe["macd"] = macd["macd"]
        dataframe["macd_signal"] = macd["macdsignal"]
        dataframe["macd_hist"] = macd["macdhist"]
        dataframe["macd_bullish"] = dataframe["macd"] > dataframe["macd_signal"]
        dataframe["macd_bearish"] = dataframe["macd"] < dataframe["macd_signal"]

        # Bollinger Bands
        bb = ta.BBANDS(
            dataframe,
            timeperiod=self.bb_period.value,
            nbdevup=self.bb_std.value,
            nbdevdn=self.bb_std.value
        )
        dataframe["bb_upper"] = bb["upperband"]
        dataframe["bb_middle"] = bb["middleband"]
        dataframe["bb_lower"] = bb["lowerband"]
        dataframe["bb_width"] = (dataframe["bb_upper"] - dataframe["bb_lower"]) / dataframe["bb_middle"]
        dataframe["bb_position"] = (dataframe["close"] - dataframe["bb_lower"]) / \
                                    (dataframe["bb_upper"] - dataframe["bb_lower"])

        # ATR
        dataframe["atr"] = ta.ATR(dataframe, timeperiod=self.atr_period.value)
        dataframe["atr_pct"] = dataframe["atr"] / dataframe["close"]

        # ADX (Trend Strength)
        dataframe["adx"] = ta.ADX(dataframe, timeperiod=self.adx_period.value)
        dataframe["plus_di"] = ta.PLUS_DI(dataframe, timeperiod=self.adx_period.value)
        dataframe["minus_di"] = ta.MINUS_DI(dataframe, timeperiod=self.adx_period.value)

        # Volume
        dataframe["volume_ma"] = ta.SMA(dataframe["volume"], timeperiod=20)
        dataframe["volume_ratio"] = dataframe["volume"] / dataframe["volume_ma"]

        # VWAP
        dataframe["vwap"] = qtpylib.vwap(dataframe)

        # Price Position relative to VWAP
        dataframe["price_vwap_ratio"] = dataframe["close"] / dataframe["vwap"]

        # Momentum
        dataframe["mom"] = ta.MOM(dataframe, timeperiod=10)
        dataframe["roc"] = ta.ROC(dataframe, timeperiod=10)

        # ----- Informative Timeframe (1h) -----
        if self.dp:
            informative = self.dp.get_pair_dataframe(
                pair=metadata["pair"],
                timeframe=self.informative_timeframe
            )
            informative["ema_200_1h"] = ta.EMA(informative, timeperiod=200)
            informative["ema_50_1h"] = ta.EMA(informative, timeperiod=50)
            informative["rsi_1h"] = ta.RSI(informative, timeperiod=14)
            informative["trend_1h_up"] = informative["ema_50_1h"] > informative["ema_200_1h"]

            dataframe = merge_informative_pair(
                dataframe, informative, self.timeframe, self.informative_timeframe, ffill=True
            )

        # ----- FreqAI Predictions (if enabled) -----
        if self.freqai_info.get("enabled", False):
            # FreqAI adds columns automatically:
            # - `&-s_predict` (prediction for next candle)
            # - `&-s_signal` (directional signal)
            # - `do_predict` (whether prediction is available)
            pass

        return dataframe

    # =========================================================================
    # ENTRY LOGIC
    # =========================================================================

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        """Long Entry Conditions"""

        conditions_long = []

        # 1. Trend Filter (1h)
        if "trend_1h_up" in dataframe.columns:
            conditions_long.append(dataframe["trend_1h_up"] == True)

        # 2. EMA Trend Alignment
        conditions_long.append(dataframe["ema_trend_up"] == True)

        # 3. RSI Not Overbought
        conditions_long.append(dataframe["rsi"] < self.rsi_overbought.value)

        # 4. MACD Bullish
        conditions_long.append(dataframe["macd_bullish"] == True)

        # 5. ADX Trend Strength
        conditions_long.append(dataframe["adx"] > self.adx_threshold.value)
        conditions_long.append(dataframe["plus_di"] > dataframe["minus_di"])

        # 6. Price above VWAP
        conditions_long.append(dataframe["price_vwap_ratio"] > 1.0)

        # 7. Volume Confirmation
        conditions_long.append(dataframe["volume_ratio"] > self.volume_factor.value)

        # 8. FreqAI Prediction (if available and weighted)
        if self.freqai_info.get("enabled", False) and "&-s_predict" in dataframe.columns:
            freqai_weight = self.freqai_weight.value
            conditions_long.append(
                (dataframe["&-s_predict"] > self.freqai_threshold.value) |
                (freqai_weight < 0.4)  # If low weight, ignore FreqAI
            )

        # Combine all conditions
        if conditions_long:
            dataframe.loc[
                np.all(np.vstack([c.values for c in conditions_long]), axis=0),
                "enter_long"
            ] = 1

        # ----- Short Entry Conditions -----
        conditions_short = []

        if "trend_1h_up" in dataframe.columns:
            conditions_short.append(dataframe["trend_1h_up"] == False)

        conditions_short.append(dataframe["ema_trend_down"] == True)
        conditions_short.append(dataframe["rsi"] > self.rsi_oversold.value)
        conditions_short.append(dataframe["macd_bearish"] == True)
        conditions_short.append(dataframe["adx"] > self.adx_threshold.value)
        conditions_short.append(dataframe["minus_di"] > dataframe["plus_di"])
        conditions_short.append(dataframe["price_vwap_ratio"] < 1.0)
        conditions_short.append(dataframe["volume_ratio"] > self.volume_factor.value)

        if self.freqai_info.get("enabled", False) and "&-s_predict" in dataframe.columns:
            freqai_weight = self.freqai_weight.value
            conditions_short.append(
                (dataframe["&-s_predict"] < -self.freqai_threshold.value) |
                (freqai_weight < 0.4)
            )

        if conditions_short:
            dataframe.loc[
                np.all(np.vstack([c.values for c in conditions_short]), axis=0),
                "enter_short"
            ] = 1

        return dataframe

    # =========================================================================
    # EXIT LOGIC
    # =========================================================================

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        """Exit Conditions"""

        # ----- Long Exits -----
        conditions_exit_long = []

        # 1. FreqAI Reversal Signal
        if self.freqai_info.get("enabled", False) and "&-s_predict" in dataframe.columns:
            conditions_exit_long.append(dataframe["&-s_predict"] < -self.freqai_threshold.value)

        # 2. Trend Breakdown
        conditions_exit_long.append(dataframe["ema_trend_up"] == False)

        # 3. MACD Bearish Cross
        conditions_exit_long.append(dataframe["macd_bearish"] == True)

        # 4. RSI Overbought
        conditions_exit_long.append(dataframe["rsi"] > self.rsi_overbought.value)

        # 5. Price below VWAP
        conditions_exit_long.append(dataframe["price_vwap_ratio"] < 0.995)

        if conditions_exit_long:
            dataframe.loc[
                np.any(np.vstack([c.values for c in conditions_exit_long]), axis=0),
                "exit_long"
            ] = 1

        # ----- Short Exits -----
        conditions_exit_short = []

        if self.freqai_info.get("enabled", False) and "&-s_predict" in dataframe.columns:
            conditions_exit_short.append(dataframe["&-s_predict"] > self.freqai_threshold.value)

        conditions_exit_short.append(dataframe["ema_trend_down"] == False)
        conditions_exit_short.append(dataframe["macd_bullish"] == True)
        conditions_exit_short.append(dataframe["rsi"] < self.rsi_oversold.value)
        conditions_exit_short.append(dataframe["price_vwap_ratio"] > 1.005)

        if conditions_exit_short:
            dataframe.loc[
                np.any(np.vstack([c.values for c in conditions_exit_short]), axis=0),
                "exit_short"
            ] = 1

        return dataframe

    # =========================================================================
    # CUSTOM STOPLOSS (ATR-based)
    # =========================================================================

    def custom_stoploss(self, pair: str, trade: 'Trade', current_time: datetime,
                        current_rate: float, current_profit: float, **kwargs) -> float:
        """
        Dynamic ATR-based Stoploss
        Returns stoploss as negative ratio (e.g., -0.02 = 2% below entry)
        """
        dataframe, _ = self.dp.get_analyzed_dataframe(pair, self.timeframe)
        if len(dataframe) == 0:
            return self.stoploss

        last_candle = dataframe.iloc[-1]
        atr = last_candle.get("atr", 0)
        if atr <= 0:
            return self.stoploss

        entry_rate = trade.open_rate
        atr_sl = atr * self.atr_sl_mult.value

        if trade.is_short:
            # Short: SL above entry
            sl_price = entry_rate + atr_sl
            sl_ratio = (sl_price - entry_rate) / entry_rate
        else:
            # Long: SL below entry
            sl_price = entry_rate - atr_sl
            sl_ratio = (sl_price - entry_rate) / entry_rate

        # Cap at max stoploss
        return max(sl_ratio, -0.10)  # Max 10% SL

    # =========================================================================
    # CUSTOM TAKE PROFIT (ATR-based + Trailing)
    # =========================================================================

    def custom_exit(self, pair: str, trade: 'Trade', current_time: datetime,
                    current_rate: float, current_profit: float, **kwargs) -> Optional[str]:
        """
        Custom Exit Logic:
        - Take Profit at ATR multiple
        - Trailing Stop after partial profit
        - Max Hold Time
        - FreqAI Reversal
        """
        dataframe, _ = self.dp.get_analyzed_dataframe(pair, self.timeframe)
        if len(dataframe) == 0:
            return None

        last_candle = dataframe.iloc[-1]
        atr = last_candle.get("atr", 0)
        entry_rate = trade.open_rate

        # 1. Max Hold Time
        hold_candles = (current_time - trade.open_date_utc).total_seconds() / (15 * 60)
        if hold_candles >= self.max_hold_candles.value:
            return "max_hold_time"

        # 2. ATR-based Take Profit
        if atr > 0:
            atr_tp = atr * self.atr_tp_mult.value
            if trade.is_short:
                tp_price = entry_rate - atr_tp
                if current_rate <= tp_price:
                    return "take_profit"
            else:
                tp_price = entry_rate + atr_tp
                if current_rate >= tp_price:
                    return "take_profit"

        # 3. FreqAI Reversal
        if self.freqai_info.get("enabled", False) and "&-s_predict" in dataframe.columns:
            prediction = last_candle.get("&-s_predict", 0)
            if trade.is_short and prediction > self.freqai_threshold.value:
                return "freqai_reversal"
            if not trade.is_short and prediction < -self.freqai_threshold.value:
                return "freqai_reversal"

        # 4. Trailing Stop Logic (handled by trailing_stop config)
        # But we can add custom trailing here if needed

        return None

    # =========================================================================
    # LEVERAGE (for Futures)
    # =========================================================================

    def leverage(self, pair: str, current_time: datetime, current_rate: float,
                 proposed_leverage: float, max_leverage: float, entry_tag: Optional[str],
                 side: str, **kwargs) -> float:
        """
        Dynamic Leverage based on Volatility (ATR)
        Higher volatility = Lower leverage
        """
        dataframe, _ = self.dp.get_analyzed_dataframe(pair, self.timeframe)
        if len(dataframe) == 0:
            return 10  # Default

        last_candle = dataframe.iloc[-1]
        atr_pct = last_candle.get("atr_pct", 0.02)

        # Inverse relationship: high ATR% -> low leverage
        if atr_pct > 0.05:  # >5% daily volatility
            return 3
        elif atr_pct > 0.03:
            return 5
        elif atr_pct > 0.02:
            return 10
        else:
            return min(20, max_leverage)

    # =========================================================================
    # POSITION SIZING (Kelly-inspired)
    # =========================================================================

    def custom_stake_amount(self, pair: str, current_time: datetime, current_rate: float,
                            proposed_stake: float, min_stake: Optional[float],
                            max_stake: float, leverage: float, entry_tag: Optional[str],
                            side: str, **kwargs) -> float:
        """
        Dynamic Stake Amount based on:
        - FreqAI Confidence (prediction magnitude)
        - Volatility (ATR)
        - Current Portfolio Exposure
        """
        dataframe, _ = self.dp.get_analyzed_dataframe(pair, self.timeframe)
        if len(dataframe) == 0:
            return proposed_stake

        last_candle = dataframe.iloc[-1]

        # Base stake
        stake = proposed_stake

        # Adjust by FreqAI Confidence
        if self.freqai_info.get("enabled", False) and "&-s_predict" in dataframe.columns:
            prediction = abs(last_candle.get("&-s_predict", 0))
            confidence_mult = min(1.5, max(0.5, 1 + prediction * 10))
            stake *= confidence_mult

        # Adjust by Volatility (lower stake in high vol)
        atr_pct = last_candle.get("atr_pct", 0.02)
        vol_mult = max(0.5, min(1.5, 0.02 / atr_pct))
        stake *= vol_mult

        # Cap at max_stake
        return min(stake, max_stake)

    # =========================================================================
    # UTILITY: Get Analysis Summary for OpenClaw Harness
    # =========================================================================

    def get_analysis_summary(self, pair: str) -> Dict:
        """
        Returns structured analysis for LLM consumption via Harness
        """
        dataframe, _ = self.dp.get_analyzed_dataframe(pair, self.timeframe)
        if len(dataframe) == 0:
            return {"error": "No data"}

        last = dataframe.iloc[-1]
        prev = dataframe.iloc[-2] if len(dataframe) > 1 else last

        return {
            "pair": pair,
            "timeframe": self.timeframe,
            "timestamp": int(last["date"].timestamp()) if "date" in last else None,
            "price": float(last["close"]),
            "trend": {
                "ema_short": float(last["ema_short"]),
                "ema_medium": float(last["ema_medium"]),
                "ema_long": float(last["ema_long"]),
                "trend_up": bool(last["ema_trend_up"]),
                "trend_down": bool(last["ema_trend_down"]),
            },
            "momentum": {
                "rsi": float(last["rsi"]),
                "macd": float(last["macd"]),
                "macd_signal": float(last["macd_signal"]),
                "macd_hist": float(last["macd_hist"]),
                "macd_bullish": bool(last["macd_bullish"]),
                "mom": float(last.get("mom", 0)),
                "roc": float(last.get("roc", 0)),
            },
            "volatility": {
                "atr": float(last["atr"]),
                "atr_pct": float(last["atr_pct"]),
                "bb_width": float(last["bb_width"]),
                "bb_position": float(last["bb_position"]),
            },
            "volume": {
                "volume": float(last["volume"]),
                "volume_ratio": float(last["volume_ratio"]),
            },
            "trend_strength": {
                "adx": float(last["adx"]),
                "plus_di": float(last["plus_di"]),
                "minus_di": float(last["minus_di"]),
            },
            "vwap": {
                "vwap": float(last["vwap"]),
                "price_vwap_ratio": float(last["price_vwap_ratio"]),
            },
            "freqai": {
                "enabled": self.freqai_info.get("enabled", False),
                "prediction": float(last.get("&-s_predict", 0)) if "&-s_predict" in last else None,
                "signal": float(last.get("&-s_signal", 0)) if "&-s_signal" in last else None,
                "threshold": float(self.freqai_threshold.value),
                "weight": float(self.freqai_weight.value),
            },
            "levels": {
                "sl_long": float(last["close"] - last["atr"] * self.atr_sl_mult.value),
                "tp_long": float(last["close"] + last["atr"] * self.atr_tp_mult.value),
                "sl_short": float(last["close"] + last["atr"] * self.atr_sl_mult.value),
                "tp_short": float(last["close"] - last["atr"] * self.atr_tp_mult.value),
            }
        }