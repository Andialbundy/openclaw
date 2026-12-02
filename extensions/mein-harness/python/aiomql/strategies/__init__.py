"""aiomql Trading Strategies — OpenClaw mein-harness Phase 2"""

from .trend_follow import TrendFollowStrategy
from .breakout import BreakoutStrategy
from .mean_reversion import MeanReversionStrategy

__all__ = [
    "TrendFollowStrategy",
    "BreakoutStrategy",
    "MeanReversionStrategy",
]

STRATEGY_REGISTRY = {
    "TrendFollow": TrendFollowStrategy,
    "Breakout": BreakoutStrategy,
    "MeanReversion": MeanReversionStrategy,
}
