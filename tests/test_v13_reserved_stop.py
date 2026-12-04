from collections import defaultdict
from types import SimpleNamespace

import pytest

from simulation.neural_or.v13_engine import run_group_v13


@pytest.mark.parametrize("stock_at_reserved_stop", [0, 40])
def test_reserved_action_visits_only_its_nominated_stop(stock_at_reserved_stop):
    dest = 9
    dataset = SimpleNamespace(
        std={(1, 9): 25, (2, 9): 20, (3, 9): 15, (4, 9): 15,
             (1, 2): 10, (2, 3): 10, (2, 4): 10},
        cost={(1, 9): 500, (2, 9): 600, (3, 9): 450, (4, 9): 700,
              (1, 2): 100, (2, 3): 100, (2, 4): 100},
        capacity=lambda *_: 100,
    )
    stats = SimpleNamespace(predict_dist=lambda *_: (0.0, 0.0, 0.0, 1.0, 0.0))
    trips = []
    recorder = SimpleNamespace(emit=trips.append, gates=defaultdict(int))
    events = [(0, 1, 20, 1), (5, 2, 10, 2), (5, 4, 60, 4)]
    if stock_at_reserved_stop:
        events.append((5, 3, stock_at_reserved_stop, 3))
    start = dict(
        queues={1: [[0, 20, 1]], 2: [], 3: [], 4: []},
        amounts={1: 20, 2: 0, 3: 0, 4: 0},
        arriving={}, incoming_cap={}, index=1,
    )

    run_group_v13(
        dataset, dest, "non", events, 140, stats, recorder,
        init_state=start, start_minute=0,
        force_action_at_start=("DO", (1, 2, 3), 20),
    )

    forced_trip = next(trip for trip in trips if trip.depart == 0)
    assert forced_trip.origins == ((1, 2, 3) if stock_at_reserved_stop else (1, 2))
    assert recorder.gates["rsv_ext_realized"] == bool(stock_at_reserved_stop)
    assert recorder.gates["rsv_ext_loaded"] == bool(stock_at_reserved_stop)
