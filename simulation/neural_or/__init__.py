"""Self-contained Neural-OR V11 Online Dispatch Engine for SHEIN F2.

Public entry points:
- `run_v11_policy(test, out, deltas=..., workers=9, sample_scale=0.80)`
- `CausalNowcasterV9`, `build_group_route_ctx`, `run_group_v11`, `build_v11_schedule`
"""
from .nowcaster import CausalNowcasterV9
from .engine import build_group_route_ctx, run_group_v11
from .runner import build_v11_schedule, run_v11_policy, v11_regime_kw

__all__ = [
    "CausalNowcasterV9",
    "build_group_route_ctx",
    "run_group_v11",
    "build_v11_schedule",
    "run_v11_policy",
    "v11_regime_kw",
]
