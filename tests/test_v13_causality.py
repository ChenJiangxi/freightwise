import pandas as pd

from simulation.neural_or.nowcaster import CausalNowcasterV9Plus
from simulation.neural_or.primitives import DAY


COLUMNS = [
    "m", "box_qty", "origin_park_id", "dest_park_id", "cls",
    "goods_tp", "goods_sub_tp", "rbc_mode",
]


def test_future_lane_and_subtype_do_not_change_prefix_predictions():
    cut = 4 * DAY
    prefix_rows = [(m, 60, 2, 9, "non", 2, 0, 0) for m in range(0, cut, 15)]
    prefix_rows.append((cut - 1, 60, 2, 9, "non", 2, 0, 0))
    future_rows = [
        (cut, 70, 2, 9, "non", 2, 1, 0),
        (cut + 1, 40, 1, 9, "non", 2, 0, 0),
    ]
    upstream = pd.DataFrame([(20, 80, 2, 9, "non", 2, 1, 0)], columns=COLUMNS)
    prefix = CausalNowcasterV9Plus(pd.DataFrame(prefix_rows, columns=COLUMNS), upstream)
    full = CausalNowcasterV9Plus(
        pd.DataFrame(prefix_rows + future_rows, columns=COLUMNS), upstream
    )

    prefix_model = prefix.fit_online(DAY, cut, stride_m=15)
    full_model = full.fit_online(DAY, cut, stride_m=15)
    assert prefix_model["w_mean"]
    assert full_model == prefix_model

    for timestamp in (30, DAY + 30, cut - 15):
        for horizon in (20, 120):
            for model in (None, full_model):
                assert full.predict_dist(1, 9, "non", timestamp, horizon, model) == (
                    0.0, 0.0, 0.0, 1.0, 0.0
                )
                assert full.predict_dist(2, 9, "non", timestamp, horizon, model) == (
                    prefix.predict_dist(2, 9, "non", timestamp, horizon, model)
                )

    assert full.predict_dist(1, 9, "non", cut + 1, 20)[2] > 0
