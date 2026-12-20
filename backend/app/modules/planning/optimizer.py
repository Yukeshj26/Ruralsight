"""Exact budget optimizer, bounded branch-and-bound, and ABCDE camera extension (pure)."""

from __future__ import annotations

import itertools
import time
from dataclasses import dataclass
from decimal import Decimal
from typing import Any


@dataclass(frozen=True)
class PlanOption:
    id: str
    site: str
    name: str
    upfront_inr: int
    annual_inr: int
    low_points: int
    high_points: int
    conflict_group: str | None = None
    prerequisites: tuple[str, ...] = ()
    confirmed_concern: bool = True
    price_confirmed: bool = True
    origin: str = "assumed"


def option_total_cost(opt: PlanOption, horizon_years: int) -> int:
    if horizon_years < 1:
        raise ValueError("horizon_years must be >= 1.")
    if opt.upfront_inr < 0 or opt.annual_inr < 0:
        raise ValueError(f"Option '{opt.id}' has negative cost (rejected).")
    if opt.low_points < 0 or opt.high_points < opt.low_points:
        raise ValueError(f"Option '{opt.id}' has invalid planning-point range [{opt.low_points}, {opt.high_points}].")
    return int(opt.upfront_inr) + int(horizon_years) * int(opt.annual_inr)


def _rank_key(
    low_sum: int, site_count: int, cost: int, ids: tuple[str, ...]
) -> tuple[int, int, int, tuple[str, ...]]:
    """Comparison key where smaller is better (negate maximized terms)."""
    return (-low_sum, -site_count, cost, ids)


def _conflicts_and_prereqs_ok(chosen: tuple[PlanOption, ...]) -> tuple[bool, list[str]]:
    reasons: list[str] = []
    chosen_ids = {o.id for o in chosen}
    chosen_sites = {o.site for o in chosen}
    seen_groups: dict[str, str] = {}
    for o in chosen:
        if o.conflict_group:
            if o.conflict_group in seen_groups:
                reasons.append(f"conflict_group:{o.conflict_group} ({seen_groups[o.conflict_group]} vs {o.id})")
            seen_groups[o.conflict_group] = o.id
        for req in o.prerequisites:
            if req not in chosen_ids and req not in chosen_sites:
                reasons.append(f"missing_prerequisite:{o.id}->{req}")
    return len(reasons) == 0, reasons


def solve_budget_plan(
    *,
    options: list[PlanOption],
    budget_inr: int,
    horizon_years: int = 1,
    reserve_inr: int = 0,
    mandatory_sites: list[str] | None = None,
    max_enumeration_states: int = 200_000,
    time_limit_s: float = 2.0,
    top_k: int = 5,
) -> dict[str, Any]:
    """Select at most one package per site under a hard budget cap.

    Objective (lexicographic):
      1. Maximize sum of lower planning points
      2. Maximize number of covered sites
      3. Minimize total cost
      4. Lexicographically smallest sorted tuple of option IDs
    """
    if horizon_years < 1:
        raise ValueError("horizon_years must be a whole integer >= 1.")
    if budget_inr < 0:
        raise ValueError("budget_inr cannot be negative.")
    if reserve_inr < 0:
        raise ValueError("reserve_inr cannot be negative.")

    mandatory = sorted(set(mandatory_sites or []))
    investigations: list[dict[str, Any]] = []
    needs_review: list[dict[str, Any]] = []
    eligible: list[PlanOption] = []

    for o in options:
        option_total_cost(o, horizon_years)
        if not o.confirmed_concern:
            investigations.append({"id": o.id, "site": o.site, "name": o.name, "reason": "Unconfirmed or rejected concern — cannot enter budget solver."})
        elif not o.price_confirmed:
            needs_review.append({"id": o.id, "site": o.site, "name": o.name, "reason": "Price/feasibility unconfirmed — routed to review rather than costed at zero."})
        else:
            eligible.append(o)

    available_budget = budget_inr - reserve_inr
    cost_map = {o.id: option_total_cost(o, horizon_years) for o in eligible}

    # Group eligible options by site (one package per site).
    by_site: dict[str, list[PlanOption]] = {}
    for o in eligible:
        by_site.setdefault(o.site, []).append(o)
    for site in by_site:
        by_site[site].sort(key=lambda x: x.id)

    site_list = sorted(by_site.keys())
    missing_mandatory_sites = [ms for ms in mandatory if ms not in by_site]

    if missing_mandatory_sites:
        return {
            "status": "infeasible",
            "solver": "validation",
            "optimal_proven": True,
            "gap": None,
            "budget_inr": budget_inr,
            "reserve_inr": reserve_inr,
            "available_budget_inr": available_budget,
            "horizon_years": horizon_years,
            "mandatory_sites": mandatory,
            "selected_ids": [],
            "selected_options": [],
            "total_cost_inr": reserve_inr,
            "remaining_inr": budget_inr - reserve_inr,
            "low_points_total": 0,
            "high_points_total": 0,
            "covered_sites": [],
            "excluded_sites": site_list,
            "binding_constraints": [f"mandatory_site_has_no_eligible_option:{s}" for s in missing_mandatory_sites],
            "minimum_extra_inr": None,
            "alternatives": [],
            "investigations": investigations,
            "needs_review": needs_review,
            "zero_effect_sensitivity": {"note": "No feasible plan under current mandatory constraints."},
        }

    # Build per-site choice arrays: mandatory sites cannot pick None.
    site_choices: list[list[PlanOption | None]] = []
    product_size = 1
    for site in site_list:
        choices: list[PlanOption | None] = list(by_site[site])
        if site not in mandatory:
            choices.append(None)
        site_choices.append(choices)
        product_size *= len(choices)

    t0 = time.monotonic()
    candidates: list[tuple[tuple[int, int, int, tuple[str, ...]], tuple[PlanOption, ...], int, int, int]] = []
    min_structural_cost: int | None = None
    timed_out = False
    solver_name = "exhaustive_enumeration" if product_size <= max_enumeration_states else "bounded_branch_and_bound"

    if product_size <= max_enumeration_states:
        for combo in itertools.product(*site_choices):
            chosen = tuple(sorted((o for o in combo if o is not None), key=lambda x: x.id))
            ok, _reasons = _conflicts_and_prereqs_ok(chosen)
            if not ok:
                continue
            cost = sum(cost_map[o.id] for o in chosen)
            if min_structural_cost is None or cost < min_structural_cost:
                min_structural_cost = cost
            if cost <= available_budget:
                low_sum = sum(o.low_points for o in chosen)
                high_sum = sum(o.high_points for o in chosen)
                ids = tuple(o.id for o in chosen)
                rk = _rank_key(low_sum, len(chosen), cost, ids)
                candidates.append((rk, chosen, low_sum, high_sum, cost))
    else:
        # Deterministic branch-and-bound sorted by highest low_points first.
        remaining_max_pts = [0] * (len(site_list) + 1)
        for i in range(len(site_list) - 1, -1, -1):
            remaining_max_pts[i] = remaining_max_pts[i + 1] + max(o.low_points for o in by_site[site_list[i]])

        best_key: tuple[int, int, int, tuple[str, ...]] | None = None
        chosen_acc: list[PlanOption] = []

        def _dfs(idx: int, cur_cost: int, cur_low: int, cur_high: int) -> None:
            nonlocal best_key, timed_out, min_structural_cost
            if time.monotonic() - t0 > time_limit_s:
                timed_out = True
                return
            if cur_cost > available_budget:
                return
            if best_key is not None and -(cur_low + remaining_max_pts[idx]) > best_key[0]:
                return
            if idx == len(site_list):
                chosen = tuple(sorted(chosen_acc, key=lambda x: x.id))
                ok, _ = _conflicts_and_prereqs_ok(chosen)
                if not ok:
                    return
                if min_structural_cost is None or cur_cost < min_structural_cost:
                    min_structural_cost = cur_cost
                ids = tuple(o.id for o in chosen)
                rk = _rank_key(cur_low, len(chosen), cur_cost, ids)
                if best_key is None or rk < best_key:
                    best_key = rk
                candidates.append((rk, chosen, cur_low, cur_high, cur_cost))
                return
            # Explore higher-point options first for tighter incumbent bound.
            ordered_choices = sorted(
                site_choices[idx],
                key=lambda o: (-(o.low_points if o else -1), cost_map[o.id] if o else 0, o.id if o else "~"),
            )
            for opt in ordered_choices:
                if opt is None:
                    _dfs(idx + 1, cur_cost, cur_low, cur_high)
                else:
                    chosen_acc.append(opt)
                    _dfs(idx + 1, cur_cost + cost_map[opt.id], cur_low + opt.low_points, cur_high + opt.high_points)
                    chosen_acc.pop()

        _dfs(0, 0, 0, 0)

    if not candidates:
        binding: list[str] = []
        min_extra: int | None = None
        if available_budget < 0:
            binding.append(f"reserve_exceeds_budget ({reserve_inr} > {budget_inr})")
            min_extra = (reserve_inr - budget_inr) + (min_structural_cost or 0)
        elif min_structural_cost is not None:
            binding.append(f"hard_budget_cap ({available_budget} < minimum mandatory cost {min_structural_cost})")
            min_extra = min_structural_cost - available_budget
        else:
            binding.append("structural_infeasibility (conflicts or prerequisites prevent any valid selection)")
        return {
            "status": "infeasible",
            "solver": solver_name,
            "optimal_proven": not timed_out,
            "gap": None,
            "elapsed_ms": round((time.monotonic() - t0) * 1000.0, 2),
            "budget_inr": budget_inr,
            "reserve_inr": reserve_inr,
            "available_budget_inr": available_budget,
            "horizon_years": horizon_years,
            "mandatory_sites": mandatory,
            "selected_ids": [],
            "selected_options": [],
            "total_cost_inr": reserve_inr,
            "remaining_inr": budget_inr - reserve_inr,
            "low_points_total": 0,
            "high_points_total": 0,
            "covered_sites": [],
            "excluded_sites": site_list,
            "binding_constraints": binding,
            "minimum_extra_inr": min_extra,
            "alternatives": [],
            "investigations": investigations,
            "needs_review": needs_review,
            "zero_effect_sensitivity": {"note": "Increase budget or review mandatory constraints."},
        }

    candidates.sort(key=lambda item: item[0])
    _best_rk, best_chosen, best_low, best_high, best_opt_cost = candidates[0]
    best_ids = [o.id for o in best_chosen]
    covered = sorted(o.site for o in best_chosen)
    excluded = sorted(s for s in site_list if s not in covered)
    total_with_reserve = best_opt_cost + reserve_inr

    alternatives = [
        {
            "selected_ids": [o.id for o in ch],
            "total_cost_inr": c + reserve_inr,
            "low_points_total": lo,
            "high_points_total": hi,
            "covered_sites": sorted(o.site for o in ch),
        }
        for _rk, ch, lo, hi, c in candidates[1 : top_k + 1]
    ]

    return {
        "status": "timeout" if timed_out else "optimal",
        "solver": solver_name,
        "optimal_proven": not timed_out,
        "gap": None if not timed_out else "timeout_reached_unproven_optimum",
        "elapsed_ms": round((time.monotonic() - t0) * 1000.0, 2),
        "budget_inr": budget_inr,
        "reserve_inr": reserve_inr,
        "available_budget_inr": available_budget,
        "horizon_years": horizon_years,
        "mandatory_sites": mandatory,
        "selected_ids": best_ids,
        "selected_options": [
            {
                "id": o.id,
                "site": o.site,
                "name": o.name,
                "upfront_inr": o.upfront_inr,
                "annual_inr": o.annual_inr,
                "horizon_cost_inr": cost_map[o.id],
                "low_points": o.low_points,
                "high_points": o.high_points,
                "origin": o.origin,
            }
            for o in best_chosen
        ],
        "total_cost_inr": total_with_reserve,
        "remaining_inr": budget_inr - total_with_reserve,
        "low_points_total": best_low,
        "high_points_total": best_high,
        "covered_sites": covered,
        "excluded_sites": excluded,
        "binding_constraints": (
            [f"budget_cap (remaining {budget_inr - total_with_reserve} INR)"]
            if excluded
            else []
        ),
        "minimum_extra_inr": 0,
        "alternatives": alternatives,
        "investigations": investigations,
        "needs_review": needs_review,
        "zero_effect_sensitivity": {
            "assumption": "Zero speed-change / zero crash-reduction sensitivity",
            "total_cost_inr": total_with_reserve,
            "note": "Planning points measure committee review priority only, never prevented crashes or financial ROI.",
        },
        "no_speed_data_supported": True,
    }


def solve_camera_extension(
    *,
    sites: str = "ABCDE",
    count: int = 3,
    pair_weights: dict[str, str | float | int],
    dry: list[str | float],
    stress: list[str | float],
    required_pair: str | None = None,
) -> dict[str, Any]:
    """Enumerate `count` of `sites` for evidence-gathering camera placement scenario.

    Uses Decimal arithmetic for exact precision before any display rounding.
    Only adjacent pairs count. Score = sum(weight * p_i * p_j).
    Maximize min(dry, stress), then dry, then alphabetical site string.
    Separate from budget priority points!
    """
    if count < 1 or count > len(sites):
        raise ValueError("count must satisfy 1 <= count <= len(sites).")
    if len(dry) != len(sites) or len(stress) != len(sites):
        raise ValueError("dry and stress probability lists must match sites length.")

    idx_map = {ch: i for i, ch in enumerate(sites)}
    dry_d = [Decimal(str(x)) for x in dry]
    stress_d = [Decimal(str(x)) for x in stress]
    for p in dry_d + stress_d:
        if p < Decimal("0") or p > Decimal("1"):
            raise ValueError(f"Probability {p} must be in [0, 1].")

    weights_d = {k: Decimal(str(v)) for k, v in pair_weights.items()}
    rows: list[dict[str, Any]] = []
    best_tuple = None
    best_row = None

    for comb in itertools.combinations(sites, count):
        label = "".join(comb)
        chosen = set(comb)
        if required_pair and not set(required_pair).issubset(chosen):
            continue
        dry_total = Decimal("0")
        stress_total = Decimal("0")
        pair_details = []
        for pair, wt in weights_d.items():
            if len(pair) == 2 and pair[0] in chosen and pair[1] in chosen:
                i0, i1 = idx_map[pair[0]], idx_map[pair[1]]
                pd = wt * dry_d[i0] * dry_d[i1]
                ps = wt * stress_d[i0] * stress_d[i1]
                dry_total += pd
                stress_total += ps
                pair_details.append({"pair": pair, "dry": float(pd), "stress": float(ps)})
        robust = min(dry_total, stress_total)
        # Maximize robust, then dry, then alphabetical smallest label
        key = (-robust, -dry_total, label)
        row = {
            "sites": label,
            "dry_score": float(dry_total),
            "stress_score": float(stress_total),
            "min_score": float(robust),
            "dry_exact": str(dry_total.normalize()),
            "stress_exact": str(stress_total.normalize()),
            "pairs": pair_details,
        }
        rows.append(row)
        if best_tuple is None or key < best_tuple:
            best_tuple = key
            best_row = row

    rows.sort(key=lambda r: (-Decimal(str(r["min_score"])), -Decimal(str(r["dry_score"])), r["sites"]))
    return {
        "separate_scenario": True,
        "required_pair": required_pair,
        "selected": best_row,
        "all_candidates": rows,
        "disclaimer": (
            "Assumed endpoint probabilities with independent endpoints measuring hypothetical "
            "evidence-gathering coverage only — NOT prevented crashes, NOT surveillance enforcement, "
            "and NOT combinable with budget priority points."
        ),
    }
