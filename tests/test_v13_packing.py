from itertools import combinations

from simulation.neural_or.primitives import exact_full_route_packing


def candidate(score, stops):
    return score, {"stops": stops}, "", None


def test_optimum_can_include_a_candidate_below_rank_24():
    routes = [(0, park) for park in range(1, 13)] + [(park, 0) for park in range(1, 13)]
    options = [candidate(100 - rank, stops) for rank, stops in enumerate(routes)]
    options.append(candidate(70, (13, 14)))

    assert sum(item[0] for item in exact_full_route_packing(options)) == 170


def test_packing_matches_brute_force_with_multistop_routes_and_reverse_pairs():
    options = [
        candidate(12, (0, 1, 2)),
        candidate(10, (2, 1, 0)),
        candidate(7, (0, 3)),
        candidate(6, (4, 1)),
        candidate(5, (2, 5)),
        candidate(4, (3, 4, 5)),
        candidate(-1, (6, 7)),
    ]
    feasible = []
    for size in range(len(options) + 1):
        for group in combinations(options, size):
            stops = [node for item in group for node in item[1]["stops"]]
            if len(stops) == len(set(stops)):
                feasible.append(sum(item[0] for item in group))

    selected = exact_full_route_packing(options)
    assert sum(item[0] for item in selected) == max(feasible)
    assert selected == exact_full_route_packing(list(reversed(options)))
