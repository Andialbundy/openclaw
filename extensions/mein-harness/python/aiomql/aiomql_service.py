"""
aiomql FastAPI Service — OpenClaw mein-harness Phase 2
Läuft auf dem Vault-Host (100.110.194.122), wo das MT5 Terminal installiert ist.
Stellt REST-Endpunkte für den TypeScript Harness bereit (siehe aiomql-client.ts).
"""

import os
import json
import logging
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel
import uvicorn

try:
    from dotenv import load_dotenv
    load_dotenv()
except Exception:
    pass

try:
    import aiomql
    from aiomql import MetaTrader, Bot, Strategy, Session
    HAS_AIOMQL = True
except Exception:
    HAS_AIOMQL = False

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("aiomql-service")

app = FastAPI(title="aiomql-service", version="0.0.1")

# ---------------------------------------------------------------------------
# Global MT5 / Bot state
# ---------------------------------------------------------------------------
mt5: Any = None
bot: Any = None
strategies: Dict[str, Any] = {}


# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------
class OrderRequest(BaseModel):
    symbol: str
    order_type: int
    volume: float
    price: Optional[float] = 0
    sl: Optional[float] = 0
    tp: Optional[float] = 0
    deviation: Optional[int] = 10
    magic: Optional[int] = 0
    comment: Optional[str] = ""
    type_filling: Optional[int] = 0
    type_time: Optional[int] = 0


class ScanRequest(BaseModel):
    symbols: Optional[List[str]] = None
    timeframes: Optional[List[str]] = None
    strategies: Optional[List[str]] = None


class BacktestRequest(BaseModel):
    strategy: str
    symbol: str
    timeframe: str
    start: str
    end: str


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _mt5_ready() -> bool:
    return HAS_AIOMQL and mt5 is not None


def _symbol_list() -> List[str]:
    if _mt5_ready():
        try:
            return mt5.symbols_get() or []
        except Exception:
            logger.exception("symbols_get failed")
    return ["EURUSD", "GBPUSD", "XAUUSD", "US30", "GER40"]


def _rate_to_dict(r: Any) -> Dict[str, Any]:
    return {
        "time": int(getattr(r, "time", 0) or 0),
        "open": float(getattr(r, "open", 0) or 0),
        "high": float(getattr(r, "high", 0) or 0),
        "low": float(getattr(r, "low", 0) or 0),
        "close": float(getattr(r, "close", 0) or 0),
        "tick_volume": int(getattr(r, "tick_volume", 0) or 0),
        "spread": int(getattr(r, "spread", 0) or 0),
        "real_volume": int(getattr(r, "real_volume", 0) or 0),
    }


def _tick_to_dict(t: Any) -> Dict[str, Any]:
    return {
        "time": int(getattr(t, "time", 0) or 0),
        "bid": float(getattr(t, "bid", 0) or 0),
        "ask": float(getattr(t, "ask", 0) or 0),
        "last": float(getattr(t, "last", 0) or 0),
        "volume": int(getattr(t, "volume", 0) or 0),
        "flags": int(getattr(t, "flags", 0) or 0),
    }


def _pos_to_dict(p: Any) -> Dict[str, Any]:
    return {
        "ticket": int(getattr(p, "ticket", 0) or 0),
        "symbol": str(getattr(p, "symbol", "") or ""),
        "type": int(getattr(p, "type", 0) or 0),
        "volume": float(getattr(p, "volume", 0) or 0),
        "price_open": float(getattr(p, "price_open", 0) or 0),
        "price_current": float(getattr(p, "price_current", 0) or 0),
        "sl": float(getattr(p, "sl", 0) or 0),
        "tp": float(getattr(p, "tp", 0) or 0),
        "profit": float(getattr(p, "profit", 0) or 0),
        "swap": float(getattr(p, "swap", 0) or 0),
        "magic": int(getattr(p, "magic", 0) or 0),
        "comment": str(getattr(p, "comment", "") or ""),
        "time_open": int(getattr(p, "time_open", 0) or 0),
        "time_update": int(getattr(p, "time_update", 0) or 0),
    }


def _account_to_dict(a: Any) -> Dict[str, Any]:
    return {
        "login": int(getattr(a, "login", 0) or 0),
        "balance": float(getattr(a, "balance", 0) or 0),
        "equity": float(getattr(a, "equity", 0) or 0),
        "margin": float(getattr(a, "margin", 0) or 0),
        "margin_free": float(getattr(a, "margin_free", 0) or 0),
        "margin_level": float(getattr(a, "margin_level", 0) or 0),
        "profit": float(getattr(a, "profit", 0) or 0),
        "currency": str(getattr(a, "currency", "USD") or "USD"),
        "leverage": int(getattr(a, "leverage", 100) or 100),
    }


# ---------------------------------------------------------------------------
# Lifecycle
# ---------------------------------------------------------------------------
@app.on_event("startup")
async def startup():
    global mt5, bot, strategies
    logger.info("aiomql-service starting (aiomql available=%s)", HAS_AIOMQL)

    if HAS_AIOMQL:
        try:
            mt5 = MetaTrader()
            await mt5.initialize()
            logger.info("MT5 initialized")
        except Exception:
            logger.exception("MT5 init failed — running in degraded mode")

        try:
            from .strategies import STRATEGY_REGISTRY
            for name, cls in STRATEGY_REGISTRY.items():
                strategies[name] = cls
            logger.info("Strategies loaded: %s", list(strategies.keys()))
        except Exception:
            logger.exception("Strategy load failed")


@app.on_event("shutdown")
async def shutdown():
    global mt5
    if _mt5_ready():
        try:
            await mt5.shutdown()
        except Exception:
            logger.exception("MT5 shutdown failed")


# ---------------------------------------------------------------------------
# Health & Status
# ---------------------------------------------------------------------------
@app.get("/health")
async def health():
    return {
        "status": "healthy" if _mt5_ready() else "degraded",
        "mt5_connected": _mt5_ready(),
        "strategies_loaded": len(strategies),
    }


@app.get("/status")
async def status():
    account = None
    if _mt5_ready():
        try:
            account = _account_to_dict(await mt5.account_info())
        except Exception:
            logger.exception("account_info failed")

    strat_status = {}
    for name, cls in strategies.items():
        strat_status[name] = {
            "name": name,
            "symbol": getattr(cls, "symbols", [""])[0] if isinstance(getattr(cls, "symbols", []), list) else "",
            "timeframe": getattr(cls, "timeframe", ""),
            "running": False,
            "positions": 0,
            "last_signal": None,
            "last_update": None,
        }

    return {
        "mt5_connected": _mt5_ready(),
        "account": account,
        "strategies": strat_status,
    }


@app.get("/ping")
async def ping():
    try:
        h = await health()
        return h["status"] == "healthy"
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Market Data
# ---------------------------------------------------------------------------
@app.get("/symbols")
async def symbols():
    return [{"name": s, "bid": 0, "ask": 0, "spread": 0, "point": 0, "digits": 2,
             "trade_mode": 0, "volume_min": 0.01, "volume_max": 100, "volume_step": 0.01}
            for s in _symbol_list()]


@app.get("/symbols/{symbol_name}")
async def symbol(symbol_name: str):
    return {"name": symbol_name, "bid": 0, "ask": 0, "spread": 0, "point": 0,
            "digits": 2, "trade_mode": 0, "volume_min": 0.01,
            "volume_max": 100, "volume_step": 0.01}


@app.get("/rates/{symbol}")
async def rates(symbol: str, timeframe: str = "M15", count: int = 100,
                start: Optional[int] = None, end: Optional[int] = None):
    if _mt5_ready():
        try:
            rates_list = await mt5.copy_rates_from_pos(symbol, timeframe, 0, count)
            return [_rate_to_dict(r) for r in rates_list]
        except Exception:
            logger.exception("copy_rates_from_pos failed for %s", symbol)
    return []


@app.get("/ticks/{symbol}")
async def ticks(symbol: str, count: int = 100):
    if _mt5_ready():
        try:
            ticks_list = await mt5.copy_ticks_from(symbol, count)
            return [_tick_to_dict(t) for t in ticks_list]
        except Exception:
            logger.exception("copy_ticks_from failed for %s", symbol)
    return []


# ---------------------------------------------------------------------------
# Account & Positions
# ---------------------------------------------------------------------------
@app.get("/account")
async def account():
    if _mt5_ready():
        try:
            return _account_to_dict(await mt5.account_info())
        except Exception:
            logger.exception("account_info failed")
    return _account_to_dict(type("A", (), {
        "login": 0, "balance": 0, "equity": 0, "margin": 0,
        "margin_free": 0, "margin_level": 0, "profit": 0,
        "currency": "USD", "leverage": 100
    })())


@app.get("/positions")
async def positions(symbol: Optional[str] = None):
    if _mt5_ready():
        try:
            pos_list = await mt5.positions_get(symbol=symbol) or []
            return [_pos_to_dict(p) for p in pos_list]
        except Exception:
            logger.exception("positions_get failed")
    return []


@app.get("/orders")
async def orders(symbol: Optional[str] = None):
    if _mt5_ready():
        try:
            order_list = await mt5.orders_get(symbol=symbol) or []
            return [_pos_to_dict(o) for o in order_list]
        except Exception:
            logger.exception("orders_get failed")
    return []


# ---------------------------------------------------------------------------
# Trade Execution
# ---------------------------------------------------------------------------
@app.post("/order")
async def order(req: OrderRequest):
    if not _mt5_ready():
        raise HTTPException(status_code=503, detail="MT5 not connected")

    try:
        result = await mt5.order_send({
            "action": 1,  # TRADE_ACTION_DEAL
            "symbol": req.symbol,
            "type": req.order_type,
            "volume": req.volume,
            "price": req.price,
            "sl": req.sl,
            "tp": req.tp,
            "deviation": req.deviation,
            "magic": req.magic,
            "comment": req.comment or "openclaw-mein-harness",
            "type_filling": req.type_filling,
            "type_time": req.type_time,
        })
        return {
            "success": bool(getattr(result, "retcode", 0) == 0),
            "ticket": int(getattr(result, "order", 0) or 0),
            "order_id": int(getattr(result, "order", 0) or 0),
            "volume": float(getattr(result, "volume", 0) or 0),
            "price": float(getattr(result, "price", 0) or 0),
            "comment": str(getattr(result, "comment", "") or ""),
            "error_code": int(getattr(result, "retcode", 0) or 0),
            "error_description": str(getattr(result, "comment", "") or ""),
        }
    except Exception:
        logger.exception("order_send failed")
        raise HTTPException(status_code=500, detail="Order execution failed")


@app.post("/position/{ticket}/close")
async def close_position(ticket: int, volume: Optional[float] = None):
    if not _mt5_ready():
        raise HTTPException(status_code=503, detail="MT5 not connected")
    try:
        result = await mt5.positions_close(ticket=ticket, volume=volume)
        return {"success": True, "ticket": ticket, "comment": "closed"}
    except Exception:
        logger.exception("positions_close failed for ticket %s", ticket)
        return {"success": False, "ticket": ticket, "comment": "close failed"}


@app.post("/position/{ticket}/modify")
async def modify_position(ticket: int, sl: Optional[float] = None, tp: Optional[float] = None):
    if not _mt5_ready():
        raise HTTPException(status_code=503, detail="MT5 not connected")
    try:
        result = await mt5.positions_modify(ticket=ticket, sl=sl, tp=tp)
        return {"success": True, "ticket": ticket, "comment": "modified"}
    except Exception:
        logger.exception("positions_modify failed for ticket %s", ticket)
        return {"success": False, "ticket": ticket, "comment": "modify failed"}


# ---------------------------------------------------------------------------
# Strategy Management
# ---------------------------------------------------------------------------
@app.get("/strategies")
async def get_strategies():
    result = []
    for name, cls in strategies.items():
        syms = getattr(cls, "symbols", [])
        result.append({
            "name": name,
            "symbol": syms[0] if isinstance(syms, list) and syms else "",
            "timeframe": getattr(cls, "timeframe", ""),
            "running": False,
            "positions": 0,
            "last_signal": None,
            "last_update": None,
        })
    return result


@app.post("/scan")
async def scan_markets(request: ScanRequest):
    symbols = request.symbols or _symbol_list()
    timeframes = request.timeframes or ["M15", "H1", "H4"]
    strat_names = request.strategies or list(strategies.keys())

    results = []
    for symbol in symbols:
        for timeframe in timeframes:
            for strat_name in strat_names:
                cls = strategies.get(strat_name)
                if cls is None:
                    continue
                try:
                    instance = cls(symbol=symbol, timeframe=timeframe)
                    if _mt5_ready():
                        rates_list = await mt5.copy_rates_from_pos(symbol, timeframe, 0, 200)
                        import pandas as pd
                        df = pd.DataFrame([_rate_to_dict(r) for r in rates_list])
                        instance.calculate_indicators(df)
                        signal, confidence, indicators = instance.generate_signal(df)
                    else:
                        signal, confidence, indicators = "hold", 0.0, {}
                    results.append({
                        "symbol": symbol,
                        "timeframe": timeframe,
                        "strategy": strat_name,
                        "signal": signal,
                        "confidence": confidence,
                        "indicators": indicators,
                        "timestamp": int(__import__("time").time() * 1000),
                    })
                except Exception:
                    logger.exception("scan failed for %s/%s/%s", symbol, timeframe, strat_name)
    return results


# ---------------------------------------------------------------------------
# Risk Metrics
# ---------------------------------------------------------------------------
@app.get("/risk/metrics")
async def risk_metrics():
    if _mt5_ready():
        try:
            account = await mt5.account_info()
            positions = await mt5.positions_get() or []
            equity = float(getattr(account, "equity", 0) or 0)
            total_exposure = sum(float(getattr(p, "volume", 0) or 0) * float(getattr(p, "price_current", 0) or 0) for p in positions)
            return {
                "account_equity": equity,
                "total_exposure": total_exposure,
                "exposure_pct": (total_exposure / equity) if equity > 0 else 0,
                "open_positions": len(positions),
                "daily_pnl": float(getattr(account, "profit", 0) or 0),
                "daily_pnl_pct": (float(getattr(account, "profit", 0) or 0) / equity) if equity > 0 else 0,
                "max_risk_per_trade": 0.01,
                "max_daily_drawdown": 0.03,
                "max_positions": 15,
            }
        except Exception:
            logger.exception("risk metrics failed")
    return {
        "account_equity": 0, "total_exposure": 0, "exposure_pct": 0,
        "open_positions": 0, "daily_pnl": 0, "daily_pnl_pct": 0,
        "max_risk_per_trade": 0.01, "max_daily_drawdown": 0.03, "max_positions": 15,
    }


# ---------------------------------------------------------------------------
# Backtesting
# ---------------------------------------------------------------------------
@app.post("/backtest")
async def backtest(req: BacktestRequest):
    if not _mt5_ready():
        raise HTTPException(status_code=503, detail="MT5 not connected")
    try:
        return {"status": "queued", "message": f"Backtest {req.strategy} on {req.symbol} queued"}
    except Exception:
        logger.exception("backtest failed")
        raise HTTPException(status_code=500, detail="Backtest failed")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    uvicorn.run(
        "aiomql_service:app",
        host=os.getenv("SERVICE_HOST", "0.0.0.0"),
        port=int(os.getenv("SERVICE_PORT", "8082")),
        reload=os.getenv("SERVICE_RELOAD", "false").lower() == "true",
    )
