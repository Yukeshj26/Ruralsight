"""ClearCorner scenario presets, ablation ranking, and comparison helpers."""

from __future__ import annotations

from app.modules.visibility.projection import Obstacle, SceneGeometry, solve_visibility


def build_demo_obstacles() -> dict[str, Obstacle]:
    return {
        "bus": Obstacle(id="bus", side="right", x_min=9.0, x_max=19.0, y_min=2.0, y_max=4.5, label="Stopped bus", source="fixtures/case.json", origin="simulated"),
        "hedge": Obstacle(id="hedge", side="right", x_min=5.0, x_max=8.0, y_min=0.3, y_max=1.4, label="Roadside hedge", source="fixtures/case.json", origin="simulated"),
        "stall": Obstacle(id="stall", side="left", x_min=6.0, x_max=9.6, y_min=1.0, y_max=3.0, label="Market stall", source="fixtures/case.json", origin="simulated"),
    }


def demo_scene_preset(preset: str, moved_bus_offset_m: float = 22.0) -> SceneGeometry:
    obs_map = build_demo_obstacles()
    if preset == "pickup":
        chosen = (obs_map["bus"], obs_map["hedge"])
    elif preset == "market":
        chosen = (obs_map["bus"], obs_map["hedge"], obs_map["stall"])
    elif preset == "bus_moved":
        bus = obs_map["bus"]
        width = bus.x_max - bus.x_min
        moved = Obstacle(
            id=bus.id, side=bus.side,
            x_min=moved_bus_offset_m, x_max=moved_bus_offset_m + width,
            y_min=bus.y_min, y_max=bus.y_max,
            label=f"Bus moved ({moved_bus_offset_m:g} m)",
            source=bus.source, origin="assumed",
        )
        chosen = (moved, obs_map["hedge"])
    elif preset == "open":
        chosen = ()
    else:
        raise ValueError(f"Unknown preset '{preset}'.")
    return SceneGeometry(near_edge_m=5.0, right_lane_m=7.0, left_lane_m=11.0, window_m=40.0, obstacles=chosen)


def rank_single_object_toggles(scene: SceneGeometry) -> list[dict[str, object]]:
    """Toggle one obstacle off at a time and rank hypothetical changes by added uninterrupted m."""
    base = solve_visibility(scene)
    base_left = float(base["left"]["uninterrupted_m"])  # type: ignore[index]
    base_right = float(base["right"]["uninterrupted_m"])  # type: ignore[index]
    results: list[dict[str, object]] = []
    for obs in scene.obstacles:
        reduced = SceneGeometry(
            near_edge_m=scene.near_edge_m,
            right_lane_m=scene.right_lane_m,
            left_lane_m=scene.left_lane_m,
            window_m=scene.window_m,
            setback_m=scene.setback_m,
            obstacles=tuple(o for o in scene.obstacles if o.id != obs.id),
        )
        res = solve_visibility(reduced)
        new_left = float(res["left"]["uninterrupted_m"])  # type: ignore[index]
        new_right = float(res["right"]["uninterrupted_m"])  # type: ignore[index]
        gain_left = new_left - base_left
        gain_right = new_right - base_right
        results.append(
            {
                "removed_obstacle_id": obs.id,
                "label": obs.label,
                "side": obs.side,
                "added_left_m": gain_left,
                "added_right_m": gain_right,
                "total_added_m": gain_left + gain_right,
                "new_left_uninterrupted_m": new_left,
                "new_right_uninterrupted_m": new_right,
                "masked_by_overlap": (gain_left == 0.0 and gain_right == 0.0),
                "note": "No immediate gain — check overlapping obstructions." if (gain_left == 0.0 and gain_right == 0.0) else "Hypothetical change only; requires authority review.",
            }
        )
    results.sort(key=lambda r: (-float(r["total_added_m"]), str(r["removed_obstacle_id"])))
    return results


def compare_scenes(baseline: SceneGeometry, proposed: SceneGeometry) -> dict[str, object]:
    b = solve_visibility(baseline)
    p = solve_visibility(proposed)
    bl = float(b["left"]["uninterrupted_m"])  # type: ignore[index]
    br = float(b["right"]["uninterrupted_m"])  # type: ignore[index]
    pl = float(p["left"]["uninterrupted_m"])  # type: ignore[index]
    pr = float(p["right"]["uninterrupted_m"])  # type: ignore[index]
    return {
        "baseline": b,
        "proposed": p,
        "delta_left_m": pl - bl,
        "delta_right_m": pr - br,
        "note": "Modelled scenario difference only. A proposed change does not alter the observed site.",
    }
