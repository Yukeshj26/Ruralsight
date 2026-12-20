"""Pure speed-independent inspection screening worklist ordering."""

from __future__ import annotations

VULNERABLE_USER_KEYWORDS = {
    "schoolchildren",
    "pedestrians",
    "children",
    "elderly",
    "two-wheeler riders",
    "two-wheelers",
    "riders",
    "cyclists",
    "vendors",
    "farm workers",
}


def is_vulnerable_user_group(users: list[str]) -> bool:
    for u in users:
        token = u.strip().lower()
        if token in VULNERABLE_USER_KEYWORDS or any(k in token for k in ("school", "pedestrian", "child", "rider", "vendor", "farm")):
            return True
    return False


def build_screening_worklist(
    sites: list[dict[str, object]],
    concerns: list[dict[str, object]],
    *,
    has_visibility_site_ids: set[str] | None = None,
    has_gps_site_ids: set[str] | None = None,
    has_verified_limit: bool = False,
) -> dict[str, object]:
    """Order sites/issues transparently without speed data or probabilities.

    Priority tiers:
    1. Confirmed issue involving vulnerable road users
    2. Other confirmed defects
    3. Open / unverified reports awaiting survey
    Tie-breakers: oldest age first (ascending created_at), then ascending site_code.

    Unobserved conditions are tracked separately in `needs_evidence`.
    """
    vis_ids = has_visibility_site_ids or set()
    gps_ids = has_gps_site_ids or set()
    site_map = {str(s["id"]): s for s in sites}

    worklist: list[dict[str, object]] = []
    needs_evidence: list[dict[str, object]] = []

    for c in concerns:
        state = str(c.get("state", "reported"))
        if state == "rejected":
            continue
        site = site_map.get(str(c.get("site_id")))
        if site is None:
            continue
        users = list(site.get("users") or [])  # type: ignore[arg-type]
        vuln = is_vulnerable_user_group([str(u) for u in users])
        if state in {"confirmed", "proposed", "approved"} and vuln:
            tier = 1
            reason = f"Confirmed issue involving vulnerable users ({', '.join(str(u) for u in users)})"
        elif state in {"confirmed", "proposed", "approved"}:
            tier = 2
            reason = "Confirmed defect awaiting action"
        elif state == "reported":
            tier = 3
            reason = "Unverified report awaiting site survey"
        else:
            tier = 4
            reason = f"Status: {state}"

        worklist.append(
            {
                "concern_id": c["id"],
                "site_id": site["id"],
                "site_code": site["code"],
                "site_name": site["name"],
                "subject": c["subject"],
                "state": state,
                "origin": c.get("origin", "assumed"),
                "night_status": c.get("night", "unknown"),
                "vulnerable_users": vuln,
                "users": users,
                "tier": tier,
                "reason": reason,
                "created_at": str(c.get("created_at", "")),
                "has_gps": str(site["id"]) in gps_ids,
                "has_visibility_layout": str(site["id"]) in vis_ids,
            }
        )
        if str(c.get("night", "unknown")) == "unknown":
            needs_evidence.append(
                {
                    "site_id": site["id"],
                    "site_code": site["code"],
                    "site_name": site["name"],
                    "gap_type": "night_visibility_unknown",
                    "reason": "Daylight or baseline record cannot establish night visibility.",
                    "recommended_action": "Schedule a night visibility inspection.",
                }
            )

    worklist.sort(key=lambda item: (int(item["tier"]), str(item["created_at"]), str(item["site_code"]), str(item["concern_id"])))

    # Site-level missing evidence checks (never render unobserved sites as low risk!)
    for s in sorted(sites, key=lambda x: str(x["code"])):
        sid = str(s["id"])
        if not any(w["site_id"] == sid for w in worklist):
            needs_evidence.append(
                {
                    "site_id": sid,
                    "site_code": s["code"],
                    "site_name": s["name"],
                    "gap_type": "uninspected_site",
                    "reason": "No confirmed defect or field report recorded yet. Absence of evidence is not low risk.",
                    "recommended_action": "Conduct an initial site inspection.",
                }
            )
        if sid not in vis_ids:
            needs_evidence.append(
                {
                    "site_id": sid,
                    "site_code": s["code"],
                    "site_name": s["name"],
                    "gap_type": "no_visibility_layout",
                    "reason": "No junction sight-line layout saved for this site.",
                    "recommended_action": "Measure corner obstructions and run ClearCorner.",
                }
            )
        if sid not in gps_ids:
            needs_evidence.append(
                {
                    "site_id": sid,
                    "site_code": s["code"],
                    "site_name": s["name"],
                    "gap_type": "no_gps_coverage",
                    "reason": "Optional bus GPS speed data is absent; inspections remain available.",
                    "recommended_action": "Continue manual inspection or add optional speed study.",
                }
            )

    if not has_verified_limit:
        needs_evidence.append(
            {
                "site_id": None,
                "site_code": "CORRIDOR",
                "site_name": "All corridor sites",
                "gap_type": "verified_legal_limit_missing",
                "reason": "No verified legal speed limit (source, direction, vehicle class, effective date) is recorded. Only planning target comparisons are allowed.",
                "recommended_action": "Obtain official speed-limit notification from the road authority.",
            }
        )

    return {
        "worklist": worklist,
        "needs_evidence": needs_evidence,
        "ordering_rule": (
            "1: Confirmed + vulnerable users; 2: Other confirmed defects; "
            "3: Open/unverified reports; ties by age then site code. No crash probabilities."
        ),
    }
