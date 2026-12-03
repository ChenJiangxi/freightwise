"""Self-contained Neural-OR Online Dispatch Engine (V13 Champion & V11 Milestone) for SHEIN F2.

Public entry points:
- Champion V13: `run_v13_policy`, `CausalNowcasterV9Plus`, `build_group_route_ctx_v13`, `run_group_v13`, `build_v13_schedule`, `v13_regime_kw`
- Legacy V11:   `run_v11_policy`, `CausalNowcasterV9`, `build_group_route_ctx`, `run_group_v11`, `build_v11_schedule`, `v11_regime_kw`
"""
from .nowcaster import CausalNowcasterV9, CausalNowcasterV9Plus
from .engine import build_group_route_ctx, run_group_v11
from .runner import build_v11_schedule, run_v11_policy, v11_regime_kw
from .v13_engine import build_group_route_ctx_v13, run_group_v13
from .v13_runner import build_v13_schedule, run_v13_policy, v13_regime_kw

__all__ = [
    "CausalNowcasterV9Plus",
    "build_group_route_ctx_v13",
    "run_group_v13",
    "build_v13_schedule",
    "run_v13_policy",
    "v13_regime_kw",
    "CausalNowcasterV9",
    "build_group_route_ctx",
    "run_group_v11",
    "build_v11_schedule",
    "run_v11_policy",
    "v11_regime_kw",
]
