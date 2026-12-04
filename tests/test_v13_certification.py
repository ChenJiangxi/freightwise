import pytest

from simulation.publish_v13 import (
    V13_DELTAS, count_tier_comparisons, parse_cert_log, verified_study_rows,
)


def make_log():
    lines = [
        f"alloc_pool_dt{dt:03}.csv: 通过  重算成本 1,000  车次 12"
        for dt in V13_DELTAS
    ]
    lines.extend(
        f"alloc_pool_dt{dt:03}.csv: 一致（2026-08-25 08:00:00 之前：完整运行 10 车次、截断运行 10 车次、差异 0 车次"
        for dt in V13_DELTAS
    )
    lines.append("比较文件数 9；比较车次数：完整运行 90、截断运行 90；差异车次数 0")
    return "\n".join(lines)


def test_certifier_checks_each_tier_and_reads_comparison_limit():
    alloc, trunc, summary, _ = parse_cert_log(make_log())
    assert len(alloc) == len(trunc) == summary["files"] == 9
    assert summary["comparedTrips"] == 90
    assert summary["cut"] == "2026-08-25 12:00"


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("dt020.csv: 通过", "dt040.csv: 通过"),
        ("dt020.csv: 一致", "dt040.csv: 一致"),
        ("截断运行 10 车次、差异 0", "截断运行 10 车次、差异 1"),
        ("完整运行 90、截断运行 90", "完整运行 91、截断运行 91"),
    ],
)
def test_certifier_rejects_inconsistent_reports(old, new):
    with pytest.raises(ValueError):
        parse_cert_log(make_log().replace(old, new, 1))


def test_missing_reference_is_not_a_win():
    rows = [
        {"savingsRate": 0.05, "reference": None},
        {"savingsRate": 0.06, "reference": 0.01},
        {"savingsRate": 0.03, "reference": 0.04},
    ]
    assert count_tier_comparisons(rows, "reference") == (2, 1)


def test_study_requires_official_results_from_the_same_engine():
    commit = "a" * 40
    rows = [dict(dt=dt, official=True) for dt in reversed(V13_DELTAS)]
    study = dict(scope="frozen_checkpoints", engineCommit=commit, tiers=rows)
    assert [row["dt"] for row in verified_study_rows(study, "frozen_checkpoints", commit)] == list(V13_DELTAS)
    with pytest.raises(ValueError, match="engine commit"):
        verified_study_rows(study, "frozen_checkpoints", "b" * 40)
    rows[-1]["official"] = False
    with pytest.raises(ValueError, match="official allocation verification"):
        verified_study_rows(study, "frozen_checkpoints", commit)
