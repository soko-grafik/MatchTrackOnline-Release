import json
import re
import time
import urllib.request
import urllib.parse
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

CACHE_TTL_SECONDS = 25
_TOURNAMENT_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}


def extract_tournament_id(url_or_id: Optional[str]) -> Optional[str]:
    """
    Extrahiert die MeinTurnierplan.de Turnier-ID aus einer URL oder direkten ID-Eingabe.
    Beispiele:
      - "1762507055" -> "1762507055"
      - "https://www.meinturnierplan.de/showit.php?id=1762507055" -> "1762507055"
      - "https://www.meinturnierplan.de/displayTable.php?id=1762507055&gr=1" -> "1762507055"
    """
    if not url_or_id:
        return None
    raw = url_or_id.strip()
    if not raw:
        return None

    # Direkte ID (nur Ziffern / alphanumerische Slugs)
    if re.fullmatch(r"[A-Za-z0-9_-]{4,32}", raw):
        return raw

    # URL-Parameter ?id=...
    try:
        parsed = urllib.parse.urlparse(raw)
        qs = urllib.parse.parse_qs(parsed.query)
        if "id" in qs and qs["id"]:
            candidate = qs["id"][0].strip()
            if re.fullmatch(r"[A-Za-z0-9_-]{4,32}", candidate):
                return candidate
    except Exception:
        pass

    # Fallback Regex für id=...
    match = re.search(r"[?&]id=([A-Za-z0-9_-]{4,32})", raw)
    if match:
        return match.group(1)

    return None


def _resolve_source_team(source: Optional[Dict[str, Any]], groups: List[Dict[str, Any]]) -> str:
    if not source or not isinstance(source, dict):
        return "TBD"
    stype = source.get("type")
    if stype == "group":
        g_idx = source.get("group")
        rank = source.get("rank")
        g_label = str(g_idx + 1) if isinstance(g_idx, int) else "?"
        if isinstance(g_idx, int) and 0 <= g_idx < len(groups):
            g_label = str(groups[g_idx].get("displayId", g_label))
        return f"{rank}. Gr. {g_label}"
    if stype == "winner":
        return f"Sieger Spiel {source.get('match', '?')}"
    if stype == "loser":
        return f"Verlierer Spiel {source.get('match', '?')}"
    return "TBD"


def _resolve_final_label(match: Dict[str, Any]) -> str:
    custom = (match.get("customName") or "").strip()
    if custom:
        return custom
    mm = match.get("modeMapping") or {}
    mtype = mm.get("type")
    mround = mm.get("round")
    if mtype == "knockout":
        if mround == 1:
            return "Finale"
        if mround == 2:
            return "Halbfinale"
        if mround == 4:
            return "Viertelfinale"
        if mround == 8:
            return "Achtelfinale"
    if mtype == "place":
        place = mm.get("place")
        if place:
            return f"Spiel um Platz {place}"
    return "Finalrunde"


def _extract_time_str(date_and_time: Optional[str]) -> str:
    if not date_and_time:
        return ""
    parts = str(date_and_time).strip().split(" ")
    if len(parts) >= 2:
        return parts[1][:5]
    return str(date_and_time)[:5]


def _safe_int(val: Any, default: int = 0) -> int:
    try:
        if val is None:
            return default
        s = str(val).strip()
        if not s:
            return default
        return int(s)
    except Exception:
        return default


def _normalize_tournament_json(tid: str, raw: Dict[str, Any]) -> Dict[str, Any]:
    participants_map: Dict[str, str] = {}
    raw_participants = raw.get("participants") or {}
    if isinstance(raw_participants, dict):
        for pid, pinfo in raw_participants.items():
            if isinstance(pinfo, dict):
                participants_map[str(pid)] = str(pinfo.get("name") or f"Team {pid}")
            else:
                participants_map[str(pid)] = str(pinfo)

    raw_groups = raw.get("groups") or []
    raw_tables = raw.get("groupRankTables") or []
    raw_courts = raw.get("courts") or []
    show_courts = bool(raw.get("showCourts", False))

    groups_out: List[Dict[str, Any]] = []
    for idx, g_table in enumerate(raw_tables):
        g_display = str(idx + 1)
        if idx < len(raw_groups) and isinstance(raw_groups[idx], dict):
            g_display = str(raw_groups[idx].get("displayId") or g_display)
        group_name = f"Gruppe {g_display}" if len(g_display) <= 3 else g_display

        standings: List[Dict[str, Any]] = []
        if isinstance(g_table, list):
            for row in g_table:
                if not isinstance(row, dict):
                    continue
                pid = str(row.get("participant", ""))
                standings.append({
                    "rank": _safe_int(row.get("rank")),
                    "team_id": pid,
                    "team": participants_map.get(pid, f"Team {pid}"),
                    "played": _safe_int(row.get("gameCount")),
                    "won": _safe_int(row.get("winCount")),
                    "drawn": _safe_int(row.get("drawCount")),
                    "lost": _safe_int(row.get("loseCount")),
                    "goals_for": _safe_int(row.get("ownGoalCount")),
                    "goals_against": _safe_int(row.get("opponentGoalCount")),
                    "goal_diff": _safe_int(row.get("goalDifference")),
                    "points": str(row.get("points") if row.get("points") is not None else "0"),
                })

        groups_out.append({
            "index": idx,
            "display_id": g_display,
            "name": group_name,
            "standings": standings,
        })

    def _get_court_name(court_id: Any) -> Optional[str]:
        if not show_courts or court_id is None:
            return None
        try:
            c_idx = int(court_id)
            if 0 <= c_idx < len(raw_courts) and isinstance(raw_courts[c_idx], dict):
                return f"Feld {raw_courts[c_idx].get('displayId', c_idx + 1)}"
        except Exception:
            pass
        return None

    matches_out: List[Dict[str, Any]] = []

    # 1. Gruppenspiele
    for m in (raw.get("groupMatches") or []):
        if not isinstance(m, dict):
            continue
        g_idx = m.get("groupId")
        g_name = "Vorrunde"
        if isinstance(g_idx, int) and 0 <= g_idx < len(groups_out):
            g_name = groups_out[g_idx]["name"]

        h_id = str(m.get("homeParticipant", ""))
        a_id = str(m.get("awayParticipant", ""))
        s1 = m.get("score1")
        s2 = m.get("score2")
        has_score = (s1 is not None and str(s1).strip() != "") and (s2 is not None and str(s2).strip() != "")
        is_active = bool(m.get("isActive", False))

        if is_active:
            status = "live"
        elif has_score:
            status = "finished"
        else:
            status = "upcoming"

        matches_out.append({
            "id": str(m.get("gameId", "")),
            "display_id": str(m.get("displayId", "")),
            "phase": "group",
            "group_index": g_idx if isinstance(g_idx, int) else None,
            "group_name": g_name,
            "court": _get_court_name(m.get("courtId")),
            "time": _extract_time_str(m.get("dateAndTime")),
            "date_and_time": str(m.get("dateAndTime") or ""),
            "home_team": participants_map.get(h_id, f"Team {h_id}" if h_id else "TBD"),
            "away_team": participants_map.get(a_id, f"Team {a_id}" if a_id else "TBD"),
            "home_score": str(s1).strip() if has_score else None,
            "away_score": str(s2).strip() if has_score else None,
            "is_active": is_active,
            "with_extra_time": False,
            "with_penalty_shootout": False,
            "status": status,
        })

    # 2. Finalspiele
    for m in (raw.get("finalMatches") or []):
        if not isinstance(m, dict):
            continue
        h_raw = m.get("homeParticipant")
        a_raw = m.get("awayParticipant")
        h_name = participants_map.get(str(h_raw)) if h_raw is not None else None
        a_name = participants_map.get(str(a_raw)) if a_raw is not None else None
        if not h_name:
            h_name = _resolve_source_team(m.get("sourceTeam1"), raw_groups)
        if not a_name:
            a_name = _resolve_source_team(m.get("sourceTeam2"), raw_groups)

        s1 = m.get("score1")
        s2 = m.get("score2")
        has_score = (s1 is not None and str(s1).strip() != "") and (s2 is not None and str(s2).strip() != "")
        is_active = bool(m.get("isActive", False))

        if is_active:
            status = "live"
        elif has_score:
            status = "finished"
        else:
            status = "upcoming"

        matches_out.append({
            "id": str(m.get("gameId", "")),
            "display_id": str(m.get("displayId", "")),
            "phase": "final",
            "group_index": None,
            "group_name": _resolve_final_label(m),
            "court": _get_court_name(m.get("courtId")),
            "time": _extract_time_str(m.get("dateAndTime")),
            "date_and_time": str(m.get("dateAndTime") or ""),
            "home_team": h_name,
            "away_team": a_name,
            "home_score": str(s1).strip() if has_score else None,
            "away_score": str(s2).strip() if has_score else None,
            "is_active": is_active,
            "with_extra_time": bool(m.get("withExtraTime", False)),
            "with_penalty_shootout": bool(m.get("withPenaltyShootout", False)),
            "status": status,
        })

    # Endplatzierungen
    final_ranking: List[Dict[str, Any]] = []
    for r in (raw.get("finalRankTable") or []):
        if isinstance(r, dict):
            pid = str(r.get("participant", ""))
            final_ranking.append({
                "rank": int(r.get("rank", 0) or 0),
                "team": participants_map.get(pid, f"Team {pid}"),
            })

    # Aktuelles Spiel ermitteln:
    # 1) Letztes Spiel mit is_active=True
    # 2) Sonst erstes anstehendes Spiel (upcoming)
    # 3) Sonst letztes beendetes Spiel (z.B. Finale nach Turnierende)
    active_matches = [m for m in matches_out if m["is_active"]]
    upcoming_matches = [m for m in matches_out if m["status"] == "upcoming"]
    finished_matches = [m for m in matches_out if m["status"] == "finished"]

    current_match = None
    if active_matches:
        current_match = active_matches[-1]
    elif upcoming_matches:
        current_match = upcoming_matches[0]
    elif finished_matches:
        current_match = finished_matches[-1]

    # Location formatieren
    loc = raw.get("location") or {}
    loc_parts = [p for p in [loc.get("name"), loc.get("city")] if p]
    location_str = ", ".join(loc_parts)

    presenter = raw.get("presenter") or {}

    return {
        "tournament_id": tid,
        "name": str(raw.get("name") or f"Turnier {tid}"),
        "location": location_str,
        "presenter": str(presenter.get("name") or ""),
        "polling_seconds": max(15, min(60, int(raw.get("polling", 30) or 30))),
        "show_courts": show_courts,
        "groups": groups_out,
        "matches": matches_out,
        "final_ranking": final_ranking,
        "current_match": current_match,
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "stale": False,
        "iframe_urls": {
            "table": f"https://www.meinturnierplan.de/displayTable.php?id={tid}",
            "matches": f"https://www.meinturnierplan.de/displayMatches.php?id={tid}",
            "overview": f"https://www.meinturnierplan.de/showit.php?id={tid}",
        },
    }


def fetch_tournament_data(url_or_id: str, force_refresh: bool = False) -> Dict[str, Any]:
    """
    Ruft strukturierte Live-Turnierdaten von MeinTurnierplan.de (json/json.php) ab.
    Nutzt einen In-Memory-Cache (25s TTL), um auch bei vielen Zuschauern stabil & schnell zu bleiben.
    """
    tid = extract_tournament_id(url_or_id)
    if not tid:
        raise ValueError("Ungültige MeinTurnierplan.de URL oder Turnier-ID.")

    now = time.time()
    cached = _TOURNAMENT_CACHE.get(tid)
    if not force_refresh and cached is not None:
        cached_at, cached_data = cached
        if (now - cached_at) < CACHE_TTL_SECONDS:
            return cached_data

    candidate_urls = [
        (
            f"https://www.meinturnierplan.de/json/json.php?id={urllib.parse.quote(tid)}",
            f"https://www.meinturnierplan.de/showit.php?id={urllib.parse.quote(tid)}",
        ),
        (
            f"https://www.meinturnierplan.ch/json/json.php?id={urllib.parse.quote(tid)}",
            f"https://www.meinturnierplan.ch/showit.php?id={urllib.parse.quote(tid)}",
        ),
    ]

    last_exc: Optional[Exception] = None
    for url, referer in candidate_urls:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "de-DE,de;q=0.9,en;q=0.8",
                "Referer": referer,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                if resp.status != 200:
                    raise RuntimeError(f"HTTP {resp.status} von MeinTurnierplan.de")
                raw_bytes = resp.read()
                raw_text = raw_bytes.decode("utf-8", errors="replace").strip()
                if not raw_text or not raw_text.startswith("{"):
                    raise ValueError("Turnier wurde bei MeinTurnierplan.de nicht gefunden oder liefert kein JSON.")
                raw_json = json.loads(raw_text)
                if not raw_json.get("id") and not raw_json.get("name"):
                    raise ValueError("Turnier-ID existiert bei MeinTurnierplan.de nicht.")

                normalized = _normalize_tournament_json(tid, raw_json)
                _TOURNAMENT_CACHE[tid] = (now, normalized)
                return normalized
        except Exception as exc:
            last_exc = exc
            continue

    # Falls wir einen älteren Cache-Stand haben, diesen als stale zurückgeben statt Absturz
    if cached is not None:
        _, stale_data = cached
        return {**stale_data, "stale": True}
    raise RuntimeError(f"Abruf von MeinTurnierplan.de fehlgeschlagen: {last_exc}")
