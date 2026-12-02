"""
aiomql FastAPI Service for OpenClaw Trading Harness

Runs on Vault-Host (ml30-vault) where MetaTrader 5 Terminal is installed.
Exposes REST API for:
- Market Data (Rates, Ticks, Symbols)
- Account Info (Balance, Equity, Positions)
- Trade Execution (Orders, Positions)
- Strategy Management
- Backtesting

Communicates with OpenClaw Harness via HTTP.
"""

import os
import asyncio
from contextlib import asynccontextmanager
from typing import Dict, List, Optional, Any
from datetime import datetime, timezone, timedelta

from fastapi import FastAPI, HTTPException, BackgroundTasks, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import uvicorn

from aiomql import MetaTrader, Bot, Strategy, Session, Symbol, Order, Position
from aiomql.lib.config import Config
from aiomql.contrib.risk import RiskManager


# =============================================================================
# CONFIGURATION
# =============================================================================

class AiomqlConfig:
    """Configuration loaded from environment"""
    
    MT5_PATH: str = os.getenv("MT5_PATH", r"C:\Program Files\MetaTrader 5\terminal64.exe")
    MT5_LOGIN: int = int(os.getenv("MT5_LOGIN", "0"))
    MT5_PASSWORD: str = os.getenv("MT5_PASSWORD", "")
    MT5_SERVER: str = os.getenv("MT5_SERVER", "")
    MT5_TIMEOUT: int = int(os.getenv("MT5_TIMEOUT", "60000"))
    
    SYMBOLS: List[str] = os.getenv("SYMBOLS", "EURUSD,GBPUSD,XAUUSD,US30,GER40").split(",")
    TIMEFRAMES: List[str] = os.getenv("TIMEFRAMES", "M15,H1,H4").split(",")
    
    HOST: str = os.getenv("HOST", "0.0.0.0")
    PORT: int = int(os.getenv("PORT", "8082"))
    
    STRATEGIES: List[str] = os.getenv("STRATEGIES", "TrendFollow,Breakout,MeanReversion").split(",")
    
    # Risk
    MAX_RISK_PER_TRADE: float = float(os.getenv("MAX_RISK_PER_TRADE", "0.02"))
    MAX_DAILY_DRAWDOWN: float = float(os.getenv("MAX_DAILY_DRAWDOWN", "0.05"))
    MAX_POSITIONS: int = int(os.getenv("MAX_POSITIONS", "10"))
    
    # Backtest
    BACKTEST_MODE: bool = os.getenv("BACKTEST_MODE", "false").lower() == "true"
    BACKTEST_START: str = os.getenv("BACKTEST_START", "2024-01-01")
    BACKTEST_END: str = os.getenv("BACKTEST_END", "2024-12-31")


config = AiomqlConfig()

# Global instances
mt5: Optional[MetaTrader] = None
bot: Optional[Bot] = None
strategies: Dict[str, Strategy] = {}
risk_manager: Optional[RiskManager] = None


# =============================================================================
# PYDANTIC MODELS
# =============================================================================

class SymbolInfo(BaseModel):
    name: str
    bid: float
    ask: float
    spread: int
    point: float
    digits: int
    trade_mode: int
    volume_min: float
    volume_max: float
    volume_step: float


class RateData(BaseModel):
    time: int
    open: float
    high: float
    low: float
    close: float
    tick_volume: int
    spread: int
    real_volume: int


class TickData(BaseModel):
    time: int
    bid: float
    ask: float
    last: float
    volume: int
    flags: int


class AccountInfo(BaseModel):
    login: int
    balance: float
    equity: float
    margin: float
    margin_free: float
    margin_level: float
    profit: float
    currency: str
    leverage: int


class PositionData(BaseModel):
    ticket: int
    symbol: str
    type: int  # 0=buy, 1=sell
    volume: float
    price_open: float
    price_current: float
    sl: float
    tp: float
    profit: float
    swap: float
    magic: int
    comment: str
    time_open: int
    time_update: int


class OrderRequest(BaseModel):
    symbol: str
    order_type: int  # 0=buy, 1=sell, 2=buy_limit, 3=sell_limit, 4=buy_stop, 5=sell_stop
    volume: float
    price: float = 0.0
    sl: float = 0.0
    tp: float = 0.0
    deviation: int = 10
    magic: int = 123456
    comment: str = "openclaw"
    type_filling: int = 1  # IOC
    type_time: int = 0  # GTC


class OrderResponse(BaseModel):
    success: bool
    ticket: Optional[int] = None
    order_id: Optional[int] = None
    volume: Optional[float] = None
    price: Optional[float] = None
    comment: str = ""
    error_code: Optional[int] = None
    error_description: str = ""


class StrategyConfig(BaseModel):
    name: str
    symbol: str
    timeframe: str
    parameters: Dict[str, Any] = {}
    enabled: bool = True


class StrategyStatus(BaseModel):
    name: str
    symbol: str
    timeframe: str
    running: bool
    positions: int
    last_signal: Optional[str] = None
    last_update: Optional[int] = None


class ScanRequest(BaseModel):
    symbols: Optional[List[str]] = None
    timeframes: Optional[List[str]] = None
    strategies: Optional[List[str]] = None


class ScanResult(BaseModel):
    symbol: str
    timeframe: str
    strategy: str
    signal: str  # "buy", "sell", "hold"
    confidence: float
    indicators: Dict[str, Any]
    timestamp: int


# =============================================================================
# STRATEGY IMPLEMENTATIONS
# =============================================================================

class TrendFollowStrategy(Strategy):
    """Trend Following: EMA Crossover + ADX + RSI Filter"""
    
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.ema_fast = kwargs.get("ema_fast", 9)
        self.ema_slow = kwargs.get("ema_slow", 21)
        self.ema_trend = kwargs.get("ema_trend", 50)
        self.adx_period = kwargs.get("adx_period", 14)
        self.adx_threshold = kwargs.get("adx_threshold", 20)
        self.rsi_period = kwargs.get("rsi_period", 14)
        self.rsi_overbought = kwargs.get("rsi_overbought", 70)
        self.rsi_oversold = kwargs.get("rsi_oversold", 30)
        self.atr_period = kwargs.get("atr_period", 14)
        self.atr_sl_mult = kwargs.get("atr_sl_mult", 1.5)
        self.atr_tp_mult = kwargs.get("atr_tp_mult", 3.0)

    async def on_tick(self):
        """Called on every tick - implement strategy logic here"""
        # Get current rates
        rates = await self.symbol.get_rates(self.timeframe, count=100)
        if rates is None or len(rates) < self.ema_slow:
            return

        # Calculate indicators
        close = rates["close"]
        ema_fast = close.ewm(span=self.ema_fast).mean()
        ema_slow = close.ewm(span=self.ema_slow).mean()
        ema_trend = close.ewm(span=self.ema_trend).mean()
        
        # ADX
        high = rates["high"]
        low = rates["low"]
        adx = self._calculate_adx(high, low, close, self.adx_period)
        
        # RSI
        rsi = self._calculate_rsi(close, self.rsi_period)
        
        # ATR
        atr = self._calculate_atr(high, low, close, self.atr_period)

        current_price = close.iloc[-1]
        current_ema_fast = ema_fast.iloc[-1]
        current_ema_slow = ema_slow.iloc[-1]
        current_ema_trend = ema_trend.iloc[-1]
        current_adx = adx.iloc[-1] if len(adx) > 0 else 0
        current_rsi = rsi.iloc[-1] if len(rsi) > 0 else 50
        current_atr = atr.iloc[-1] if len(atr) > 0 else 0

        # Trend Direction
        trend_up = current_ema_trend > current_ema_trend * 0.999  # Simplified
        
        # Signal Logic
        signal = "hold"
        confidence = 0.0
        
        # Long: EMA Fast > Slow, Trend Up, ADX > Threshold, RSI < Overbought
        if (current_ema_fast > current_ema_slow and 
            current_price > current_ema_trend and
            current_adx > self.adx_threshold and
            current_rsi < self.rsi_overbought):
            signal = "buy"
            confidence = min(1.0, (current_adx - self.adx_threshold) / 30 + 0.3)
        
        # Short: EMA Fast < Slow, Trend Down, ADX > Threshold, RSI > Oversold
        elif (current_ema_fast < current_ema_slow and 
              current_price < current_ema_trend and
              current_adx > self.adx_threshold and
              current_rsi > self.rsi_oversold):
            signal = "sell"
            confidence = min(1.0, (current_adx - self.adx_threshold) / 30 + 0.3)

        # Execute if signal and no existing position
        if signal != "hold":
            positions = await self.get_positions()
            symbol_positions = [p for p in positions if p.symbol == self.symbol.name]
            
            # Check if we already have position in this direction
            has_long = any(p.type == 0 for p in symbol_positions)
            has_short = any(p.type == 1 for p in symbol_positions)
            
            if signal == "buy" and not has_long:
                await self._open_position("buy", current_price, current_atr)
            elif signal == "sell" and not has_short:
                await self._open_position("sell", current_price, current_atr)

        self.last_signal = signal
        self.last_update = int(datetime.now(timezone.utc).timestamp())

    async def _open_position(self, direction: str, price: float, atr: float):
        """Open position with ATR-based SL/TP"""
        if atr <= 0:
            return
            
        volume = await self._calculate_volume(price, atr)
        if volume <= 0:
            return

        if direction == "buy":
            sl = price - atr * self.atr_sl_mult
            tp = price + atr * self.atr_tp_mult
            order_type = 0  # Buy
        else:
            sl = price + atr * self.atr_sl_mult
            tp = price - atr * self.atr_tp_mult
            order_type = 1  # Sell

        request = {
            "action": 1,  # TRADE_ACTION_DEAL
            "symbol": self.symbol.name,
            "volume": volume,
            "type": order_type,
            "price": price,
            "sl": sl,
            "tp": tp,
            "deviation": 10,
            "magic": 123456,
            "comment": f"TrendFollow_{direction}",
            "type_filling": 1,
            "type_time": 0,
        }
        
        await self.mt5.order_send(request)

    async def _calculate_volume(self, price: float, atr: float) -> float:
        """Calculate position size based on risk"""
        account = await self.mt5.account_info()
        if not account:
            return 0.01
            
        risk_amount = account.equity * config.MAX_RISK_PER_TRADE
        sl_distance = atr * self.atr_sl_mult
        
        if sl_distance <= 0:
            return 0.01
            
        # Get symbol info for point value
        symbol_info = await self.symbol.info()
        if not symbol_info:
            return 0.01
            
        # Simplified volume calculation
        point_value = symbol_info.trade_tick_value
        volume = risk_amount / (sl_distance * point_value)
        
        # Round to symbol step
        step = symbol_info.volume_step
        volume = round(volume / step) * step
        
        return max(symbol_info.volume_min, min(volume, symbol_info.volume_max))

    def _calculate_adx(self, high, low, close, period):
        """Calculate ADX"""
        plus_dm = high.diff()
        minus_dm = low.diff()
        plus_dm[plus_dm < 0] = 0
        minus_dm[minus_dm > 0] = 0
        minus_dm = minus_dm.abs()
        
        tr1 = high - low
        tr2 = (high - close.shift()).abs()
        tr3 = (low - close.shift()).abs()
        tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
        
        atr = tr.ewm(alpha=1/period).mean()
        plus_di = 100 * (plus_dm.ewm(alpha=1/period).mean() / atr)
        minus_di = 100 * (minus_dm.ewm(alpha=1/period).mean() / atr)
        dx = 100 * (plus_di - minus_di).abs() / (plus_di + minus_di)
        adx = dx.ewm(alpha=1/period).mean()
        
        return adx

    def _calculate_rsi(self, close, period):
        """Calculate RSI"""
        delta = close.diff()
        gain = delta.where(delta > 0, 0)
        loss = -delta.where(delta < 0, 0)
        avg_gain = gain.ewm(alpha=1/period).mean()
        avg_loss = loss.ewm(alpha=1/period).mean()
        rs = avg_gain / avg_loss
        rsi = 100 - (100 / (1 + rs))
        return rsi

    def _calculate_atr(self, high, low, close, period):
        """Calculate ATR"""
        tr1 = high - low
        tr2 = (high - close.shift()).abs()
        tr3 = (low - close.shift()).abs()
        tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
        atr = tr.ewm(alpha=1/period).mean()
        return atr


class BreakoutStrategy(Strategy):
    """Breakout: Donchian Channel + Volume + Volatility Filter"""
    
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.channel_period = kwargs.get("channel_period", 20)
        self.volume_mult = kwargs.get("volume_mult", 1.5)
        self.atr_period = kwargs.get("atr_period", 14)
        self.atr_sl_mult = kwargs.get("atr_sl_mult", 1.0)
        self.atr_tp_mult = kwargs.get("atr_tp_mult", 2.5)

    async def on_tick(self):
        rates = await self.symbol.get_rates(self.timeframe, count=self.channel_period + 10)
        if rates is None or len(rates) < self.channel_period:
            return

        high = rates["high"]
        low = rates["low"]
        close = rates["close"]
        volume = rates["tick_volume"]

        # Donchian Channel
        upper = high.rolling(self.channel_period).max()
        lower = low.rolling(self.channel_period).min()
        middle = (upper + lower) / 2

        # Volume
        vol_ma = volume.rolling(20).mean()
        vol_ratio = volume / vol_ma

        # ATR
        atr = self._calculate_atr(high, low, close, self.atr_period)

        current_price = close.iloc[-1]
        current_upper = upper.iloc[-1]
        current_lower = lower.iloc[-1]
        current_vol_ratio = vol_ratio.iloc[-1]
        current_atr = atr.iloc[-1] if len(atr) > 0 else 0

        signal = "hold"
        confidence = 0.0

        # Long Breakout: Price > Upper Channel + High Volume
        if current_price > current_upper and current_vol_ratio > self.volume_mult:
            signal = "buy"
            confidence = min(1.0, (current_vol_ratio - self.volume_mult) + 0.4)

        # Short Breakdown: Price < Lower Channel + High Volume
        elif current_price < current_lower and current_vol_ratio > self.volume_mult:
            signal = "sell"
            confidence = min(1.0, (current_vol_ratio - self.volume_mult) + 0.4)

        if signal != "hold":
            positions = await self.get_positions()
            symbol_positions = [p for p in positions if p.symbol == self.symbol.name]
            has_long = any(p.type == 0 for p in symbol_positions)
            has_short = any(p.type == 1 for p in symbol_positions)

            if signal == "buy" and not has_long:
                await self._open_position("buy", current_price, current_atr)
            elif signal == "sell" and not has_short:
                await self._open_position("sell", current_price, current_atr)

        self.last_signal = signal
        self.last_update = int(datetime.now(timezone.utc).timestamp())

    async def _open_position(self, direction: str, price: float, atr: float):
        if atr <= 0:
            return
        volume = await self._calculate_volume(price, atr)
        if volume <= 0:
            return

        if direction == "buy":
            sl = price - atr * self.atr_sl_mult
            tp = price + atr * self.atr_tp_mult
            order_type = 0
        else:
            sl = price + atr * self.atr_sl_mult
            tp = price - atr * self.atr_tp_mult
            order_type = 1

        request = {
            "action": 1,
            "symbol": self.symbol.name,
            "volume": volume,
            "type": order_type,
            "price": price,
            "sl": sl,
            "tp": tp,
            "deviation": 10,
            "magic": 123456,
            "comment": f"Breakout_{direction}",
            "type_filling": 1,
            "type_time": 0,
        }
        await self.mt5.order_send(request)

    async def _calculate_volume(self, price: float, atr: float) -> float:
        account = await self.mt5.account_info()
        if not account:
            return 0.01
        risk_amount = account.equity * config.MAX_RISK_PER_TRADE
        sl_distance = atr * self.atr_sl_mult
        if sl_distance <= 0:
            return 0.01
        symbol_info = await self.symbol.info()
        if not symbol_info:
            return 0.01
        point_value = symbol_info.trade_tick_value
        volume = risk_amount / (sl_distance * point_value)
        step = symbol_info.volume_step
        volume = round(volume / step) * step
        return max(symbol_info.volume_min, min(volume, symbol_info.volume_max))

    def _calculate_atr(self, high, low, close, period):
        tr1 = high - low
        tr2 = (high - close.shift()).abs()
        tr3 = (low - close.shift()).abs()
        tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
        atr = tr.ewm(alpha=1/period).mean()
        return atr


class MeanReversionStrategy(Strategy):
    """Mean Reversion: Bollinger Bands + RSI + VWAP"""
    
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.bb_period = kwargs.get("bb_period", 20)
        self.bb_std = kwargs.get("bb_std", 2.0)
        self.rsi_period = kwargs.get("rsi_period", 14)
        self.rsi_oversold = kwargs.get("rsi_oversold", 30)
        self.rsi_overbought = kwargs.get("rsi_overbought", 70)
        self.atr_period = kwargs.get("atr_period", 14)
        self.atr_sl_mult = kwargs.get("atr_sl_mult", 1.0)
        self.atr_tp_mult = kwargs.get("atr_tp_mult", 2.0)

    async def on_tick(self):
        rates = await self.symbol.get_rates(self.timeframe, count=self.bb_period + 20)
        if rates is None or len(rates) < self.bb_period:
            return

        close = rates["close"]
        high = rates["high"]
        low = rates["low"]
        volume = rates["tick_volume"]

        # Bollinger Bands
        bb_middle = close.rolling(self.bb_period).mean()
        bb_std = close.rolling(self.bb_period).std()
        bb_upper = bb_middle + bb_std * self.bb_std
        bb_lower = bb_middle - bb_std * self.bb_std
        bb_position = (close - bb_lower) / (bb_upper - bb_lower)

        # RSI
        rsi = self._calculate_rsi(close, self.rsi_period)

        # VWAP
        vwap = (close * volume).rolling(self.bb_period).sum() / volume.rolling(self.bb_period).sum()

        # ATR
        atr = self._calculate_atr(high, low, close, self.atr_period)

        current_price = close.iloc[-1]
        current_bb_pos = bb_position.iloc[-1]
        current_rsi = rsi.iloc[-1] if len(rsi) > 0 else 50
        current_vwap = vwap.iloc[-1] if len(vwap) > 0 else current_price
        current_atr = atr.iloc[-1] if len(atr) > 0 else 0

        signal = "hold"
        confidence = 0.0

        # Long: Price at Lower BB + RSI Oversold + Price < VWAP
        if (current_bb_pos < 0.1 and 
            current_rsi < self.rsi_oversold and
            current_price < current_vwap):
            signal = "buy"
            confidence = min(1.0, (0.1 - current_bb_pos) * 5 + (self.rsi_oversold - current_rsi) / 30 * 0.5)

        # Short: Price at Upper BB + RSI Overbought + Price > VWAP
        elif (current_bb_pos > 0.9 and 
              current_rsi > self.rsi_overbought and
              current_price > current_vwap):
            signal = "sell"
            confidence = min(1.0, (current_bb_pos - 0.9) * 5 + (current_rsi - self.rsi_overbought) / 30 * 0.5)

        if signal != "hold":
            positions = await self.get_positions()
            symbol_positions = [p for p in positions if p.symbol == self.symbol.name]
            has_long = any(p.type == 0 for p in symbol_positions)
            has_short = any(p.type == 1 for p in symbol_positions)

            if signal == "buy" and not has_long:
                await self._open_position("buy", current_price, current_atr)
            elif signal == "sell" and not has_short:
                await self._open_position("sell", current_price, current_atr)

        self.last_signal = signal
        self.last_update = int(datetime.now(timezone.utc).timestamp())

    async def _open_position(self, direction: str, price: float, atr: float):
        if atr <= 0:
            return
        volume = await self._calculate_volume(price, atr)
        if volume <= 0:
            return

        if direction == "buy":
            sl = price - atr * self.atr_sl_mult
            tp = price + atr * self.atr_tp_mult
            order_type = 0
        else:
            sl = price + atr * self.atr_sl_mult
            tp = price - atr * self.atr_tp_mult
            order_type = 1

        request = {
            "action": 1,
            "symbol": self.symbol.name,
            "volume": volume,
            "type": order_type,
            "price": price,
            "sl": sl,
            "tp": tp,
            "deviation": 10,
            "magic": 123456,
            "comment": f"MeanRev_{direction}",
            "type_filling": 1,
            "type_time": 0,
        }
        await self.mt5.order_send(request)

    async def _calculate_volume(self, price: float, atr: float) -> float:
        account = await self.mt5.account_info()
        if not account:
            return 0.01
        risk_amount = account.equity * config.MAX_RISK_PER_TRADE
        sl_distance = atr * self.atr_sl_mult
        if sl_distance <= 0:
            return 0.01
        symbol_info = await self.symbol.info()
        if not symbol_info:
            return 0.01
        point_value = symbol_info.trade_tick_value
        volume = risk_amount / (sl_distance * point_value)
        step = symbol_info.volume_step
        volume = round(volume / step) * step
        return max(symbol_info.volume_min, min(volume, symbol_info.volume_max))

    def _calculate_rsi(self, close, period):
        delta = close.diff()
        gain = delta.where(delta > 0, 0)
        loss = -delta.where(delta < 0, 0)
        avg_gain = gain.ewm(alpha=1/period).mean()
        avg_loss = loss.ewm(alpha=1/period).mean()
        rs = avg_gain / avg_loss
        rsi = 100 - (100 / (1 + rs))
        return rsi

    def _calculate_atr(self, high, low, close, period):
        tr1 = high - low
        tr2 = (high - close.shift()).abs()
        tr3 = (low - close.shift()).abs()
        tr = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
        atr = tr.ewm(alpha=1/period).mean()
        return atr


# Import pandas for strategy calculations
import pandas as pd


# =============================================================================
# FASTAPI APPLICATION
# =============================================================================

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan - startup and shutdown"""
    global mt5, bot, strategies, risk_manager
    
    # Startup
    print(f"[aiomql] Starting service on {config.HOST}:{config.PORT}")
    print(f"[aiomql] MT5 Path: {config.MT5_PATH}")
    print(f"[aiomql] Symbols: {config.SYMBOLS}")
    print(f"[aiomql] Strategies: {config.STRATEGIES}")
    
    try:
        # Initialize MT5 connection
        mt5 = MetaTrader(
            path=config.MT5_PATH,
            login=config.MT5_LOGIN,
            password=config.MT5_PASSWORD,
            server=config.MT5_SERVER,
            timeout=config.MT5_TIMEOUT,
        )
        
        connected = await mt5.initialize()
        if not connected:
            raise RuntimeError("Failed to connect to MT5 Terminal")
        
        print(f"[aiomql] MT5 Connected: {mt5.account_info()}")
        
        # Initialize Symbols
        for symbol_name in config.SYMBOLS:
            symbol = Symbol(name=symbol_name, mt5=mt5)
            await symbol.initialize()
            print(f"[aiomql] Symbol initialized: {symbol_name}")
        
        # Initialize Risk Manager
        risk_manager = RiskManager(
            max_risk_per_trade=config.MAX_RISK_PER_TRADE,
            max_daily_drawdown=config.MAX_DAILY_DRAWDOWN,
            max_positions=config.MAX_POSITIONS,
        )
        
        # Initialize Strategies
        strategy_classes = {
            "TrendFollow": TrendFollowStrategy,
            "Breakout": BreakoutStrategy,
            "MeanReversion": MeanReversionStrategy,
        }
        
        for strategy_name in config.STRATEGIES:
            if strategy_name in strategy_classes:
                for symbol_name in config.SYMBOLS:
                    for timeframe in config.TIMEFRAMES:
                        key = f"{strategy_name}_{symbol_name}_{timeframe}"
                        symbol = Symbol(name=symbol_name, mt5=mt5)
                        await symbol.initialize()
                        
                        strategy = strategy_classes[strategy_name](
                            symbol=symbol,
                            timeframe=timeframe,
                            mt5=mt5,
                            config=Config(mode="live"),
                        )
                        strategies[key] = strategy
                        print(f"[aiomql] Strategy loaded: {key}")
        
        # Start Bot (manages strategy loops)
        bot = Bot(
            strategies=list(strategies.values()),
            mt5=mt5,
            config=Config(mode="live" if not config.BACKTEST_MODE else "backtest"),
        )
        
        # Run bot in background
        asyncio.create_task(bot.run())
        
        print("[aiomql] Service started successfully")
        
    except Exception as e:
        print(f"[aiomql] Startup error: {e}")
        raise
    
    yield
    
    # Shutdown
    print("[aiomql] Shutting down...")
    if bot:
        await bot.stop()
    if mt5:
        await mt5.shutdown()
    print("[aiomql] Shutdown complete")


app = FastAPI(
    title="aiomql Trading Service",
    description="REST API for MetaTrader 5 via aiomql",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =============================================================================
# HEALTH & STATUS
# =============================================================================

@app.get("/health")
async def health():
    """Health check endpoint"""
    return {
        "status": "healthy" if mt5 and mt5.connected else "unhealthy",
        "mt5_connected": mt5.connected if mt5 else False,
        "strategies_loaded": len(strategies),
        "timestamp": int(datetime.now(timezone.utc).timestamp()),
    }


@app.get("/status")
async def status():
    """Detailed status"""
    account = await mt5.account_info() if mt5 else None
    return {
        "mt5_connected": mt5.connected if mt5 else False,
        "account": account.__dict__ if account else None,
        "strategies": {
            name: {
                "symbol": s.symbol.name,
                "timeframe": s.timeframe,
                "running": True,
                "last_signal": getattr(s, "last_signal", None),
                "last_update": getattr(s, "last_update", None),
            }
            for name, s in strategies.items()
        },
        "timestamp": int(datetime.now(timezone.utc).timestamp()),
    }


# =============================================================================
# MARKET DATA
# =============================================================================

@app.get("/symbols", response_model=List[SymbolInfo])
async def get_symbols():
    """Get all configured symbols info"""
    result = []
    for symbol_name in config.SYMBOLS:
        symbol = Symbol(name=symbol_name, mt5=mt5)
        await symbol.initialize()
        info = await symbol.info()
        if info:
            result.append(SymbolInfo(**info.__dict__))
    return result


@app.get("/symbols/{symbol_name}", response_model=SymbolInfo)
async def get_symbol(symbol_name: str):
    """Get single symbol info"""
    symbol = Symbol(name=symbol_name, mt5=mt5)
    await symbol.initialize()
    info = await symbol.info()
    if not info:
        raise HTTPException(404, f"Symbol {symbol_name} not found")
    return SymbolInfo(**info.__dict__)


@app.get("/rates/{symbol_name}")
async def get_rates(
    symbol_name: str,
    timeframe: str = "M15",
    count: int = 100,
    start: Optional[int] = None,
    end: Optional[int] = None,
):
    """Get historical rates (OHLCV)"""
    symbol = Symbol(name=symbol_name, mt5=mt5)
    await symbol.initialize()
    
    rates = await symbol.get_rates(timeframe, count=count, start=start, end=end)
    if rates is None:
        raise HTTPException(404, f"No rates for {symbol_name} {timeframe}")
    
    return [
        RateData(
            time=int(r["time"].timestamp()) if hasattr(r["time"], "timestamp") else int(r["time"]),
            open=float(r["open"]),
            high=float(r["high"]),
            low=float(r["low"]),
            close=float(r["close"]),
            tick_volume=int(r["tick_volume"]),
            spread=int(r["spread"]),
            real_volume=int(r["real_volume"]),
        )
        for _, r in rates.iterrows()
    ]


@app.get("/ticks/{symbol_name}")
async def get_ticks(symbol_name: str, count: int = 100):
    """Get recent ticks"""
    symbol = Symbol(name=symbol_name, mt5=mt5)
    await symbol.initialize()
    
    ticks = await symbol.get_ticks(count=count)
    if ticks is None:
        raise HTTPException(404, f"No ticks for {symbol_name}")
    
    return [
        TickData(
            time=int(t["time"].timestamp()) if hasattr(t["time"], "timestamp") else int(t["time"]),
            bid=float(t["bid"]),
            ask=float(t["ask"]),
            last=float(t["last"]),
            volume=int(t["volume"]),
            flags=int(t["flags"]),
        )
        for _, t in ticks.iterrows()
    ]


# =============================================================================
# ACCOUNT & POSITIONS
# =============================================================================

@app.get("/account", response_model=AccountInfo)
async def get_account():
    """Get account info"""
    if not mt5:
        raise HTTPException(503, "MT5 not connected")
    account = await mt5.account_info()
    if not account:
        raise HTTPException(503, "Failed to get account info")
    return AccountInfo(**account.__dict__)


@app.get("/positions", response_model=List[PositionData])
async def get_positions(symbol: Optional[str] = None):
    """Get open positions"""
    if not mt5:
        raise HTTPException(503, "MT5 not connected")
    positions = await mt5.positions_get(symbol=symbol)
    if positions is None:
        return []
    return [
        PositionData(**p.__dict__) for p in positions
    ]


@app.get("/orders")
async def get_orders(symbol: Optional[str] = None):
    """Get pending orders"""
    if not mt5:
        raise HTTPException(503, "MT5 not connected")
    orders = await mt5.orders_get(symbol=symbol)
    if orders is None:
        return []
    return [o.__dict__ for o in orders]


# =============================================================================
# TRADE EXECUTION
# =============================================================================

@app.post("/order", response_model=OrderResponse)
async def send_order(request: OrderRequest):
    """Send trade order"""
    if not mt5:
        raise HTTPException(503, "MT5 not connected")
    
    order_dict = request.dict()
    result = await mt5.order_send(order_dict)
    
    if result is None:
        return OrderResponse(
            success=False,
            error_code=-1,
            error_description="Order send failed"
        )
    
    return OrderResponse(
        success=result.retcode == 0,
        ticket=result.order,
        order_id=result.order,
        volume=result.volume,
        price=result.price,
        comment=result.comment,
        error_code=result.retcode if result.retcode != 0 else None,
        error_description=result.comment if result.retcode != 0 else "",
    )


@app.post("/position/{ticket}/close")
async def close_position(ticket: int, volume: Optional[float] = None):
    """Close position by ticket"""
    if not mt5:
        raise HTTPException(503, "MT5 not connected")
    
    positions = await mt5.positions_get()
    position = next((p for p in positions if p.ticket == ticket), None)
    if not position:
        raise HTTPException(404, f"Position {ticket} not found")
    
    close_volume = volume or position.volume
    order_type = 1 if position.type == 0 else 0  # Opposite type
    
    request = {
        "action": 1,
        "symbol": position.symbol,
        "volume": close_volume,
        "type": order_type,
        "position": ticket,
        "price": position.price_current,
        "deviation": 10,
        "magic": position.magic,
        "comment": "Close by OpenClaw",
        "type_filling": 1,
        "type_time": 0,
    }
    
    result = await mt5.order_send(request)
    return OrderResponse(
        success=result.retcode == 0 if result else False,
        ticket=result.order if result else None,
        error_code=result.retcode if result and result.retcode != 0 else None,
        error_description=result.comment if result and result.retcode != 0 else "",
    )


@app.post("/position/{ticket}/modify")
async def modify_position(ticket: int, sl: Optional[float] = None, tp: Optional[float] = None):
    """Modify position SL/TP"""
    if not mt5:
        raise HTTPException(503, "MT5 not connected")
    
    positions = await mt5.positions_get()
    position = next((p for p in positions if p.ticket == ticket), None)
    if not position:
        raise HTTPException(404, f"Position {ticket} not found")
    
    request = {
        "action": 2,  # TRADE_ACTION_SLTP
        "symbol": position.symbol,
        "position": ticket,
        "sl": sl if sl is not None else position.sl,
        "tp": tp if tp is not None else position.tp,
    }
    
    result = await mt5.order_send(request)
    return OrderResponse(
        success=result.retcode == 0 if result else False,
        error_code=result.retcode if result and result.retcode != 0 else None,
        error_description=result.comment if result and result.retcode != 0 else "",
    )


# =============================================================================
# STRATEGY MANAGEMENT
# =============================================================================

@app.get("/strategies", response_model=List[StrategyStatus])
async def list_strategies():
    """List all strategies and their status"""
    return [
        StrategyStatus(
            name=name.split("_")[0],
            symbol=name.split("_")[1],
            timeframe=name.split("_")[2],
            running=True,
            positions=0,  # Could query actual positions
            last_signal=getattr(s, "last_signal", None),
            last_update=getattr(s, "last_update", None),
        )
        for name, s in strategies.items()
    ]


@app.post("/scan", response_model=List[ScanResult])
async def scan_markets(request: ScanRequest):
    """Run strategy scan on symbols/timeframes"""
    results = []
    
    symbols = request.symbols or config.SYMBOLS
    timeframes = request.timeframes or config.TIMEFRAMES
    strategy_names = request.strategies or config.STRATEGIES
    
    for symbol_name in symbols:
        symbol = Symbol(name=symbol_name, mt5=mt5)
        await symbol.initialize()
        
        for timeframe in timeframes:
            for strategy_name in strategy_names:
                key = f"{strategy_name}_{symbol_name}_{timeframe}"
                strategy = strategies.get(key)
                
                if strategy:
                    # Get latest signal from strategy
                    signal = getattr(strategy, "last_signal", "hold")
                    indicators = {}
                    
                    # Get current rates for indicators
                    rates = await symbol.get_rates(timeframe, count=50)
                    if rates is not None and len(rates) > 0:
                        last = rates.iloc[-1]
                        indicators = {
                            "close": float(last["close"]),
                            "volume": float(last["tick_volume"]),
                        }
                    
                    results.append(ScanResult(
                        symbol=symbol_name,
                        timeframe=timeframe,
                        strategy=strategy_name,
                        signal=signal,
                        confidence=0.7 if signal != "hold" else 0.0,
                        indicators=indicators,
                        timestamp=int(datetime.now(timezone.utc).timestamp()),
                    ))
    
    return results


# =============================================================================
# BACKTESTING
# =============================================================================

@app.post("/backtest")
async def run_backtest(
    strategy: str,
    symbol: str,
    timeframe: str,
    start: str,
    end: str,
    background_tasks: BackgroundTasks,
):
    """Run backtest (async)"""
    # This would require MetaBackTester from aiomql
    # Implementation depends on aiomql backtest API
    return {
        "status": "accepted",
        "message": "Backtest queued",
        "parameters": {
            "strategy": strategy,
            "symbol": symbol,
            "timeframe": timeframe,
            "start": start,
            "end": end,
        }
    }


# =============================================================================
# RISK MANAGEMENT
# =============================================================================

@app.get("/risk/metrics")
async def get_risk_metrics():
    """Get current risk metrics"""
    if not mt5 or not risk_manager:
        raise HTTPException(503, "Not initialized")
    
    account = await mt5.account_info()
    positions = await mt5.positions_get()
    
    total_exposure = sum(abs(p.volume * p.price_current) for p in positions) if positions else 0
    daily_pnl = sum(p.profit for p in positions) if positions else 0
    
    return {
        "account_equity": account.equity if account else 0,
        "total_exposure": total_exposure,
        "exposure_pct": total_exposure / account.equity if account and account.equity > 0 else 0,
        "open_positions": len(positions) if positions else 0,
        "daily_pnl": daily_pnl,
        "daily_pnl_pct": daily_pnl / account.equity if account and account.equity > 0 else 0,
        "max_risk_per_trade": config.MAX_RISK_PER_TRADE,
        "max_daily_drawdown": config.MAX_DAILY_DRAWDOWN,
        "max_positions": config.MAX_POSITIONS,
    }


# =============================================================================
# MAIN
# =============================================================================

if __name__ == "__main__":
    uvicorn.run(
        "aiomql_service:app",
        host=config.HOST,
        port=config.PORT,
        reload=False,
        log_level="info",
    )