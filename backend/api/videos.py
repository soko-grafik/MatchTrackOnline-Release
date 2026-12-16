from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks, Body, Query
from sqlalchemy.orm import Session
from db.session import get_db
from models import Match, User, SystemSettings, Team, VideoChunk
from .dependencies import require_admin
from services.fisheye_service import get_preview_frame, process_fisheye_correction_task
from typing import List, Optional, Dict
from pydantic import BaseModel

router = APIRouter()

class CorrectionPoint(BaseModel):
    x: float
    y: float

class FisheyeCorrectionParams(BaseModel):
    method: str  # 'slider' or 'corners'
    k1: Optional[float] = 0.0
    k2: Optional[float] = 0.0
    points: Optional[List[CorrectionPoint]] = None
    auto_crop: Optional[bool] = True
    crop_percent: Optional[float] = 0.0

class VideoAdjustments(BaseModel):
    brightness: int
    contrast: int
    saturation: int
    hue: int

@router.get("/{match_id}/preview")
async def get_video_preview(match_id: str, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    """
    Gibt ein Vorschaubild (Base64) des Videos zurück.
    """
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match not found")
    
    base64_image = get_preview_frame(match_id)
    if not base64_image:
        raise HTTPException(status_code=500, detail="Could not extract preview frame")
    
    return {"image": base64_image}

@router.post("/{match_id}/correct-fisheye")
async def correct_fisheye(
    match_id: str, 
    params: FisheyeCorrectionParams,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db), 
    current_user: User = Depends(require_admin)
):
    """
    Startet die Fisheye-Korrektur als Hintergrundtask.
    """
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if settings and not settings.module_fisheye_enabled:
        raise HTTPException(status_code=400, detail="Fisheye-Korrektur-Modul ist in den System-Einstellungen deaktiviert.")

    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match not found")
    
    # Validation
    if params.method == 'corners' and (not params.points or len(params.points) != 4):
        raise HTTPException(status_code=400, detail="4 points required for corner method")
    
    # Start background task
    background_tasks.add_task(
        process_fisheye_correction_task, 
        match_id, 
        params.method, 
        params.dict()
    )
    
    return {"status": "success", "message": "Fisheye correction started in background."}

# ---------------------------------------------------------------------------
# 🎥 Highlights & Video-Anpassungen Endpunkte
# ---------------------------------------------------------------------------

@router.post("/matches/{match_id}/detect-highlights")
async def trigger_detect_highlights(
    match_id: str,
    background_tasks: BackgroundTasks,
    speed: str = Query("normal"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Startet die nachträgliche KI-Highlight-Erkennung für ein existierendes Video.
    `speed` waehlt die Geschwindigkeits-/Qualitaetsstufe: "fast" (grob & schnell),
    "normal" (Standard) oder "slow" (dichteste Abtastung & groesseres Modell fuer die
    beste Praezision). Ungueltige Werte fallen auf "normal" zurueck.
    """
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match nicht gefunden")

    from services.tracker_service import generate_highlights_for_existing_match, update_highlight_job_status
    speed_normalized = speed.lower() if speed and speed.lower() in ("fast", "normal", "slow") else "normal"
    update_highlight_job_status(match_id, "PROCESSING", 1.0, f"Bereite KI-Analyse vor (Stufe: {speed_normalized})...")
    background_tasks.add_task(generate_highlights_for_existing_match, match_id, speed_normalized)

    return {"status": "started", "message": f"KI-Highlight-Erkennung ({speed_normalized}) im Hintergrund gestartet.", "speed": speed_normalized}

@router.get("/matches/{match_id}/highlight-status")
async def get_match_highlight_status(
    match_id: str,
    db: Session = Depends(get_db)
):
    """
    Gibt den aktuellen Live-Status und Fortschritt der KI-Highlight-Erkennung zurück.
    """
    from services.tracker_service import get_highlight_job_status
    return get_highlight_job_status(match_id)


@router.post("/{match_id}/adjustments")
async def update_video_adjustments(
    match_id: str,
    adjustments: VideoAdjustments,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Aktualisiert die Farbanpassungswerte des Videos.
    """
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if settings and not settings.module_video_color_enabled:
        raise HTTPException(status_code=400, detail="Video-Farbanpassungs-Modul ist in den System-Einstellungen deaktiviert.")

    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match not found")
    
    match.video_brightness = adjustments.brightness
    match.video_contrast = adjustments.contrast
    match.video_saturation = adjustments.saturation
    match.video_hue = adjustments.hue
    
    db.commit()
    
    return {
        "status": "success", 
        "adjustments": {
            "brightness": match.video_brightness,
            "contrast": match.video_contrast,
            "saturation": match.video_saturation,
            "hue": match.video_hue
        }
    }



@router.post("/matches/{match_id}/repair-stream")
async def repair_match_video_stream(
    match_id: str,
    background_tasks: BackgroundTasks,
    stream_type: Optional[str] = Query(None, description="Optional: '16x9' oder '32x9' für gezielte Reparatur"),
    skip_abr: bool = Query(True, description="Nur schnellen Browser-kompatiblen HLS-Stream (Phase 1) ohne langwierige ABR-Qualitätsstufen erzeugen"),
    db: Session = Depends(get_db)
):
    """
    Prüft und repariert die Videospuren (H.264 8-Bit yuv420p & HLS ABR) eines Matches,
    falls im Player nur Ton ohne Bild wiedergegeben wird oder der Stream defekt ist.
    Optional kann per `stream_type` ('16x9' oder '32x9') gezielt ein einzelnes Video repariert werden.
    """
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match nicht gefunden")

    chunks = db.query(VideoChunk).filter(VideoChunk.match_id == match_id).all()
    if not chunks:
        raise HTTPException(status_code=404, detail="Keine Video-Chunks für dieses Match gefunden")

    if stream_type == "32x9":
        target_chunks = [c for c in chunks if "panorama_32x9" in (c.video_path or "")]
    elif stream_type == "16x9":
        target_chunks = [c for c in chunks if "panorama_32x9" not in (c.video_path or "")]
    else:
        target_chunks = chunks

    if not target_chunks:
        raise HTTPException(status_code=404, detail=f"Kein Video-Stream für Typ '{stream_type}' gefunden")

    from services.hls_service import generate_hls_playlist
    from services.cache_service import backend_cache
    for ch in target_chunks:
        ch.conversion_status = "processing"
        ch.conversion_progress = 5
        background_tasks.add_task(generate_hls_playlist, ch.id, None, skip_abr)
    db.commit()
    backend_cache.clear()

    return {
        "status": "started",
        "message": "Video-Konvertierung (H.264 8-Bit & HLS) zur Reparatur im Hintergrund gestartet.",
        "chunks_count": len(target_chunks),
        "stream_type": stream_type or "all"
    }


@router.post("/matches/{match_id}/cancel-hls")
async def cancel_match_hls_endpoint(
    match_id: str,
    current_user: User = Depends(require_admin)
):
    """
    Bricht laufende oder in der Queue hängengebliebene HLS-Konvertierungen für dieses Match ab.
    """
    from services.hls_service import cancel_match_hls_conversion
    from services.cache_service import backend_cache
    count = cancel_match_hls_conversion(match_id)
    backend_cache.clear()
    return {
        "status": "cancelled",
        "match_id": match_id,
        "cancelled_count": count,
        "message": f"HLS-Konvertierung für Match abgebrochen ({count} Task(s))."
    }


@router.post("/cancel-all-hls")
async def cancel_all_hls_endpoint(
    current_user: User = Depends(require_admin)
):
    """
    Bricht alle laufenden oder unvollständigen HLS-Konvertierungen ab und leert die Queue.
    """
    from services.hls_service import cancel_all_hls_conversions
    from services.cache_service import backend_cache
    count = cancel_all_hls_conversions()
    backend_cache.clear()
    return {
        "status": "cancelled_all",
        "cancelled_count": count,
        "message": f"Alle {count} HLS-Konvertierungen wurden abgebrochen und aus der Queue entfernt."
    }
