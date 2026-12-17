from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel
from typing import Optional, Dict, List, Any
from datetime import datetime, timedelta
import os
import re
from db.session import get_db
from models import Match, SystemSettings, LivestreamSponsor
from core.security import verify_password, create_access_token
from core.default_legal_texts import get_default_imprint, get_default_privacy, get_default_terms

router = APIRouter()

class PublicMatchOut(BaseModel):
    """Gibt nur die nötigsten, nicht-sensitiven Daten zurück."""
    name: str
    team_name: Optional[str]
    age_group: Optional[str]
    recording_date: Optional[datetime]

    class Config:
        orm_mode = True

class ShareLogin(BaseModel):
    password: str

class PublicLegalPagesOut(BaseModel):
    imprint_content: str
    privacy_content: str
    terms_content: str
    club_name: Optional[str] = ""
    contact_email: Optional[str] = ""
    address: Optional[str] = ""
    representative: Optional[str] = ""
    register_info: Optional[str] = ""
    updated_at: Optional[datetime] = None

@router.get("/share/{share_token}", response_model=PublicMatchOut)
async def get_public_match_info(share_token: str, db: Session = Depends(get_db)):
    """
    Gibt öffentliche Informationen zu einem geteilten Match zurück,
    damit die Login-Seite nicht komplett anonym ist.
    """
    match = db.query(Match).filter(Match.share_token == share_token).first()
    if not match:
        raise HTTPException(status_code=404, detail="Share link not found or invalid.")
    return match

@router.post("/share/{share_token}")
async def login_for_shared_match(share_token: str, form_data: ShareLogin, db: Session = Depends(get_db)):
    """
    Überprüft das Passwort für ein geteiltes Match und gibt einen
    zeitlich begrenzten JWT zurück, der nur für dieses Match gilt.
    """
    match = db.query(Match).filter(Match.share_token == share_token).first()
    if not match or not match.share_password:
        raise HTTPException(status_code=404, detail="Share link not found or invalid.")

    if not verify_password(form_data.password, match.share_password):
        raise HTTPException(status_code=400, detail="Incorrect password.")

    access_token_expires = timedelta(hours=12)
    access_token = create_access_token(
        data={"sub": f"shared_match_{match.id}"},
        expires_delta=access_token_expires,
        additional_claims={"shared_match_id": match.id}
    )
    return {"access_token": access_token, "token_type": "bearer"}


@router.get("/legal-pages", response_model=PublicLegalPagesOut)
def get_public_legal_pages(db: Session = Depends(get_db)):
    """
    Liefert die aktiven Rechtstexte (Impressum, Datenschutz, AGB).
    Falls der Admin noch keine individuellen Texte hinterlegt hat,
    wird automatisch das rechtssichere Standard-Template zurückgegeben.
    """
    settings = db.query(SystemSettings).first()

    club_name = getattr(settings, "legal_club_name", "") or ""
    contact_email = getattr(settings, "legal_contact_email", "") or ""
    address = getattr(settings, "legal_address", "") or ""
    representative = getattr(settings, "legal_representative", "") or ""
    register_info = getattr(settings, "legal_register_info", "") or ""

    custom_imprint = getattr(settings, "legal_imprint_content", None)
    custom_privacy = getattr(settings, "legal_privacy_content", None)
    custom_terms = getattr(settings, "legal_terms_content", None)

    imprint_content = custom_imprint.strip() if custom_imprint and custom_imprint.strip() else get_default_imprint(
        club_name=club_name,
        representative=representative,
        address=address,
        contact_email=contact_email,
        register_info=register_info
    )

    privacy_content = custom_privacy.strip() if custom_privacy and custom_privacy.strip() else get_default_privacy(
        club_name=club_name,
        contact_email=contact_email,
        address=address
    )

    terms_content = custom_terms.strip() if custom_terms and custom_terms.strip() else get_default_terms(
        club_name=club_name
    )

    return {
        "imprint_content": imprint_content,
        "privacy_content": privacy_content,
        "terms_content": terms_content,
        "club_name": club_name,
        "contact_email": contact_email,
        "address": address,
        "representative": representative,
        "register_info": register_info,
        "updated_at": getattr(settings, "updated_at", None)
    }


@router.get("/legal-templates")
def get_legal_templates(db: Session = Depends(get_db)):
    """
    Liefert die Standard-Vorlagen, z. B. wenn der Admin im Editor auf 'Standard-Vorlage laden' klickt.
    """
    settings = db.query(SystemSettings).first()
    club_name = getattr(settings, "legal_club_name", "") or ""
    contact_email = getattr(settings, "legal_contact_email", "") or ""
    address = getattr(settings, "legal_address", "") or ""
    representative = getattr(settings, "legal_representative", "") or ""
    register_info = getattr(settings, "legal_register_info", "") or ""

    return {
        "default_imprint": get_default_imprint(club_name, representative, address, contact_email, register_info),
        "default_privacy": get_default_privacy(club_name, contact_email, address),
        "default_terms": get_default_terms(club_name)
    }

import time
import urllib.request
import json

_last_streams_check_time = 0.0
_cached_active_streams = set()

def get_active_stream_names() -> set:
    global _last_streams_check_time, _cached_active_streams
    now = time.time()
    if now - _last_streams_check_time < 2.0:
        return _cached_active_streams

    _last_streams_check_time = now
    found = set()

    # 1. MediaMTX API pruefen (Port 9997)
    try:
        req = urllib.request.Request("http://127.0.0.1:9997/v3/paths/list", headers={"User-Agent": "FastAPI"})
        with urllib.request.urlopen(req, timeout=0.8) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode())
                for item in data.get("items", []):
                    if item.get("ready"):
                        raw_name = str(item.get("name", "")).strip().lower()
                        cleaned = raw_name.split("/")[-1]
                        if cleaned:
                            found.add(cleaned)
                            if cleaned in ["osmo4", "stream"]:
                                found.add("cam1")
    except Exception:
        pass

    # 2. Fallback: HLS Playlist Ports pruefen
    if not found:
        for probe_key in ["cam1", "stream", "osmo4"]:
            for probe_url in [f"http://127.0.0.1:8888/live/{probe_key}/index.m3u8", f"http://127.0.0.1:8888/{probe_key}/index.m3u8"]:
                try:
                    req = urllib.request.Request(probe_url, headers={"User-Agent": "FastAPI"})
                    with urllib.request.urlopen(req, timeout=0.5) as resp:
                        if resp.status == 200:
                            found.add(probe_key)
                            if probe_key in ["osmo4", "stream"]:
                                found.add("cam1")
                            break
                except Exception:
                    pass

    _cached_active_streams = found
    return _cached_active_streams

def extract_youtube_video_id(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    url = url.strip()
    if re.match(r"^[a-zA-Z0-9_-]{11}$", url):
        return url
    match = re.search(r"(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|live)\/|.*[?&]v=)|youtu\.be\/)([^\"&?\/\s]{11})", url)
    return match.group(1) if match else None

class StreamDetail(BaseModel):
    is_live: bool
    name: str
    url: str

class PublicSponsorOut(BaseModel):
    id: str
    name: str
    logo_url: str
    website_url: Optional[str] = None
    sort_order: int = 0

class PublicLivestreamOut(BaseModel):
    is_protected: bool
    title: str
    is_live: bool = False
    is_published: bool = False
    mode: str = "camera"
    youtube_url: Optional[str] = ""
    youtube_video_id: Optional[str] = ""
    buffer_seconds: int = 20
    active_stream_count: int = 0
    active_streams: List[str] = []
    streams: Dict[str, StreamDetail] = {}
    sponsors_enabled: bool = True
    sponsors_title: str = "Dieses Turnier wird präsentiert von:"
    sponsors_speed: int = 25
    sponsors: List[PublicSponsorOut] = []
    preview_title: Optional[str] = None
    preview_description: Optional[str] = None
    preview_image: Optional[str] = None
    tournament_enabled: bool = False
    tournament_id: Optional[str] = None
    tournament_mode: str = "native"
    tournament_highlight_team: Optional[str] = None
    tournament_show_scoreboard: bool = True

class LivestreamVerifyIn(BaseModel):
    password: str

@router.get("/livestream", response_model=PublicLivestreamOut)
def get_public_livestream_status(db: Session = Depends(get_db)):
    """
    Oeffentliche Status-Abfrage fuer den Livestream:
    Liefert Schutz-Status, Titel, Freigabe (is_published), Modus, YouTube-Infos, Puffer und den Stream.
    """
    settings = db.query(SystemSettings).first()
    is_protected = bool(getattr(settings, "livestream_is_protected", False)) if settings else False
    has_pass = bool(getattr(settings, "livestream_password", None)) if settings else False
    title = (getattr(settings, "livestream_title", None) or "MatchTrack Livestream") if settings else "MatchTrack Livestream"
    is_published = bool(getattr(settings, "livestream_is_published", False)) if settings else False
    raw_mode = getattr(settings, "livestream_mode", "camera") or "camera"
    mode = "youtube" if raw_mode == "youtube" else "camera"
    
    youtube_url = (getattr(settings, "livestream_youtube_url", None) or "") if settings else ""
    youtube_video_id = extract_youtube_video_id(youtube_url) or ""

    raw_buf = int(getattr(settings, "livestream_stitch_delay", 20) or 20) if settings else 20
    buffer_seconds = 20 if raw_buf < 10 else raw_buf
    cam1_name = getattr(settings, "livestream_cam1_name", "Kamera (Live)") or "Kamera (Live)"

    active_set = get_active_stream_names()
    cam_live = ("cam1" in active_set) or ("osmo4" in active_set) or ("stream" in active_set)

    if mode == "youtube":
        is_live = bool(youtube_video_id)
    else:
        is_live = cam_live

    cam_url = "/live/osmo4/index.m3u8" if ("osmo4" in active_set and "cam1" not in active_set) else "/live/cam1/index.m3u8"

    streams = {
        "cam1": StreamDetail(is_live=cam_live, name=cam1_name, url=cam_url),
        "stream": StreamDetail(is_live=cam_live, name=cam1_name, url=cam_url)
    }

    active_keys = [k for k, v in streams.items() if v.is_live]

    sponsors_enabled = bool(getattr(settings, "livestream_sponsors_enabled", True)) if settings else True
    sponsors_title = (getattr(settings, "livestream_sponsors_title", None) or "Dieses Turnier wird präsentiert von:") if settings else "Dieses Turnier wird präsentiert von:"
    sponsors_speed = int(getattr(settings, "livestream_sponsors_speed", 25) or 25) if settings else 25

    active_sponsors: List[PublicSponsorOut] = []
    if sponsors_enabled:
        s_list = db.query(LivestreamSponsor).filter(LivestreamSponsor.is_active == True).order_by(LivestreamSponsor.sort_order.asc(), LivestreamSponsor.created_at.asc()).all()
        active_sponsors = [
            PublicSponsorOut(
                id=s.id,
                name=s.name,
                logo_url=s.logo_url,
                website_url=s.website_url,
                sort_order=s.sort_order or 0
            ) for s in s_list
        ]

    from services.meinturnierplan_service import extract_tournament_id
    tournament_enabled = bool(getattr(settings, "livestream_tournament_enabled", False)) if settings else False
    raw_tournament_url = (getattr(settings, "livestream_tournament_url", None) or "") if settings else ""
    tournament_id = extract_tournament_id(raw_tournament_url)
    tournament_mode = (getattr(settings, "livestream_tournament_mode", "native") or "native") if settings else "native"
    tournament_highlight_team = (getattr(settings, "livestream_tournament_highlight_team", None) or None) if settings else None
    tournament_show_scoreboard = bool(getattr(settings, "livestream_tournament_show_scoreboard", True)) if settings else True

    return {
        "is_protected": is_protected and has_pass,
        "title": title,
        "is_live": is_live,
        "is_published": is_published,
        "mode": mode,
        "youtube_url": youtube_url,
        "youtube_video_id": youtube_video_id,
        "buffer_seconds": buffer_seconds,
        "active_stream_count": len(active_keys),
        "active_streams": active_keys,
        "streams": streams,
        "sponsors_enabled": sponsors_enabled,
        "sponsors_title": sponsors_title,
        "sponsors_speed": sponsors_speed,
        "sponsors": active_sponsors,
        "preview_title": getattr(settings, "livestream_preview_title", None) if settings else None,
        "preview_description": getattr(settings, "livestream_preview_description", None) if settings else None,
        "preview_image": getattr(settings, "livestream_preview_image", None) if settings else None,
        "tournament_enabled": tournament_enabled and bool(tournament_id),
        "tournament_id": tournament_id,
        "tournament_mode": tournament_mode,
        "tournament_highlight_team": tournament_highlight_team,
        "tournament_show_scoreboard": tournament_show_scoreboard
    }

@router.get("/livestream/tournament")
def get_public_livestream_tournament(db: Session = Depends(get_db)):
    """
    Liefert gecachte Live-Tabellen, Spielplan und aktuelles Spiel von MeinTurnierplan.de.
    """
    from services.meinturnierplan_service import extract_tournament_id, fetch_tournament_data

    settings = db.query(SystemSettings).first()
    enabled = bool(getattr(settings, "livestream_tournament_enabled", False)) if settings else False
    raw_url = (getattr(settings, "livestream_tournament_url", None) or "") if settings else ""
    tid = extract_tournament_id(raw_url)

    if not enabled or not tid:
        return {"enabled": False, "data": None}

    mode = (getattr(settings, "livestream_tournament_mode", "iframe") or "iframe") if settings else "iframe"
    highlight_team = (getattr(settings, "livestream_tournament_highlight_team", None) or None) if settings else None
    show_scoreboard = bool(getattr(settings, "livestream_tournament_show_scoreboard", True)) if settings else True

    iframe_urls = {
        "table": f"https://www.meinturnierplan.de/displayTable.php?id={tid}",
        "matches": f"https://www.meinturnierplan.de/displayMatches.php?id={tid}",
        "overview": f"https://www.meinturnierplan.de/showit.php?id={tid}",
    }

    # Im iFrame-Modus (Standard) direkt URLs liefern ohne serverseitigen CloudFront-Abruf
    if mode == "iframe":
        return {
            "enabled": True,
            "mode": "iframe",
            "highlight_team": highlight_team,
            "show_scoreboard": show_scoreboard,
            "data": None,
            "error": None,
            "iframe_urls": iframe_urls,
        }

    try:
        data = fetch_tournament_data(tid)
        return {
            "enabled": True,
            "mode": mode,
            "highlight_team": highlight_team,
            "show_scoreboard": show_scoreboard,
            "data": data,
            "error": None,
            "iframe_urls": iframe_urls,
        }
    except Exception as exc:
        return {
            "enabled": True,
            "mode": mode,
            "highlight_team": highlight_team,
            "show_scoreboard": show_scoreboard,
            "data": None,
            "error": str(exc),
            "iframe_urls": iframe_urls,
        }

@router.post("/livestream/verify")
def verify_livestream_password(data: LivestreamVerifyIn, db: Session = Depends(get_db)):
    """
    Überprüft das Passwort für den geschützten Livestream.
    """
    settings = db.query(SystemSettings).first()
    if not settings or not getattr(settings, "livestream_is_protected", False):
        return {"success": True}

    stored_password = getattr(settings, "livestream_password", "") or ""
    if not stored_password:
        return {"success": True}

    if data.password.strip() == stored_password.strip():
        return {"success": True}
    else:
        raise HTTPException(status_code=401, detail="Ungültiges Livestream-Passwort")


@router.post("/worker-tick")
def trigger_worker_tick(token: Optional[str] = None):
    """
    Shared-Hosting Cron-Fallback: Arbeitet genau einen anstehenden Worker-Job ab.
    Geschützt über WORKER_CRON_TOKEN aus backend/.env.
    """
    import hmac
    from services.worker_manager import process_one_worker_tick, BACKEND_DIR

    expected = os.environ.get("WORKER_CRON_TOKEN", "").strip()
    if not expected:
        env_path = os.path.join(BACKEND_DIR, ".env")
        if os.path.isfile(env_path):
            try:
                with open(env_path, "r", encoding="utf-8") as fh:
                    for line in fh:
                        if line.strip().startswith("WORKER_CRON_TOKEN="):
                            expected = line.strip().split("=", 1)[1].strip().strip('"')
                            break
            except OSError:
                pass

    if not expected or not token or not hmac.compare_digest(token.strip(), expected):
        raise HTTPException(status_code=403, detail="Ungültiger Worker-Token")

    return process_one_worker_tick()
