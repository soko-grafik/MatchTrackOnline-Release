import os
import glob
import shutil
import uuid
import hashlib
import secrets
import subprocess
import traceback
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, BackgroundTasks
from sqlalchemy.orm import Session
from typing import List, Optional, Dict, Any
from datetime import datetime, timedelta
from fastapi.responses import Response

from db.session import get_db, BASE_DIR, UPLOAD_DIR
from models import User, UserRole, Match, VideoChunk, SystemSettings, HeatmapStatus, StitchingStatus, Team, MatchEvent, TacticsBoard, TrainingSession, PlayerEvaluation, UserActivityLog, SystemLog, LivestreamRecording, ApiKey, LivestreamSponsor
from pydantic import BaseModel
from .dependencies import require_admin
from core.security import get_password_hash
from services.notification_service import notify_user_approved, notify_users_new_video
from services.thumbnail_service import generate_thumbnail
from services.hls_service import generate_hls_playlist

from services.backup_service import generate_sql_dump, upload_to_ftp, run_ftp_backup_job
from services.logger_service import create_system_log, generate_test_logs
from services.stream_recorder import start_recording, stop_recording, get_active_recording_status
from services.live_stitcher import start_stitching, stop_stitching, is_stitching_active

router = APIRouter()

class TeamOut(BaseModel):
    id: str
    name: str
    age_group: Optional[str] = None
    can_edit: Optional[bool] = True

    class Config:
        orm_mode = True

class TeamPermissionItem(BaseModel):
    team_id: str
    can_edit: bool = True

class UserOut(BaseModel):
    id: str
    username: str
    email: str
    role: UserRole
    is_approved: bool
    created_at: datetime
    last_login: Optional[datetime] = None
    teams: List[TeamOut] = []
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    module_permissions: Optional[dict] = {}

    class Config:
        orm_mode = True

class UserTeamsUpdate(BaseModel):
    team_ids: Optional[List[str]] = None
    teams: Optional[List[TeamPermissionItem]] = None

class RoleUpdate(BaseModel):
    role: UserRole

class ModulePermissionsUpdate(BaseModel):
    module_permissions: dict

class ApprovalUpdate(BaseModel):
    is_approved: bool

class SystemSettingsOut(BaseModel):
    id: Optional[int] = 1
    module_stitching_enabled: Optional[bool] = True
    module_heatmap_enabled: Optional[bool] = True
    module_video_color_enabled: Optional[bool] = True
    module_hls_enabled: Optional[bool] = True
    module_fisheye_enabled: Optional[bool] = True
    module_ai_assistant_enabled: Optional[bool] = True
    default_resolution: Optional[str] = "1080p"
    default_video_quality: Optional[str] = "High"
    default_storage_path: Optional[str] = "uploads"
    auto_hls_conversion: Optional[bool] = True
    auto_stitching: Optional[bool] = False
    show_push_test_button: Optional[bool] = False
    show_match_cleanup_button: Optional[bool] = False
    smtp_enabled: Optional[bool] = False
    smtp_host: Optional[str] = "smtp.example.com"
    smtp_port: Optional[int] = 587
    smtp_user: Optional[str] = ""
    smtp_password: Optional[str] = ""
    smtp_sender_email: Optional[str] = "noreply@matchtrack.de"
    smtp_sender_name: Optional[str] = "MatchTracker Online"
    smtp_use_tls: Optional[bool] = True

    ftp_enabled: Optional[bool] = False
    ftp_host: Optional[str] = ""
    ftp_port: Optional[int] = 21
    ftp_user: Optional[str] = ""
    ftp_password: Optional[str] = ""
    ftp_path: Optional[str] = "/backups"
    ftp_auto_backup: Optional[bool] = False
    ftp_backup_schedule: Optional[str] = "DAILY"
    ftp_last_backup_at: Optional[datetime] = None
    ftp_last_backup_status: Optional[str] = "NO_BACKUP_YET"
    legal_imprint_content: Optional[str] = None
    legal_privacy_content: Optional[str] = None
    legal_terms_content: Optional[str] = None
    legal_club_name: Optional[str] = ""
    legal_contact_email: Optional[str] = ""
    legal_address: Optional[str] = ""
    legal_representative: Optional[str] = ""
    legal_register_info: Optional[str] = ""
    weather_enabled: Optional[bool] = True
    weather_location_name: Optional[str] = "Vereinsgelände"
    weather_address: Optional[str] = ""
    weather_city: Optional[str] = ""
    weather_postal_code: Optional[str] = ""
    weather_latitude: Optional[float] = 52.52
    weather_longitude: Optional[float] = 13.41
    weather_warning_enabled: Optional[bool] = True
    weather_temp_threshold: Optional[float] = 5.0
    weather_wind_threshold: Optional[float] = 50.0
    weather_warn_rain: Optional[bool] = True
    weather_warn_snow: Optional[bool] = True
    weather_notify_push: Optional[bool] = True
    weather_notify_email: Optional[bool] = True
    weather_weekly_report_enabled: Optional[bool] = True
    weather_weekly_report_time: Optional[str] = "07:00"
    weather_weekly_report_recipients: Optional[str] = "trainers"
    weather_weekly_report_sent_at: Optional[datetime] = None
    attendance_start_date: Optional[datetime] = None
    attendance_default_type: Optional[str] = "TRAINING"
    attendance_slide_interval: Optional[int] = 2

    class Config:
        orm_mode = True


class SystemSettingsUpdate(BaseModel):
    module_stitching_enabled: Optional[bool] = None
    module_heatmap_enabled: Optional[bool] = None
    module_video_color_enabled: Optional[bool] = None
    module_hls_enabled: Optional[bool] = None
    module_fisheye_enabled: Optional[bool] = None
    module_ai_assistant_enabled: Optional[bool] = None
    default_resolution: Optional[str] = None
    default_video_quality: Optional[str] = None
    default_storage_path: Optional[str] = None
    auto_hls_conversion: Optional[bool] = None
    auto_stitching: Optional[bool] = None
    show_push_test_button: Optional[bool] = None
    show_match_cleanup_button: Optional[bool] = None
    smtp_enabled: Optional[bool] = None
    smtp_host: Optional[str] = None
    smtp_port: Optional[int] = None
    smtp_user: Optional[str] = None
    smtp_password: Optional[str] = None
    smtp_sender_email: Optional[str] = None
    smtp_sender_name: Optional[str] = None
    smtp_use_tls: Optional[bool] = None

    ftp_enabled: Optional[bool] = None
    ftp_host: Optional[str] = None
    ftp_port: Optional[int] = None
    ftp_user: Optional[str] = None
    ftp_password: Optional[str] = None
    ftp_path: Optional[str] = None
    ftp_auto_backup: Optional[bool] = None
    ftp_backup_schedule: Optional[str] = None
    legal_imprint_content: Optional[str] = None
    legal_privacy_content: Optional[str] = None
    legal_terms_content: Optional[str] = None
    legal_club_name: Optional[str] = None
    legal_contact_email: Optional[str] = None
    legal_address: Optional[str] = None
    legal_representative: Optional[str] = None
    legal_register_info: Optional[str] = None
    weather_enabled: Optional[bool] = None
    weather_location_name: Optional[str] = None
    weather_address: Optional[str] = None
    weather_city: Optional[str] = None
    weather_postal_code: Optional[str] = None
    weather_latitude: Optional[float] = None
    weather_longitude: Optional[float] = None
    weather_warning_enabled: Optional[bool] = None
    weather_temp_threshold: Optional[float] = None
    weather_wind_threshold: Optional[float] = None
    weather_warn_rain: Optional[bool] = None
    weather_warn_snow: Optional[bool] = None
    weather_notify_push: Optional[bool] = None
    weather_notify_email: Optional[bool] = None
    weather_weekly_report_enabled: Optional[bool] = None
    weather_weekly_report_time: Optional[str] = None
    weather_weekly_report_recipients: Optional[str] = None
    attendance_start_date: Optional[datetime] = None
    attendance_default_type: Optional[str] = None
    attendance_slide_interval: Optional[int] = None

from .dependencies import require_admin, require_viewer
from services.cache_service import backend_cache

@router.get("/settings", response_model=SystemSettingsOut)
def get_settings(db: Session = Depends(get_db), current_user: User = Depends(require_viewer)):
    cached = backend_cache.get("system_settings")
    if cached is not None:
        return cached

    try:
        settings = db.query(SystemSettings).first()
        if not settings:
            settings = SystemSettings(id=1)
            db.add(settings)
            db.commit()
            db.refresh(settings)

        # Fallback values for nullable columns
        changed = False
        if settings.module_stitching_enabled is None: settings.module_stitching_enabled = True; changed = True
        if settings.module_heatmap_enabled is None: settings.module_heatmap_enabled = True; changed = True
        if settings.module_video_color_enabled is None: settings.module_video_color_enabled = True; changed = True
        if settings.module_hls_enabled is None: settings.module_hls_enabled = True; changed = True
        if settings.module_fisheye_enabled is None: settings.module_fisheye_enabled = True; changed = True
        if settings.module_ai_assistant_enabled is None: settings.module_ai_assistant_enabled = True; changed = True
        if not settings.default_resolution: settings.default_resolution = "1080p"; changed = True
        if not settings.default_video_quality: settings.default_video_quality = "High"; changed = True
        if not settings.default_storage_path: settings.default_storage_path = "uploads"; changed = True
        if settings.auto_hls_conversion is None: settings.auto_hls_conversion = True; changed = True
        if settings.auto_stitching is None: settings.auto_stitching = False; changed = True
        if settings.show_push_test_button is None: settings.show_push_test_button = False; changed = True
        if settings.show_match_cleanup_button is None: settings.show_match_cleanup_button = False; changed = True
        if getattr(settings, "attendance_default_type", None) is None: settings.attendance_default_type = "TRAINING"; changed = True
        if getattr(settings, "attendance_slide_interval", None) is None: settings.attendance_slide_interval = 2; changed = True

        if changed:
            try:
                db.commit()
                db.refresh(settings)
            except Exception:
                db.rollback()

        backend_cache.set("system_settings", settings, ttl_seconds=300)
        return settings
    except Exception as e:
        import traceback
        print(f"[Admin Settings Error] {e}")
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"SystemSettings error: {str(e)}")



@router.put("/settings", response_model=SystemSettingsOut)
def update_settings(settings_update: SystemSettingsUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)
    
    update_data = settings_update.dict(exclude_unset=True)
    for key, value in update_data.items():
        setattr(settings, key, value)
    
    db.commit()
    db.refresh(settings)
    backend_cache.invalidate("system_settings")
    return settings

class TestEmailRequest(BaseModel):
    email: Optional[str] = None
    smtp_enabled: Optional[bool] = None
    smtp_host: Optional[str] = None
    smtp_port: Optional[int] = None
    smtp_user: Optional[str] = None
    smtp_password: Optional[str] = None
    smtp_sender_email: Optional[str] = None
    smtp_sender_name: Optional[str] = None
    smtp_use_tls: Optional[bool] = None

@router.post("/test-email")
def send_test_email(payload: TestEmailRequest = TestEmailRequest(), db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    target_email = payload.email if payload and payload.email else current_user.email
    if not target_email:
        raise HTTPException(status_code=400, detail="Keine Ziel-E-Mail-Adresse angegeben.")
    
    from services.notification_service import send_email
    subject = "MatchTracker: SMTP Test-E-Mail"
    body = f"Hallo {current_user.username},\n\nDies ist eine Test-E-Mail von deinem MatchTracker System.\nDeine SMTP-Konfiguration funktioniert einwandfrei!\n\nDein MatchTracker System"
    
    custom_cfg = None
    if payload and payload.smtp_host:
        custom_cfg = payload.dict(exclude_unset=True)

    try:
        send_email(target_email, subject, body, db, custom_cfg=custom_cfg)
        return {"status": "success", "message": "Thumbnails regeneration queued"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# --- Database Backup Endpoints ---

@router.get("/backup/download-sql")
def download_sql_backup(current_user: User = Depends(require_admin)):
    """
    Generiert und streamed einen vollständigen SQLite SQL-Dump als Download-Datei.
    """
    try:
        sql_dump = generate_sql_dump()
        timestamp = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
        filename = f"matchtrack_backup_{timestamp}.sql"

        return Response(
            content=sql_dump.encode('utf-8'),
            media_type="application/sql",
            headers={"Content-Disposition": f"attachment; filename={filename}"}
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Fehler beim Erstellen des SQL-Dumps: {str(e)}")


@router.get("/backup/scopes")
def get_backup_scopes(current_user: User = Depends(require_admin)):
    """Gibt alle verfügbaren Export-/Import-Module (Scopes) zurück."""
    from services.backup_service import BACKUP_SCOPES
    return [
        {"key": k, "label": v["label"], "description": v["description"]}
        for k, v in BACKUP_SCOPES.items()
    ]


@router.get("/backup/export")
def export_full_backup(
    scopes: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Exportiert ausgewählte Module (Datenbank + optional Uploads) als ZIP-Archiv."""
    from services.backup_service import export_to_zip
    try:
        scope_list = [s.strip() for s in scopes.split(",") if s.strip()] if scopes else None
        zip_bytes, filename = export_to_zip(db, scope_list)
        return Response(
            content=zip_bytes,
            media_type="application/zip",
            headers={"Content-Disposition": f"attachment; filename={filename}"},
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Fehler beim Export: {str(e)}")


@router.post("/backup/inspect")
async def inspect_backup_archive(
    file: UploadFile = File(...),
    current_user: User = Depends(require_admin),
):
    """Analysiert ein hochgeladenes Backup-ZIP und gibt enthaltene Module & Datensatz-Zahlen zurück."""
    from services.backup_service import inspect_backup
    try:
        zip_bytes = await file.read()
        return inspect_backup(zip_bytes)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Fehler beim Prüfen des Backups: {str(e)}")


@router.post("/backup/import")
async def import_full_backup(
    file: UploadFile = File(...),
    scopes: Optional[str] = Form(None),
    confirm_overwrite: bool = Form(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Importiert ausgewählte Module aus einem Backup-ZIP in die aktuelle Instanz."""
    if not confirm_overwrite:
        raise HTTPException(status_code=400, detail="Bitte bestätige das Überschreiben (confirm_overwrite=true).")
    from services.backup_service import import_from_zip
    try:
        zip_bytes = await file.read()
        scope_list = [s.strip() for s in scopes.split(",") if s.strip()] if scopes else None
        return import_from_zip(db, zip_bytes, scope_list)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Fehler beim Import: {str(e)}")


@router.post("/backup/trigger-ftp")
def trigger_ftp_backup(db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    """
    Führt sofort ein manuelles FTP-Backup mit den in SystemSettings gespeicherten FTP-Zugangsdaten aus.
    """
    try:
        res = run_ftp_backup_job(db)
        return res
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class TestFtpRequest(BaseModel):
    host: str
    port: Optional[int] = 21
    user: str
    password: Optional[str] = ""
    path: Optional[str] = "/backups"


@router.post("/backup/test-ftp")
def test_ftp_connection(payload: TestFtpRequest, current_user: User = Depends(require_admin)):
    """
    Testet die FTP-Verbindung und Zugangsdaten.
    """
    try:
        test_content = f"-- MatchTrack FTP Test {datetime.utcnow().isoformat()}".encode('utf-8')
        upload_to_ftp(
            host=payload.host,
            port=payload.port or 21,
            user=payload.user,
            password=payload.password or "",
            remote_path=payload.path or "/backups",
            filename=".matchtrack_ftp_test.txt",
            content=test_content
        )
        return {"status": "success", "message": "FTP-Verbindung und Schreibrechte erfolgreich getestet!"}
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"FTP-Verbindung fehlgeschlagen: {str(e)}")

class UserCreateAdmin(BaseModel):
    username: str
    email: str
    password: str
    role: UserRole = UserRole.TRAINER
    first_name: str
    last_name: str
    team_ids: List[str] = []

@router.post("/users", response_model=UserOut, status_code=201)
def admin_create_user(user: UserCreateAdmin, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    # Check if user already exists
    db_user = db.query(User).filter(User.username == user.username).first()
    if db_user:
        raise HTTPException(status_code=400, detail="Username already registered")
    db_email = db.query(User).filter(User.email == user.email).first()
    if db_email:
        raise HTTPException(status_code=400, detail="Email already registered")

    hashed_password = get_password_hash(user.password)
    new_user = User(
        id=str(uuid.uuid4()),
        username=user.username,
        email=user.email,
        hashed_password=hashed_password,
        role=user.role,
        first_name=user.first_name,
        last_name=user.last_name,
        is_approved=1 # Admins created users are auto-approved
    )
    if user.team_ids:
        teams = db.query(Team).filter(Team.id.in_(user.team_ids)).all()
        new_user.teams = teams

    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    new_user.is_approved = bool(new_user.is_approved)
    return new_user

@router.get("/users", response_model=List[UserOut])
def get_all_users(db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    from sqlalchemy import text
    users = db.query(User).all()
    # Query all user_team permissions map
    ut_rows = db.execute(text("SELECT user_id, team_id, can_edit FROM user_teams")).fetchall()
    perm_map = {(row[0], row[1]): bool(row[2]) if row[2] is not None else True for row in ut_rows}

    result = []
    for u in users:
        teams_out = []
        for t in u.teams:
            teams_out.append({
                "id": t.id,
                "name": t.name,
                "age_group": t.age_group,
                "can_edit": perm_map.get((u.id, t.id), True)
            })
        
        user_dict = {
            "id": u.id,
            "username": u.username,
            "email": u.email,
            "role": u.role,
            "is_approved": bool(u.is_approved),
            "created_at": u.created_at,
            "last_login": u.last_login,
            "teams": teams_out,
            "first_name": u.first_name,
            "last_name": u.last_name,
            "module_permissions": u.module_permissions or {}
        }
        result.append(user_dict)

    return result

@router.get("/online-stats")
def get_online_stats(db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    """
    Liefert für Admins die Anzahl der aktuell aktiven Benutzer (Login/Aktivität in den letzten 15 Minuten).
    """
    try:
        cutoff = datetime.utcnow() - timedelta(minutes=15)
        online_users = db.query(User).filter(User.last_login >= cutoff).all()
        return {
            "online_count": len(online_users),
            "online_users": [
                {
                    "id": u.id,
                    "username": u.username,
                    "first_name": u.first_name,
                    "last_name": u.last_name,
                    "last_login": u.last_login
                }
                for u in online_users
            ]
        }
    except Exception as e:
        import traceback
        print(f"[Admin Online-Stats Error] {e}")
        traceback.print_exc()
        return {"online_count": 0, "online_users": []}


@router.put("/users/{user_id}/approve", response_model=UserOut)
def update_user_approval(user_id: str, approval: ApprovalUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    user_to_update = db.query(User).filter(User.id == user_id).first()
    if not user_to_update:
        raise HTTPException(status_code=404, detail="User not found")

    was_already_approved = bool(user_to_update.is_approved)
    user_to_update.is_approved = 1 if approval.is_approved else 0
    db.commit()
    db.refresh(user_to_update)

    if approval.is_approved and not was_already_approved:
        try:
            notify_user_approved(user_to_update, db)
        except Exception as e:
            print(f"Error sending approval notification: {e}")

    user_to_update.is_approved = bool(user_to_update.is_approved)
    return user_to_update

@router.put("/users/{user_id}/role", response_model=UserOut)
def update_user_role(user_id: str, role_update: RoleUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    user_to_update = db.query(User).filter(User.id == user_id).first()
    if not user_to_update:
        raise HTTPException(status_code=404, detail="User not found")

    if user_to_update.id == current_user.id and role_update.role != UserRole.ADMIN:
        raise HTTPException(status_code=400, detail="Admins cannot demote themselves.")

    user_to_update.role = role_update.role
    db.commit()
    db.refresh(user_to_update)
    return user_to_update

@router.put("/users/{user_id}/permissions", response_model=UserOut)
def update_user_module_permissions(
    user_id: str,
    perm_update: ModulePermissionsUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    user_to_update = db.query(User).filter(User.id == user_id).first()
    if not user_to_update:
        raise HTTPException(status_code=404, detail="User not found")

    user_to_update.module_permissions = perm_update.module_permissions
    db.commit()
    db.refresh(user_to_update)
    user_to_update.is_approved = bool(user_to_update.is_approved)
    return user_to_update

@router.put("/users/{user_id}/teams", response_model=UserOut)
def update_user_teams(user_id: str, teams_update: UserTeamsUpdate, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    from sqlalchemy import text
    user_to_update = db.query(User).filter(User.id == user_id).first()
    if not user_to_update:
        raise HTTPException(status_code=404, detail="User not found")

    # Determine teams and permissions
    perm_dict = {}
    if teams_update.teams is not None:
        target_team_ids = [item.team_id for item in teams_update.teams]
        perm_dict = {item.team_id: item.can_edit for item in teams_update.teams}
    elif teams_update.team_ids is not None:
        target_team_ids = teams_update.team_ids
        perm_dict = {tid: True for tid in target_team_ids}
    else:
        target_team_ids = []

    teams = db.query(Team).filter(Team.id.in_(target_team_ids)).all()
    user_to_update.teams = teams
    db.commit()

    # Update can_edit column in user_teams table for each assigned team
    for tid, can_edit in perm_dict.items():
        db.execute(
            text("UPDATE user_teams SET can_edit = :can_edit WHERE user_id = :uid AND team_id = :tid"),
            {"can_edit": 1 if can_edit else 0, "uid": user_id, "tid": tid}
        )
    db.commit()
    db.refresh(user_to_update)

    # Re-build output with permissions
    teams_out = []
    for t in user_to_update.teams:
        teams_out.append({
            "id": t.id,
            "name": t.name,
            "age_group": t.age_group,
            "can_edit": perm_dict.get(t.id, True)
        })

    user_dict = {
        "id": user_to_update.id,
        "username": user_to_update.username,
        "email": user_to_update.email,
        "role": user_to_update.role,
        "is_approved": bool(user_to_update.is_approved),
        "created_at": user_to_update.created_at,
        "last_login": user_to_update.last_login,
        "teams": teams_out,
        "first_name": user_to_update.first_name,
        "last_name": user_to_update.last_name,
        "module_permissions": user_to_update.module_permissions or {}
    }
    return user_dict

@router.delete("/users/{user_id}", status_code=204)
def delete_user(user_id: str, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    user_to_delete = db.query(User).filter(User.id == user_id).first()
    if not user_to_delete:
        raise HTTPException(status_code=404, detail="User not found")

    if user_to_delete.id == current_user.id:
        raise HTTPException(status_code=400, detail="Admins cannot delete their own account.")

    db.delete(user_to_delete)
    db.commit()
    return {"status": "success", "message": f"User {user_id} deleted"}

@router.delete("/matches/{match_id}", status_code=204)
def delete_match(match_id: str, db: Session = Depends(get_db), current_user: User = Depends(require_admin)):
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match not found")

    match_folder = os.path.join(UPLOAD_DIR, match_id)
    db.delete(match)
    db.commit()

    if os.path.exists(match_folder):
        try:
            shutil.rmtree(match_folder)
        except Exception as e:
            print(f"ERROR: Failed to delete files for match {match_id}: {e}")

    return {"status": "success", "message": f"Match {match_id} and all data deleted"}

# --- Manual Match Upload for Admins ---

@router.post("/matches", status_code=201)
async def upload_full_match(
    background_tasks: BackgroundTasks,
    name: str = Form(...),
    team_name: Optional[str] = Form(None),
    team_id: Optional[str] = Form(None),
    category: Optional[str] = Form("Punktspiel"),
    age_group: Optional[str] = Form(None),
    recording_date: Optional[str] = Form(None),
    notify_user_ids: Optional[str] = Form(None), # Comma separated list of user IDs
    aspect_ratio: Optional[str] = Form("16:9"), # "16:9", "32:9", "dual"
    skip_conversion: Optional[bool] = Form(False),
    video_file: Optional[UploadFile] = File(None),
    video_file_16x9: Optional[UploadFile] = File(None),
    video_file_32x9: Optional[UploadFile] = File(None),
    tracking_file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    # 0. Load System Settings
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)
        db.commit()
        db.refresh(settings)

    match_id = str(uuid.uuid4())
    
    # 1. Metadaten vorbereiten
    rec_date_dt = None
    if recording_date:
        try:
            rec_date_dt = datetime.fromisoformat(recording_date)
        except Exception as e:
            print(f"Error parsing recording date: {e}")

    eff_team_name = team_name
    if team_id:
        team_ids = [tid.strip() for tid in team_id.split(",") if tid.strip()]
        if team_ids:
            matched_teams = db.query(Team).filter(Team.id.in_(team_ids)).all()
            if matched_teams and not eff_team_name:
                team_map = {t.id: t.name for t in matched_teams}
                ordered_names = [team_map[tid] for tid in team_ids if tid in team_map]
                eff_team_name = ", ".join(ordered_names)

    # 2. Match SOFORT in der Datenbank anlegen
    new_match = Match(
        id=match_id,
        name=name,
        team_name=eff_team_name,
        team_id=team_id,
        category=category if category else "Punktspiel",
        age_group=age_group,
        recording_date=rec_date_dt,
        video_quality=settings.default_video_quality, # Use default from settings
        stitching_status="NONE",
        stitching_time_offset=0
    )
    db.add(new_match)
    db.commit()
    db.refresh(new_match)

    try:
        # 3. Ordner und Pfade vorbereiten
        match_folder = os.path.join(UPLOAD_DIR, match_id)
        os.makedirs(match_folder, exist_ok=True)

        is_pano = aspect_ratio in ["panorama", "pano", "32:9", "32x9"]
        file_16x9 = video_file_16x9 or (video_file if not is_pano else None)
        file_32x9 = video_file_32x9 or (video_file if is_pano else None)

        if not file_16x9 and not file_32x9:
            raise HTTPException(status_code=400, detail="Mindestens eine Videodatei (Standard oder Panorama) muss hochgeladen werden.")

        chunks_created = []

        # 4. 16:9 Video verarbeiten
        if file_16x9:
            fn_16x9 = f"raw_{uuid.uuid4()}_{file_16x9.filename}"
            path_16x9_abs = os.path.join(match_folder, fn_16x9)
            with open(path_16x9_abs, "wb") as buffer:
                shutil.copyfileobj(file_16x9.file, buffer)

            size_16x9_mb = int(os.path.getsize(path_16x9_abs) / (1024 * 1024))
            chunk_16x9 = VideoChunk(
                match_id=match_id,
                video_path=f"uploads/{match_id}/{fn_16x9}",
                file_size_mb=size_16x9_mb,
                conversion_status="processing" if settings.auto_hls_conversion else "pending",
                conversion_progress=0
            )
            if tracking_file:
                tracking_filename = f"{uuid.uuid4()}_{tracking_file.filename}"
                tracking_path_abs = os.path.join(match_folder, tracking_filename)
                with open(tracking_path_abs, "wb") as buffer:
                    shutil.copyfileobj(tracking_file.file, buffer)
                chunk_16x9.tracking_path = f"uploads/{match_id}/{tracking_filename}"

            db.add(chunk_16x9)
            db.commit()
            db.refresh(chunk_16x9)
            chunks_created.append(chunk_16x9)

        # 5. 32:9 Video verarbeiten
        if file_32x9:
            fn_32x9 = "panorama_32x9.mp4"
            path_32x9_abs = os.path.join(match_folder, fn_32x9)
            with open(path_32x9_abs, "wb") as buffer:
                shutil.copyfileobj(file_32x9.file, buffer)

            size_32x9_mb = int(os.path.getsize(path_32x9_abs) / (1024 * 1024))
            chunk_32x9 = VideoChunk(
                match_id=match_id,
                video_path=f"uploads/{match_id}/{fn_32x9}",
                file_size_mb=size_32x9_mb,
                conversion_status="processing" if settings.auto_hls_conversion else "pending",
                conversion_progress=0
            )
            if tracking_file and not file_16x9:
                tracking_filename = f"{uuid.uuid4()}_{tracking_file.filename}"
                tracking_path_abs = os.path.join(match_folder, tracking_filename)
                with open(tracking_path_abs, "wb") as buffer:
                    shutil.copyfileobj(tracking_file.file, buffer)
                chunk_32x9.tracking_path = f"uploads/{match_id}/{tracking_filename}"

            db.add(chunk_32x9)
            db.commit()
            db.refresh(chunk_32x9)
            chunks_created.append(chunk_32x9)

        # 6. Thumbnail Generierung starten
        background_tasks.add_task(generate_thumbnail, match_id)
        
        # 7. HLS Konvertierung für alle Chunks anstoßen
        if settings.module_hls_enabled and settings.auto_hls_conversion:
            for ch in chunks_created:
                background_tasks.add_task(generate_hls_playlist, ch.id, None, skip_conversion)

        # 8. Benachrichtigungen senden
        if notify_user_ids:
            user_id_list = [uid.strip() for uid in notify_user_ids.split(",") if uid.strip()]
            if user_id_list:
                background_tasks.add_task(notify_users_new_video, user_id_list, match_id, name, db)

        return {"status": "success", "message": f"Match {match_id} created successfully.", "match_id": match_id}

    except Exception as e:
        error_msg = f"Fehler beim Verarbeiten der Dateien für Match {match_id}: {str(e)}"
        print(error_msg)
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=error_msg)

@router.post("/matches/{match_id}/replace-video", status_code=200)
async def replace_match_video(
    match_id: str,
    background_tasks: BackgroundTasks,
    name: Optional[str] = Form(None),
    team_name: Optional[str] = Form(None),
    team_id: Optional[str] = Form(None),
    category: Optional[str] = Form(None),
    age_group: Optional[str] = Form(None),
    recording_date: Optional[str] = Form(None),
    aspect_ratio: Optional[str] = Form("16:9"),
    skip_conversion: Optional[bool] = Form(False),
    video_file: Optional[UploadFile] = File(None),
    video_file_16x9: Optional[UploadFile] = File(None),
    video_file_32x9: Optional[UploadFile] = File(None),
    tracking_file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Ersetzt oder erweitert das Video eines existierenden Matches (16:9 Standard, 32:9 Panorama oder Dual).
    Unterstützt das gezielte Ersetzen einzelner Video-Perspektiven oder das nachträgliche Hinzufügen einer weiteren Perspektive.
    Aktualisiert gleichzeitig übergebene Match-Metadaten.
    """
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match nicht gefunden.")

    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)
        db.commit()
        db.refresh(settings)

    try:
        # 1. Match-Metadaten aktualisieren falls übermittelt
        if name and name.strip():
            match.name = name.strip()
        if team_name is not None:
            match.team_name = team_name
        if team_id is not None:
            match.team_id = team_id
        if category is not None:
            match.category = category
        if age_group is not None:
            match.age_group = age_group
        if recording_date:
            try:
                clean_date = recording_date.replace("Z", "+00:00")
                match.recording_date = datetime.fromisoformat(clean_date)
            except Exception as de:
                print(f"Warnung: recording_date konnte nicht geparst werden ({recording_date}): {de}")

        match_folder = os.path.join(UPLOAD_DIR, match_id)
        os.makedirs(match_folder, exist_ok=True)

        is_pano = aspect_ratio in ["panorama", "pano", "32:9", "32x9"]
        file_16x9 = video_file_16x9 or (video_file if not is_pano else None)
        file_32x9 = video_file_32x9 or (video_file if is_pano else None)

        # Wenn weder Video noch Tracking hochgeladen wird, nur Metadaten speichern
        if not file_16x9 and not file_32x9 and not tracking_file:
            db.commit()
            return {"status": "success", "message": "Match-Metadaten erfolgreich aktualisiert.", "match_id": match_id}

        existing_chunks = db.query(VideoChunk).filter(VideoChunk.match_id == match_id).all()
        chunks_created = []

        # 2. 16:9 Standard-Video ersetzen / anlegen
        if file_16x9:
            old_std_chunks = [c for c in existing_chunks if "panorama_32x9" not in (c.video_path or "")]
            for old_c in old_std_chunks:
                if old_c.video_path:
                    old_file_abs = os.path.join(BASE_DIR, old_c.video_path.replace('backend/', '', 1))
                    if os.path.exists(old_file_abs):
                        try:
                            os.remove(old_file_abs)
                        except Exception as e:
                            print(f"Fehler beim Löschen des alten Standard-Videos {old_file_abs}: {e}")
                    old_base = os.path.splitext(os.path.basename(old_file_abs))[0]
                    old_abr = os.path.join(match_folder, f"{old_base}_abr")
                    if os.path.exists(old_abr):
                        shutil.rmtree(old_abr, ignore_errors=True)
                    old_temp = os.path.join(match_folder, f"{old_base}_temp_hls.m3u8")
                    if os.path.exists(old_temp):
                        try:
                            os.remove(old_temp)
                        except Exception:
                            pass
                    for ts in glob.glob(os.path.join(match_folder, f"{old_base}_temp_*.ts")):
                        try:
                            os.remove(ts)
                        except Exception:
                            pass
                db.delete(old_c)

            fn_16x9 = f"raw_{uuid.uuid4()}_{file_16x9.filename}"
            path_16x9_abs = os.path.join(match_folder, fn_16x9)
            with open(path_16x9_abs, "wb") as buffer:
                shutil.copyfileobj(file_16x9.file, buffer)

            size_16x9_mb = int(os.path.getsize(path_16x9_abs) / (1024 * 1024))
            chunk_16x9 = VideoChunk(
                match_id=match_id,
                video_path=f"uploads/{match_id}/{fn_16x9}",
                file_size_mb=size_16x9_mb,
                conversion_status="processing" if settings.auto_hls_conversion else "pending",
                conversion_progress=0
            )
            if tracking_file:
                tracking_filename = f"{uuid.uuid4()}_{tracking_file.filename}"
                tracking_path_abs = os.path.join(match_folder, tracking_filename)
                with open(tracking_path_abs, "wb") as buffer:
                    shutil.copyfileobj(tracking_file.file, buffer)
                chunk_16x9.tracking_path = f"uploads/{match_id}/{tracking_filename}"

            db.add(chunk_16x9)
            db.commit()
            db.refresh(chunk_16x9)
            chunks_created.append(chunk_16x9)

        # 3. 32:9 Panorama-Video ersetzen / anlegen
        if file_32x9:
            old_pano_chunks = [c for c in existing_chunks if "panorama_32x9" in (c.video_path or "")]
            for old_c in old_pano_chunks:
                if old_c.video_path:
                    old_file_abs = os.path.join(BASE_DIR, old_c.video_path.replace('backend/', '', 1))
                    if os.path.exists(old_file_abs):
                        try:
                            os.remove(old_file_abs)
                        except Exception as e:
                            print(f"Fehler beim Löschen des alten Panorama-Videos {old_file_abs}: {e}")
                    old_base = os.path.splitext(os.path.basename(old_file_abs))[0]
                    old_abr = os.path.join(match_folder, f"{old_base}_abr")
                    if os.path.exists(old_abr):
                        shutil.rmtree(old_abr, ignore_errors=True)
                    old_temp = os.path.join(match_folder, f"{old_base}_temp_hls.m3u8")
                    if os.path.exists(old_temp):
                        try:
                            os.remove(old_temp)
                        except Exception:
                            pass
                    for ts in glob.glob(os.path.join(match_folder, f"{old_base}_temp_*.ts")):
                        try:
                            os.remove(ts)
                        except Exception:
                            pass
                db.delete(old_c)

            pano_fixed_path = os.path.join(match_folder, "panorama_32x9.mp4")
            if os.path.exists(pano_fixed_path):
                try:
                    os.remove(pano_fixed_path)
                except Exception:
                    pass

            fn_32x9 = "panorama_32x9.mp4"
            path_32x9_abs = os.path.join(match_folder, fn_32x9)
            with open(path_32x9_abs, "wb") as buffer:
                shutil.copyfileobj(file_32x9.file, buffer)

            size_32x9_mb = int(os.path.getsize(path_32x9_abs) / (1024 * 1024))
            chunk_32x9 = VideoChunk(
                match_id=match_id,
                video_path=f"uploads/{match_id}/{fn_32x9}",
                file_size_mb=size_32x9_mb,
                conversion_status="processing" if settings.auto_hls_conversion else "pending",
                conversion_progress=0
            )
            if tracking_file and not file_16x9:
                tracking_filename = f"{uuid.uuid4()}_{tracking_file.filename}"
                tracking_path_abs = os.path.join(match_folder, tracking_filename)
                with open(tracking_path_abs, "wb") as buffer:
                    shutil.copyfileobj(tracking_file.file, buffer)
                chunk_32x9.tracking_path = f"uploads/{match_id}/{tracking_filename}"

            db.add(chunk_32x9)
            db.commit()
            db.refresh(chunk_32x9)
            chunks_created.append(chunk_32x9)

        match.stitching_status = StitchingStatus.NONE
        db.commit()

        # 4. Hintergrundtasks starten
        if chunks_created:
            background_tasks.add_task(generate_thumbnail, match_id)
            if settings.module_hls_enabled and settings.auto_hls_conversion:
                for ch in chunks_created:
                    background_tasks.add_task(generate_hls_playlist, ch.id, None, skip_conversion)

        return {"status": "success", "message": "Video(s) & Match erfolgreich aktualisiert.", "match_id": match_id}

    except Exception as e:
        error_msg = f"Fehler beim Ersetzen/Aktualisieren des Videos für Match {match_id}: {str(e)}"
        print(error_msg)
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail=error_msg)

@router.delete("/matches/{match_id}/streams/{stream_id}", status_code=200)
async def delete_match_stream(
    match_id: str,
    stream_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Löscht eine einzelne Videospur (Standard oder Panorama) aus einem Match.
    Entfernt die zugehörigen Dateien (Raw-Video, HLS-Segmentierung etc.) und DB-Einträge (VideoChunk),
    behält jedoch das Match, Events, Kommentare und die andere Videospur bei.
    """
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match nicht gefunden.")

    is_pano = stream_id.lower() in ["32x9", "panorama", "pano", "32:9"]
    is_std = stream_id.lower() in ["16x9", "standard", "std", "16:9"]

    if not is_pano and not is_std:
        raise HTTPException(status_code=400, detail="Ungültiger stream_id. Erlaubt sind '16x9', 'standard', '32x9', 'panorama'.")

    match_folder = os.path.join(UPLOAD_DIR, match_id)
    chunks = db.query(VideoChunk).filter(VideoChunk.match_id == match_id).all()

    if is_std:
        std_chunks = [c for c in chunks if "panorama_32x9" not in (c.video_path or "")]
        for c in std_chunks:
            if c.video_path:
                file_abs = os.path.join(BASE_DIR, c.video_path.replace('backend/', '', 1))
                if os.path.exists(file_abs):
                    try:
                        os.remove(file_abs)
                    except Exception as e:
                        print(f"Fehler beim Löschen des Standard-Videos {file_abs}: {e}")

                base_name = os.path.splitext(os.path.basename(file_abs))[0]
                abr_dir = os.path.join(match_folder, f"{base_name}_abr")
                if os.path.exists(abr_dir):
                    shutil.rmtree(abr_dir, ignore_errors=True)
                temp_m3u8 = os.path.join(match_folder, f"{base_name}_temp_hls.m3u8")
                if os.path.exists(temp_m3u8):
                    try:
                        os.remove(temp_m3u8)
                    except Exception:
                        pass
                for ts in glob.glob(os.path.join(match_folder, f"{base_name}_temp_*.ts")):
                    try:
                        os.remove(ts)
                    except Exception:
                        pass
            db.delete(c)

    if is_pano:
        pano_chunks = [c for c in chunks if "panorama_32x9" in (c.video_path or "")]
        for c in pano_chunks:
            if c.video_path:
                file_abs = os.path.join(BASE_DIR, c.video_path.replace('backend/', '', 1))
                if os.path.exists(file_abs):
                    try:
                        os.remove(file_abs)
                    except Exception as e:
                        print(f"Fehler beim Löschen des Panorama-Videos {file_abs}: {e}")

                base_name = os.path.splitext(os.path.basename(file_abs))[0]
                abr_dir = os.path.join(match_folder, f"{base_name}_abr")
                if os.path.exists(abr_dir):
                    shutil.rmtree(abr_dir, ignore_errors=True)
                temp_m3u8 = os.path.join(match_folder, f"{base_name}_temp_hls.m3u8")
                if os.path.exists(temp_m3u8):
                    try:
                        os.remove(temp_m3u8)
                    except Exception:
                        pass
                for ts in glob.glob(os.path.join(match_folder, f"{base_name}_temp_*.ts")):
                    try:
                        os.remove(ts)
                    except Exception:
                        pass
            db.delete(c)

        pano_fixed_path = os.path.join(match_folder, "panorama_32x9.mp4")
        if os.path.exists(pano_fixed_path):
            try:
                os.remove(pano_fixed_path)
            except Exception:
                pass
        pano_abr = os.path.join(match_folder, "panorama_32x9_abr")
        if os.path.exists(pano_abr):
            shutil.rmtree(pano_abr, ignore_errors=True)

    db.commit()

    # Thumbnail aktualisieren, falls noch ein Video vorhanden ist
    remaining_chunks = db.query(VideoChunk).filter(VideoChunk.match_id == match_id).all()
    has_remaining_pano = os.path.exists(os.path.join(match_folder, "panorama_32x9.mp4")) or any("panorama_32x9" in (c.video_path or "") for c in remaining_chunks)
    has_remaining_std = any("panorama_32x9" not in (c.video_path or "") for c in remaining_chunks)

    if has_remaining_std or has_remaining_pano:
        background_tasks.add_task(generate_thumbnail, match_id)

    stream_label = "Panorama" if is_pano else "Standard"
    return {
        "status": "success",
        "message": f"{stream_label}-Video erfolgreich gelöscht.",
        "match_id": match_id,
        "remaining_streams": {
            "has_16x9": has_remaining_std,
            "has_32x9": has_remaining_pano
        }
    }

class ConvertStreamTypeRequest(BaseModel):
    new_type: str # "16x9", "32x9", "standard", "panorama"

@router.post("/matches/{match_id}/streams/{stream_id}/convert-type", status_code=200)
async def convert_match_stream_type(
    match_id: str,
    stream_id: str,
    req: ConvertStreamTypeRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Ändert den Typ einer Videospur zwischen Standard (16:9) und Panorama (32:9).
    Benennt die Dateien auf der Festplatte um und aktualisiert die DB-Einträge.
    """
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match nicht gefunden.")

    source_is_pano = stream_id.lower() in ["32x9", "panorama", "pano", "32:9"]
    source_is_std = stream_id.lower() in ["16x9", "standard", "std", "16:9"]

    target_is_pano = req.new_type.lower() in ["32x9", "panorama", "pano", "32:9"]
    target_is_std = req.new_type.lower() in ["16x9", "standard", "std", "16:9"]

    if not source_is_pano and not source_is_std:
        raise HTTPException(status_code=400, detail="Ungültiger Ausgangs-Stream (Erlaubt: '16x9', '32x9').")

    if not target_is_pano and not target_is_std:
        raise HTTPException(status_code=400, detail="Ungültiger Ziel-Typ (Erlaubt: '16x9', '32x9').")

    if source_is_pano == target_is_pano:
        return {"status": "success", "message": "Typ ist bereits zugewiesen.", "new_type": "32x9" if target_is_pano else "16x9"}

    match_folder = os.path.join(UPLOAD_DIR, match_id)
    chunks = db.query(VideoChunk).filter(VideoChunk.match_id == match_id).all()

    has_existing_pano = os.path.exists(os.path.join(match_folder, "panorama_32x9.mp4")) or any("panorama_32x9" in (c.video_path or "") for c in chunks)
    has_existing_std = any("panorama_32x9" not in (c.video_path or "") for c in chunks)

    # 1. Umwandlung von Standard (16:9) -> Panorama (32:9)
    if source_is_std and target_is_pano:
        if has_existing_pano:
            raise HTTPException(status_code=400, detail="Für dieses Match existiert bereits ein Panorama-Video (32:9). Bitte lösche oder ersetze dieses zuerst.")

        std_chunk = next((c for c in chunks if "panorama_32x9" not in (c.video_path or "")), None)
        if not std_chunk:
            raise HTTPException(status_code=404, detail="Kein Standard-Video für dieses Match gefunden.")

        old_video_rel = std_chunk.video_path
        old_video_abs = os.path.join(BASE_DIR, old_video_rel.replace('backend/', '', 1)) if old_video_rel else None
        new_video_abs = os.path.join(match_folder, "panorama_32x9.mp4")

        if old_video_abs and os.path.exists(old_video_abs):
            try:
                shutil.move(old_video_abs, new_video_abs)
            except Exception as e:
                print(f"[ConvertStream] Fehler beim Umbenennen der Videodatei: {e}")
                shutil.copy2(old_video_abs, new_video_abs)
                try:
                    os.remove(old_video_abs)
                except Exception:
                    pass

        # ABR / HLS Ordner umbenennen falls vorhanden
        if old_video_abs:
            old_base = os.path.splitext(os.path.basename(old_video_abs))[0]
            old_abr = os.path.join(match_folder, f"{old_base}_abr")
            new_abr = os.path.join(match_folder, "panorama_32x9_abr")
            if os.path.exists(old_abr) and not os.path.exists(new_abr):
                try:
                    shutil.move(old_abr, new_abr)
                except Exception as e:
                    print(f"[ConvertStream] Fehler beim Umbenennen von ABR: {e}")

        std_chunk.video_path = f"uploads/{match_id}/panorama_32x9.mp4"
        db.commit()

    # 2. Umwandlung von Panorama (32:9) -> Standard (16:9)
    elif source_is_pano and target_is_std:
        if has_existing_std:
            raise HTTPException(status_code=400, detail="Für dieses Match existiert bereits ein Standard-Video (16:9). Bitte lösche oder ersetze dieses zuerst.")

        pano_chunk = next((c for c in chunks if "panorama_32x9" in (c.video_path or "")), None)
        pano_fixed_abs = os.path.join(match_folder, "panorama_32x9.mp4")
        new_video_abs = os.path.join(match_folder, "standard_16x9.mp4")

        source_abs = None
        if pano_chunk and pano_chunk.video_path:
            source_abs = os.path.join(BASE_DIR, pano_chunk.video_path.replace('backend/', '', 1))
        if not source_abs or not os.path.exists(source_abs):
            if os.path.exists(pano_fixed_abs):
                source_abs = pano_fixed_abs

        if source_abs and os.path.exists(source_abs):
            try:
                shutil.move(source_abs, new_video_abs)
            except Exception as e:
                print(f"[ConvertStream] Fehler beim Umbenennen von Panorama nach Standard: {e}")
                shutil.copy2(source_abs, new_video_abs)
                try:
                    os.remove(source_abs)
                except Exception:
                    pass

        # ABR / HLS Ordner anpassen
        pano_abr = os.path.join(match_folder, "panorama_32x9_abr")
        std_abr = os.path.join(match_folder, "standard_16x9_abr")
        if os.path.exists(pano_abr) and not os.path.exists(std_abr):
            try:
                shutil.move(pano_abr, std_abr)
            except Exception as e:
                print(f"[ConvertStream] Fehler beim Umbenennen von ABR: {e}")

        if pano_chunk:
            pano_chunk.video_path = f"uploads/{match_id}/standard_16x9.mp4"
        else:
            # Chunk neu anlegen falls er nur als Datei existierte
            new_chunk = VideoChunk(
                match_id=match_id,
                video_path=f"uploads/{match_id}/standard_16x9.mp4",
                file_size_mb=int(os.path.getsize(new_video_abs) / (1024 * 1024)) if os.path.exists(new_video_abs) else 0,
                conversion_status="pending"
            )
            db.add(new_chunk)

        db.commit()

    # Thumbnail aktualisieren
    try:
        background_tasks.add_task(generate_thumbnail, match_id)
    except Exception:
        pass

    target_label = "Panorama (32:9)" if target_is_pano else "Standard (16:9)"
    return {
        "status": "success",
        "message": f"Videospur erfolgreich als {target_label} zugewiesen.",
        "match_id": match_id,
        "new_type": "32x9" if target_is_pano else "16x9"
    }

@router.post("/regenerate-thumbnails", status_code=200)
async def regenerate_all_thumbnails(
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Startet die Thumbnail-Generierung für alle Matches neu.
    Läuft im Hintergrund, damit der Request nicht blockiert.
    """
    matches = db.query(Match).all()

    for match in matches:
        background_tasks.add_task(generate_thumbnail, match.id)

    return {
        "status": "success",
        "message": f"Thumbnail generation started in background for {len(matches)} matches."
    }

@router.post("/matches/{match_id}/regenerate-thumbnail", status_code=200)
async def regenerate_single_thumbnail(
    match_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Startet die Thumbnail-Generierung für ein einzelnes Match neu.
    """
    match = db.query(Match).filter(Match.id == match_id).first()
    if not match:
        raise HTTPException(status_code=404, detail="Match not found")

    background_tasks.add_task(generate_thumbnail, match.id)

    return {
        "status": "success",
        "message": f"Thumbnail generation started in background for match {match_id}."
    }

# ==============================================================================
# Admin System Update Endpoints
# ==============================================================================

@router.get("/updates/check")
async def check_system_updates(current_user: User = Depends(require_admin)):
    """
    Führt 'git fetch' aus und vergleicht den lokalen Commit mit origin/main.
    Respektiert das aktuell konfigurierte Remote-Repository (DEV oder LIVE).
    """
    try:
        project_dir = os.path.abspath(os.path.join(BASE_DIR, ".."))
        env = os.environ.copy()
        env["GIT_TERMINAL_PROMPT"] = "0"
        
        # Aktuelles Remote ermitteln (nicht überschreiben)
        current_remote = subprocess.run(["git", "remote", "get-url", "origin"], cwd=project_dir, capture_output=True, text=True, check=False, env=env).stdout.strip()
        if not current_remote:
            fallback_url = os.environ.get("UPDATE_REPO_URL", "https://github.com/soko-grafik/MatchTrackOnline-Release.git")
            subprocess.run(["git", "remote", "add", "origin", fallback_url], cwd=project_dir, capture_output=True, text=True, check=False, env=env)

        # Git fetch ausführen
        subprocess.run(["git", "fetch", "origin", "main"], cwd=project_dir, capture_output=True, text=True, check=False, env=env)

        # Lokalen Commit hash & Nachricht holen
        local_hash = subprocess.run(["git", "rev-parse", "HEAD"], cwd=project_dir, capture_output=True, text=True, check=False, env=env).stdout.strip()
        local_msg = subprocess.run(["git", "log", "-1", "--pretty=%B"], cwd=project_dir, capture_output=True, text=True, check=False, env=env).stdout.strip()

        # Remote Commit hash & Nachricht holen
        remote_hash = subprocess.run(["git", "rev-parse", "origin/main"], cwd=project_dir, capture_output=True, text=True, check=False, env=env).stdout.strip()
        remote_msg = subprocess.run(["git", "log", "-1", "origin/main", "--pretty=%B"], cwd=project_dir, capture_output=True, text=True, check=False, env=env).stdout.strip()

        # Anzahl der ausstehenden Commits
        behind_count_res = subprocess.run(["git", "rev-list", "--count", "HEAD..origin/main"], cwd=project_dir, capture_output=True, text=True, check=False, env=env)
        commits_behind = int(behind_count_res.stdout.strip()) if behind_count_res.stdout.strip().isdigit() else 0

        update_available = local_hash != remote_hash and commits_behind > 0

        return {
            "update_available": update_available,
            "commits_behind": commits_behind,
            "local_commit": local_hash[:7] if local_hash else "Unbekannt",
            "local_message": local_msg,
            "remote_commit": remote_hash[:7] if remote_hash else "Unbekannt",
            "remote_message": remote_msg,
            "checked_at": datetime.now().isoformat()
        }
    except Exception as e:
        return {
            "update_available": False,
            "error": str(e),
            "commits_behind": 0,
            "checked_at": datetime.now().isoformat()
        }

def run_admin_update_background():
    project_dir = os.path.abspath(os.path.join(BASE_DIR, ".."))
    backend_dir = os.path.abspath(BASE_DIR)
    script_path = os.path.join(backend_dir, "admin_update.sh")
    log_file = "/tmp/matchtrack_update.log"
    
    # Log-Datei leeren/erstellen
    with open(log_file, "w") as f:
        f.write(f"=== UPDATE PROZESS GESTARTET AT {datetime.now()} ===\n")

    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"

    if os.path.exists(script_path):
        os.chmod(script_path, 0o755)
        subprocess.Popen(["bash", script_path], cwd=backend_dir, env=env)
    else:
        # Fallback inline Bash execution
        cmd = f"cd '{project_dir}' && git fetch origin main && git reset --hard origin/main && cd web && npm install --silent && npm run build && pm2 reload all >> {log_file} 2>&1"
        subprocess.Popen(cmd, shell=True, env=env)

@router.post("/updates/apply")
async def apply_system_updates(
    background_tasks: BackgroundTasks,
    current_user: User = Depends(require_admin)
):
    """
    Startet den Update-Prozess im Hintergrund via admin_update.sh.
    """
    background_tasks.add_task(run_admin_update_background)
    return {"status": "started", "message": "Update-Prozess wurde im Hintergrund gestartet."}

@router.get("/updates/status")
async def get_update_status(current_user: User = Depends(require_admin)):
    """
    Liest den aktuellen Fortschritt aus der Log-Datei /tmp/matchtrack_update.log aus.
    """
    log_file = "/tmp/matchtrack_update.log"
    if not os.path.exists(log_file):
        return {"status": "idle", "log": "Noch kein Update-Prozess gestartet."}

    try:
        with open(log_file, "r") as f:
            log_content = f.read()

        is_completed = "UPDATE COMPLETED SUCCESSFULLY" in log_content or "UPDATE ERFOLGREICH" in log_content
        is_error = "Error" in log_content and not is_completed

        status = "completed" if is_completed else ("error" if is_error else "running")

        return {
            "status": status,
            "log": log_content[-3000:] # Die letzten 3000 Zeichen des Logs
        }
    except Exception as e:
        return {"status": "error", "log": f"Fehler beim Lesen des Logfiles: {str(e)}"}

@router.get("/system/changelog")
async def get_system_changelog():
    """
    Gibt die letzten Git Commits und Build-Informationen für das Changelog-Popup zurück.
    Öffentlich erreichbar für alle angemeldeten Benutzer.
    """
    try:
        project_dir = os.path.abspath(os.path.join(BASE_DIR, ".."))
        
        # Die letzten 15 Commits im Format: Hash|Datum|Author|Message holen
        git_log_res = subprocess.run(
            ["git", "log", "-n", "15", "--pretty=format:%h|%cd|%an|%s", "--date=short"],
            cwd=project_dir, capture_output=True, text=True, check=False
        )

        commits = []
        if git_log_res.returncode == 0 and git_log_res.stdout.strip():
            lines = git_log_res.stdout.strip().split("\n")
            for line in lines:
                parts = line.split("|", 3)
                if len(parts) == 4:
                    commits.append({
                        "hash": parts[0],
                        "date": parts[1],
                        "author": parts[2],
                        "message": parts[3]
                    })

        # Aktueller Commit Hash
        current_hash_res = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=project_dir, capture_output=True, text=True, check=False)
        current_hash = current_hash_res.stdout.strip() if current_hash_res.returncode == 0 else "HEAD"

        return {
            "current_hash": current_hash,
            "commits": commits,
            "fetched_at": datetime.now().isoformat()
        }
    except Exception as e:
        return {
            "current_hash": "HEAD",
            "commits": [],
            "error": str(e),
            "fetched_at": datetime.now().isoformat()
        }


# =============================================================================
# USER BEHAVIOR & ACTIVITY ANALYTICS (ADMIN ONLY)
# =============================================================================

@router.get("/users/stats/overview")
async def get_user_statistics_overview(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Gibt die plattformweiten Gesamt-Metriken und ein Ranking der aktivsten Nutzer zurück."""
    now = datetime.utcnow()
    day_1_ago = now - timedelta(days=1)
    day_7_ago = now - timedelta(days=7)
    day_30_ago = now - timedelta(days=30)

    total_users = db.query(User).count()
    approved_users = db.query(User).filter(User.is_approved == 1).count()

    # Aktive Nutzer (DAU, WAU, MAU)
    active_today = db.query(UserActivityLog.user_id).filter(UserActivityLog.created_at >= day_1_ago).distinct().count()
    active_7d = db.query(UserActivityLog.user_id).filter(UserActivityLog.created_at >= day_7_ago).distinct().count()
    active_30d = db.query(UserActivityLog.user_id).filter(UserActivityLog.created_at >= day_30_ago).distinct().count()

    # Modul-Zähler
    total_logins = db.query(UserActivityLog).filter(UserActivityLog.activity_type == "LOGIN").count()
    total_views = db.query(UserActivityLog).filter(UserActivityLog.activity_type == "VIEW_MATCH").count()
    total_comments = db.query(MatchEvent).filter(MatchEvent.event_type.notin_(["drawing", "goal", "corner", "penalty"])).count()
    total_drawings = db.query(MatchEvent).filter(MatchEvent.event_type == "drawing").count()
    total_tactics = db.query(TacticsBoard).count()
    total_trainings = db.query(TrainingSession).count()
    total_evaluations = db.query(PlayerEvaluation).count()

    # Watch-Time Aggregation (in Minuten)
    watch_time_logs = db.query(UserActivityLog).filter(UserActivityLog.activity_type == "WATCH_TIME").all()
    total_watch_seconds = sum([(l.details or {}).get("duration_seconds", 30) for l in watch_time_logs])
    total_watch_mins = int(total_watch_seconds / 60)

    # Modul-Aktivitäten-Verteilung
    video_actions = total_views + total_comments + total_drawings + len(watch_time_logs)
    tactics_actions = db.query(UserActivityLog).filter(UserActivityLog.activity_type.in_(["CREATE_TACTICS", "EDIT_TACTICS"])).count() or total_tactics
    training_actions = db.query(UserActivityLog).filter(UserActivityLog.activity_type == "CREATE_TRAINING").count() or total_trainings
    player_actions = db.query(UserActivityLog).filter(UserActivityLog.activity_type == "EVALUATE_PLAYER").count() or total_evaluations

    # Nutzer-Ranking zusammenstellen
    users = db.query(User).all()
    user_ranking = []

    for u in users:
        u_logs = db.query(UserActivityLog).filter(UserActivityLog.user_id == u.id).all()
        u_logins = sum(1 for l in u_logs if l.activity_type == "LOGIN")
        u_views = sum(1 for l in u_logs if l.activity_type == "VIEW_MATCH")
        u_watch_secs = sum([(l.details or {}).get("duration_seconds", 30) for l in u_logs if l.activity_type == "WATCH_TIME"])
        
        last_log = max([l.created_at for l in u_logs], default=u.last_login or u.created_at)

        user_ranking.append({
            "id": u.id,
            "username": u.username,
            "first_name": u.first_name,
            "last_name": u.last_name,
            "email": u.email,
            "role": u.role.value if hasattr(u.role, 'value') else str(u.role),
            "avatar_path": u.avatar_path,
            "is_approved": bool(u.is_approved),
            "total_actions": len(u_logs),
            "logins_count": u_logins,
            "views_count": u_views,
            "watch_time_mins": int(u_watch_secs / 60),
            "last_active": last_log.isoformat() if last_log else None,
            "created_at": u.created_at.isoformat() if u.created_at else None
        })

    # Sortiere nach Gesamt-Aktivität absteigend
    user_ranking.sort(key=lambda x: (x["total_actions"], x["logins_count"]), reverse=True)

    return {
        "summary": {
            "total_users": total_users,
            "approved_users": approved_users,
            "active_today": active_today,
            "active_7d": active_7d,
            "active_30d": active_30d,
            "total_logins": total_logins,
            "total_views": total_views,
            "total_watch_time_mins": total_watch_mins,
            "total_comments": total_comments,
            "total_drawings": total_drawings,
            "total_tactics": total_tactics,
            "total_trainings": total_trainings,
            "total_evaluations": total_evaluations
        },
        "module_distribution": {
            "video_analysis": video_actions,
            "tactics": tactics_actions,
            "training": training_actions,
            "player_management": player_actions
        },
        "user_ranking": user_ranking
    }


@router.get("/users/{user_id}/stats")
async def get_single_user_statistics(
    user_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Gibt detaillierte Statistiken, 30-Tage Heatmap und Aktivitäts-Verteilung für einen einzelnen Benutzer zurück."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Benutzer nicht gefunden")

    now = datetime.utcnow()
    logs = db.query(UserActivityLog).filter(UserActivityLog.user_id == user_id).order_by(UserActivityLog.created_at.desc()).all()

    # Zähler
    logins_count = sum(1 for l in logs if l.activity_type == "LOGIN")
    views_count = sum(1 for l in logs if l.activity_type == "VIEW_MATCH")
    comments_count = sum(1 for l in logs if l.activity_type == "ADD_COMMENT")
    drawings_count = sum(1 for l in logs if l.activity_type == "CREATE_DRAWING")
    tactics_created = sum(1 for l in logs if l.activity_type == "CREATE_TACTICS") + db.query(TacticsBoard).filter(TacticsBoard.created_by_user_id == user_id).count()
    tactics_edited = sum(1 for l in logs if l.activity_type == "EDIT_TACTICS")
    trainings_created = sum(1 for l in logs if l.activity_type == "CREATE_TRAINING") + db.query(TrainingSession).filter(TrainingSession.created_by_user_id == user_id).count()
    evaluations_created = sum(1 for l in logs if l.activity_type == "EVALUATE_PLAYER") + db.query(PlayerEvaluation).filter(PlayerEvaluation.created_by_user_id == user_id).count()
    watch_seconds = sum([(l.details or {}).get("duration_seconds", 30) for l in logs if l.activity_type == "WATCH_TIME"])

    # 30-Tage Aktivitäts-Heatmap (Tag für Tag)
    heatmap_30d = []
    for day_offset in range(29, -1, -1):
        target_date = (now - timedelta(days=day_offset)).date()
        day_logs = [l for l in logs if l.created_at and l.created_at.date() == target_date]
        count = len(day_logs)
        level = 0
        if count >= 15: level = 4
        elif count >= 8: level = 3
        elif count >= 3: level = 2
        elif count >= 1: level = 1

        heatmap_30d.append({
            "date": target_date.strftime("%Y-%m-%d"),
            "display_date": target_date.strftime("%d.%m."),
            "day_name": ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"][target_date.weekday()],
            "count": count,
            "level": level
        })

    # Modul-Aufteilung
    module_breakdown = {
        "video": views_count + comments_count + drawings_count + sum(1 for l in logs if l.activity_type == "WATCH_TIME"),
        "tactics": tactics_created + tactics_edited,
        "training": trainings_created,
        "players": evaluations_created
    }

    # Zuletzt interagierte Matches
    match_ids = [l.resource_id for l in logs if l.resource_type == "match" and l.resource_id]
    recent_matches = []
    seen_match_ids = set()
    for mid in match_ids:
        if mid not in seen_match_ids:
            seen_match_ids.add(mid)
            m = db.query(Match).filter(Match.id == mid).first()
            if m:
                m_count = sum(1 for l in logs if l.resource_id == mid)
                recent_matches.append({
                    "id": m.id,
                    "name": m.name,
                    "interactions_count": m_count,
                    "thumbnail_path": m.thumbnail_path
                })
            if len(recent_matches) >= 5:
                break

    last_active = max([l.created_at for l in logs], default=user.last_login or user.created_at)

    return {
        "user": {
            "id": user.id,
            "username": user.username,
            "first_name": user.first_name,
            "last_name": user.last_name,
            "email": user.email,
            "role": user.role.value if hasattr(user.role, 'value') else str(user.role),
            "avatar_path": user.avatar_path,
            "last_login": user.last_login.isoformat() if user.last_login else None,
            "created_at": user.created_at.isoformat() if user.created_at else None,
            "teams": [{"id": t.id, "name": t.name} for t in user.teams]
        },
        "metrics": {
            "total_actions": len(logs),
            "logins_count": logins_count,
            "watch_time_mins": int(watch_seconds / 60),
            "views_count": views_count,
            "comments_count": comments_count,
            "drawings_count": drawings_count,
            "tactics_count": tactics_created + tactics_edited,
            "trainings_count": trainings_created,
            "evaluations_count": evaluations_created,
            "last_active": last_active.isoformat() if last_active else None
        },
        "heatmap_30d": heatmap_30d,
        "module_breakdown": module_breakdown,
        "recent_matches": recent_matches
    }


@router.get("/users/{user_id}/activity-logs")
async def get_user_activity_logs(
    user_id: str,
    page: int = 1,
    limit: int = 25,
    activity_type: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Gibt paginierte Aktivitäten-Logs für einen Benutzer zurück."""
    query = db.query(UserActivityLog).filter(UserActivityLog.user_id == user_id)
    if activity_type and activity_type != "ALL":
        query = query.filter(UserActivityLog.activity_type == activity_type)

    total_count = query.count()
    logs = query.order_by(UserActivityLog.created_at.desc()).offset((page - 1) * limit).limit(limit).all()

    return {
        "total": total_count,
        "page": page,
        "limit": limit,
        "logs": [
            {
                "id": l.id,
                "activity_type": l.activity_type,
                "resource_type": l.resource_type,
                "resource_id": l.resource_id,
                "details": l.details,
                "ip_address": l.ip_address,
                "user_agent": l.user_agent,
                "created_at": l.created_at.isoformat() if l.created_at else None
            }
            for l in logs
        ]
    }


# ==========================================
# SYSTEM LOGS (BACKEND & FRONTEND)
# ==========================================

class ClientLogPayload(BaseModel):
    level: str = "ERROR"
    message: str
    module: Optional[str] = "frontend"
    details: Optional[dict] = None

class SetLogIrrelevantPayload(BaseModel):
    is_irrelevant: bool

class MarkPatternPayload(BaseModel):
    pattern: str
    mark_existing: bool = True

class DeletePatternPayload(BaseModel):
    pattern: str


@router.get("/logs")
def get_system_logs(
    source: Optional[str] = None,
    level: Optional[str] = None,
    search: Optional[str] = None,
    show_irrelevant: Optional[str] = "false",
    limit: int = 100,
    offset: int = 0,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Gibt gefilterte System-Logs für Backend und Frontend zurück."""
    query = db.query(SystemLog)

    if source and source.lower() != "all":
        query = query.filter(SystemLog.source == source.lower())

    if level and level.upper() != "ALL":
        query = query.filter(SystemLog.level == level.upper())

    if search and search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(
            (SystemLog.message.ilike(term)) | 
            (SystemLog.module.ilike(term))
        )

    if show_irrelevant == "false" or show_irrelevant is False:
        query = query.filter(SystemLog.is_irrelevant == False)
    elif show_irrelevant == "only":
        query = query.filter(SystemLog.is_irrelevant == True)

    total_count = query.count()
    logs = query.order_by(SystemLog.created_at.desc()).offset(offset).limit(limit).all()

    total_all = db.query(SystemLog).count()
    backend_count = db.query(SystemLog).filter(SystemLog.source == "backend").count()
    frontend_count = db.query(SystemLog).filter(SystemLog.source == "frontend").count()
    error_count = db.query(SystemLog).filter(SystemLog.level.in_(["ERROR", "CRITICAL"])).count()
    warning_count = db.query(SystemLog).filter(SystemLog.level == "WARNING").count()
    irrelevant_count = db.query(SystemLog).filter(SystemLog.is_irrelevant == True).count()

    return {
        "total": total_count,
        "offset": offset,
        "limit": limit,
        "stats": {
            "total_all": total_all,
            "backend_count": backend_count,
            "frontend_count": frontend_count,
            "error_count": error_count,
            "warning_count": warning_count,
            "irrelevant_count": irrelevant_count
        },
        "logs": [
            {
                "id": l.id,
                "source": l.source,
                "level": l.level,
                "message": l.message,
                "module": l.module,
                "details": l.details,
                "is_irrelevant": l.is_irrelevant,
                "created_at": l.created_at.isoformat() if l.created_at else None
            }
            for l in logs
        ]
    }


@router.post("/logs/client")
def create_client_log(
    payload: ClientLogPayload,
    db: Session = Depends(get_db)
):
    """
    Nimmt Client- / Frontend-Logs entgegen.
    Verfügbar für Browser Error-Boundaries und Frontend Runtime-Reporting.
    """
    log_entry = create_system_log(
        db=db,
        source="frontend",
        level=payload.level,
        message=payload.message,
        module=payload.module or "client",
        details=payload.details
    )
    return {
        "success": True,
        "id": log_entry.id,
        "is_irrelevant": log_entry.is_irrelevant
    }


@router.patch("/logs/{log_id}/irrelevant")
def set_log_irrelevant(
    log_id: str,
    payload: SetLogIrrelevantPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Schaltet den Irrelevant-Status für einen einzelnen Log-Eintrag um."""
    log_entry = db.query(SystemLog).filter(SystemLog.id == log_id).first()
    if not log_entry:
        raise HTTPException(status_code=404, detail="Log-Eintrag nicht gefunden")

    log_entry.is_irrelevant = payload.is_irrelevant
    db.commit()
    return {
        "success": True,
        "id": log_entry.id,
        "is_irrelevant": log_entry.is_irrelevant
    }


@router.post("/logs/mark-pattern-irrelevant")
def mark_pattern_irrelevant(
    payload: MarkPatternPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Speichert ein Textmuster in SystemSettings, damit zukünftige Logs dieses Typs automatisch
    als irrelevant eingestuft werden, und markiert optional alle bestehenden passenden Logs.
    """
    pat = payload.pattern.strip()
    if not pat:
        raise HTTPException(status_code=400, detail="Muster darf nicht leer sein")

    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if not settings:
        settings = SystemSettings(id=1, log_irrelevant_patterns=[])
        db.add(settings)

    patterns = list(settings.log_irrelevant_patterns or [])
    if pat not in patterns:
        patterns.append(pat)
        settings.log_irrelevant_patterns = patterns
        db.commit()

    affected_count = 0
    if payload.mark_existing:
        term = f"%{pat}%"
        matching_logs = db.query(SystemLog).filter(
            SystemLog.message.ilike(term),
            SystemLog.is_irrelevant == False
        ).all()
        affected_count = len(matching_logs)
        for ml in matching_logs:
            ml.is_irrelevant = True
        db.commit()

    return {
        "success": True,
        "pattern": pat,
        "affected_count": affected_count,
        "patterns": settings.log_irrelevant_patterns
    }


@router.get("/logs/irrelevant-patterns")
def get_irrelevant_patterns(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Gibt alle aktiven Ignorier-Muster zurück."""
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    patterns = (settings.log_irrelevant_patterns or []) if settings else []
    return {"patterns": patterns}


@router.delete("/logs/irrelevant-pattern")
def delete_irrelevant_pattern(
    payload: DeletePatternPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Entfernt ein Ignorier-Muster aus den Systemeinstellungen."""
    pat = payload.pattern.strip()
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if settings and settings.log_irrelevant_patterns:
        patterns = [p for p in settings.log_irrelevant_patterns if p != pat]
        settings.log_irrelevant_patterns = patterns
        db.commit()
    return {"success": True, "patterns": settings.log_irrelevant_patterns if settings else []}


@router.delete("/logs")
def clear_system_logs(
    older_than_days: Optional[int] = None,
    only_irrelevant: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Löscht Logs anhand von Kriterien oder leert das gesamte Log."""
    query = db.query(SystemLog)
    if older_than_days is not None and older_than_days > 0:
        cutoff = datetime.utcnow() - timedelta(days=older_than_days)
        query = query.filter(SystemLog.created_at < cutoff)
    if only_irrelevant:
        query = query.filter(SystemLog.is_irrelevant == True)

    deleted_count = query.delete(synchronize_session=False)
    db.commit()
    return {"success": True, "deleted_count": deleted_count}


@router.post("/logs/test")
def create_test_system_logs(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Erzeugt eine Test-Mustergruppe an Logs für Backend und Frontend zur Überprüfung."""
    created = generate_test_logs(db)
    return {"success": True, "count": len(created)}

# ==========================================
# LIVESTREAM VERWALTUNG, REGIE & AUFNAHME
# ==========================================
class AdminLivestreamSettings(BaseModel):
    is_protected: bool
    password: Optional[str] = None
    title: Optional[str] = "MatchTrack Livestream"
    mode: Optional[str] = "camera"
    youtube_url: Optional[str] = ""
    is_published: Optional[bool] = False
    cam1_name: Optional[str] = "Kamera 1 (Hauptkamera)"
    cam2_name: Optional[str] = "Kamera 2 (Rechts)"
    stitch_delay: Optional[int] = 20
    stitch_config: Optional[Dict[str, Any]] = None
    save_recording: Optional[bool] = True
    is_recording: Optional[bool] = False
    recording_duration: Optional[float] = 0.0
    preview_title: Optional[str] = None
    preview_description: Optional[str] = None
    preview_image: Optional[str] = None
    tournament_enabled: Optional[bool] = False
    tournament_url: Optional[str] = None
    tournament_mode: Optional[str] = "native"
    tournament_highlight_team: Optional[str] = None
    tournament_show_scoreboard: Optional[bool] = True

class TournamentTestIn(BaseModel):
    url: str

class PublishToggleIn(BaseModel):
    is_published: bool

class StitchConfigIn(BaseModel):
    overlap_px: Optional[int] = 320
    y_offset_px: Optional[int] = 0
    feather_width_px: Optional[int] = 80
    cam2_brightness: Optional[float] = 0.0
    cam2_contrast: Optional[float] = 1.0
    sync_offset_ms: Optional[int] = 0

class StartRecordingIn(BaseModel):
    stream_key: Optional[str] = "cam1"
    title: Optional[str] = None
    save_permanently: Optional[bool] = True

class StopRecordingIn(BaseModel):
    discard: Optional[bool] = None

class ConvertRecordingToMatchIn(BaseModel):
    name: str
    team_id: Optional[str] = None
    category: Optional[str] = "Punktspiel"
    recording_date: Optional[str] = None

@router.get("/livestream", response_model=AdminLivestreamSettings)
def get_admin_livestream_settings(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)
        db.commit()
        db.refresh(settings)

    default_stitch_cfg = {
        "overlap_px": 320,
        "y_offset_px": 0,
        "feather_width_px": 80,
        "cam2_brightness": 0.0,
        "cam2_contrast": 1.0,
        "sync_offset_ms": 0
    }
    stored_cfg = getattr(settings, "livestream_stitch_config", None) or {}
    merged_cfg = {**default_stitch_cfg, **stored_cfg}

    rec_status = get_active_recording_status()

    return {
        "is_protected": bool(getattr(settings, "livestream_is_protected", False)),
        "password": getattr(settings, "livestream_password", "") or "",
        "title": getattr(settings, "livestream_title", None) or "MatchTrack Livestream",
        "mode": getattr(settings, "livestream_mode", "camera") or "camera",
        "youtube_url": getattr(settings, "livestream_youtube_url", "") or "",
        "is_published": bool(getattr(settings, "livestream_is_published", False)),
        "cam1_name": getattr(settings, "livestream_cam1_name", "Kamera 1 (Hauptkamera)") or "Kamera 1 (Hauptkamera)",
        "cam2_name": getattr(settings, "livestream_cam2_name", "Kamera 2 (Rechts)") or "Kamera 2 (Rechts)",
        "stitch_delay": getattr(settings, "livestream_stitch_delay", 20) or 20,
        "stitch_config": merged_cfg,
        "save_recording": bool(getattr(settings, "livestream_save_recording", True)),
        "is_recording": rec_status["is_recording"],
        "recording_duration": rec_status["duration_seconds"],
        "preview_title": getattr(settings, "livestream_preview_title", None),
        "preview_description": getattr(settings, "livestream_preview_description", None),
        "preview_image": getattr(settings, "livestream_preview_image", None),
        "tournament_enabled": bool(getattr(settings, "livestream_tournament_enabled", False)),
        "tournament_url": getattr(settings, "livestream_tournament_url", None) or "",
        "tournament_mode": getattr(settings, "livestream_tournament_mode", "native") or "native",
        "tournament_highlight_team": getattr(settings, "livestream_tournament_highlight_team", None) or "",
        "tournament_show_scoreboard": bool(getattr(settings, "livestream_tournament_show_scoreboard", True))
    }

@router.put("/livestream", response_model=AdminLivestreamSettings)
def update_admin_livestream_settings(
    data: AdminLivestreamSettings,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)

    settings.livestream_is_protected = data.is_protected
    if data.password is not None:
        settings.livestream_password = data.password.strip()
    if data.title:
        settings.livestream_title = data.title.strip()
    if data.mode:
        settings.livestream_mode = data.mode
    if data.youtube_url is not None:
        settings.livestream_youtube_url = data.youtube_url.strip()
    if data.is_published is not None:
        settings.livestream_is_published = data.is_published
    if data.cam1_name:
        settings.livestream_cam1_name = data.cam1_name.strip()
    if data.cam2_name:
        settings.livestream_cam2_name = data.cam2_name.strip()
    if data.stitch_delay is not None:
        settings.livestream_stitch_delay = data.stitch_delay
    if data.stitch_config:
        settings.livestream_stitch_config = data.stitch_config
    if data.save_recording is not None:
        settings.livestream_save_recording = data.save_recording
    if data.preview_title is not None:
        settings.livestream_preview_title = data.preview_title.strip() if data.preview_title else None
    if data.preview_description is not None:
        settings.livestream_preview_description = data.preview_description.strip() if data.preview_description else None
    if data.preview_image is not None:
        settings.livestream_preview_image = data.preview_image.strip() if data.preview_image else None
    if data.tournament_enabled is not None:
        settings.livestream_tournament_enabled = data.tournament_enabled
    if data.tournament_url is not None:
        settings.livestream_tournament_url = data.tournament_url.strip() if data.tournament_url.strip() else None
    if data.tournament_mode is not None:
        settings.livestream_tournament_mode = data.tournament_mode if data.tournament_mode in ("native", "iframe") else "native"
    if data.tournament_highlight_team is not None:
        settings.livestream_tournament_highlight_team = data.tournament_highlight_team.strip() if data.tournament_highlight_team.strip() else None
    if data.tournament_show_scoreboard is not None:
        settings.livestream_tournament_show_scoreboard = data.tournament_show_scoreboard

    db.commit()
    db.refresh(settings)

    rec_status = get_active_recording_status()

    return {
        "is_protected": bool(getattr(settings, "livestream_is_protected", False)),
        "password": getattr(settings, "livestream_password", "") or "",
        "title": getattr(settings, "livestream_title", None) or "MatchTrack Livestream",
        "mode": getattr(settings, "livestream_mode", "camera") or "camera",
        "youtube_url": getattr(settings, "livestream_youtube_url", "") or "",
        "is_published": bool(getattr(settings, "livestream_is_published", False)),
        "cam1_name": getattr(settings, "livestream_cam1_name", "Kamera 1 (Hauptkamera)") or "Kamera 1 (Hauptkamera)",
        "cam2_name": getattr(settings, "livestream_cam2_name", "Kamera 2 (Rechts)") or "Kamera 2 (Rechts)",
        "stitch_delay": getattr(settings, "livestream_stitch_delay", 20) or 20,
        "stitch_config": getattr(settings, "livestream_stitch_config", None) or {},
        "save_recording": bool(getattr(settings, "livestream_save_recording", True)),
        "is_recording": rec_status["is_recording"],
        "recording_duration": rec_status["duration_seconds"],
        "preview_title": getattr(settings, "livestream_preview_title", None),
        "preview_description": getattr(settings, "livestream_preview_description", None),
        "preview_image": getattr(settings, "livestream_preview_image", None),
        "tournament_enabled": bool(getattr(settings, "livestream_tournament_enabled", False)),
        "tournament_url": getattr(settings, "livestream_tournament_url", None) or "",
        "tournament_mode": getattr(settings, "livestream_tournament_mode", "native") or "native",
        "tournament_highlight_team": getattr(settings, "livestream_tournament_highlight_team", None) or "",
        "tournament_show_scoreboard": bool(getattr(settings, "livestream_tournament_show_scoreboard", True))
    }

@router.post("/livestream/tournament/test")
def test_livestream_tournament(
    body: TournamentTestIn,
    current_user: User = Depends(require_admin)
):
    """Testet eine MeinTurnierplan.de URL oder Turnier-ID und liefert eine Vorschau zurück."""
    from services.meinturnierplan_service import fetch_tournament_data
    try:
        data = fetch_tournament_data(body.url, force_refresh=True)
        teams = []
        for g in data.get("groups", []):
            for row in g.get("standings", []):
                if row.get("team") and row["team"] not in teams:
                    teams.append(row["team"])
        return {
            "success": True,
            "tournament_id": data["tournament_id"],
            "name": data["name"],
            "location": data["location"],
            "groups_count": len(data.get("groups", [])),
            "matches_count": len(data.get("matches", [])),
            "teams": teams,
            "current_match": data.get("current_match"),
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))

@router.post("/livestream/preview-image")
async def upload_livestream_preview_image(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Lädt ein eigenes Vorschaubild (OpenGraph / WhatsApp Link-Vorschau) für den Livestream hoch."""
    allowed_extensions = {".png", ".jpg", ".jpeg", ".webp"}
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in allowed_extensions and not (file.content_type and file.content_type.startswith("image/")):
        raise HTTPException(status_code=400, detail="Ungültiges Dateiformat. Erlaubt sind PNG, JPG, WebP.")
    if not ext:
        ext = ".jpg"

    preview_dir = os.path.join(UPLOAD_DIR, "preview")
    os.makedirs(preview_dir, exist_ok=True)

    filename = f"live_og_{uuid.uuid4().hex[:12]}{ext}"
    file_path = os.path.join(preview_dir, filename)

    content = await file.read()
    try:
        from PIL import Image
        import io
        img = Image.open(io.BytesIO(content))
        # Auf max 1280x720 skalieren (perfekt für WhatsApp & Social Sharing Cards)
        if img.width > 1280 or img.height > 720:
            resample_f = getattr(getattr(Image, 'Resampling', Image), 'LANCZOS', getattr(Image, 'ANTIALIAS', 1))
            img.thumbnail((1280, 720), resample_f)
        out_buf = io.BytesIO()
        if ext in [".jpg", ".jpeg"]:
            if img.mode in ("RGBA", "P"):
                img = img.convert("RGB")
            img.save(out_buf, format="JPEG", quality=88, optimize=True)
        elif ext == ".webp":
            img.save(out_buf, format="WEBP", quality=88)
        else:
            img.save(out_buf, format="PNG", optimize=True)
        content = out_buf.getvalue()
    except Exception as e:
        print(f"[Admin] Preview Image Processing: {e}")

    with open(file_path, "wb") as f:
        f.write(content)

    rel_url = f"/uploads/preview/{filename}"
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)
    settings.livestream_preview_image = rel_url
    db.commit()

    return {"success": True, "preview_image": rel_url}

@router.delete("/livestream/preview-image")
def delete_livestream_preview_image(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """Entfernt das benutzerdefinierte Vorschaubild und setzt auf Standard zurück."""
    settings = db.query(SystemSettings).first()
    if settings and settings.livestream_preview_image:
        try:
            rel_name = os.path.basename(settings.livestream_preview_image)
            local_file = os.path.join(UPLOAD_DIR, "preview", rel_name)
            if os.path.exists(local_file):
                os.remove(local_file)
        except Exception as e:
            print(f"[Admin] Fehler beim Löschen von livestream_preview_image: {e}")
        settings.livestream_preview_image = None
        db.commit()
    return {"success": True, "preview_image": None}

@router.post("/livestream/publish")
def toggle_livestream_publish(
    body: PublishToggleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Schaltet die Live-Übertragung für reguläre Zuschauer frei oder zieht die Freigabe zurück.
    """
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)

    settings.livestream_is_published = body.is_published
    db.commit()
    return {"success": True, "is_published": settings.livestream_is_published}

@router.put("/livestream/stitch-config")
def update_livestream_stitch_config(
    body: StitchConfigIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Aktualisiert die Nahtstellen-Parameter für das Live-Stitching in Echtzeit.
    """
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)

    cfg = {
        "overlap_px": body.overlap_px if body.overlap_px is not None else 320,
        "y_offset_px": body.y_offset_px if body.y_offset_px is not None else 0,
        "feather_width_px": body.feather_width_px if body.feather_width_px is not None else 80,
        "cam2_brightness": body.cam2_brightness if body.cam2_brightness is not None else 0.0,
        "cam2_contrast": body.cam2_contrast if body.cam2_contrast is not None else 1.0,
        "sync_offset_ms": body.sync_offset_ms if body.sync_offset_ms is not None else 0
    }
    settings.livestream_stitch_config = cfg
    db.commit()

    return {"success": True, "stitch_config": cfg}

@router.post("/livestream/auto-sync")
def trigger_audio_auto_sync(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Führt eine automatische Audio-basierte Latenzmessung zwischen Cam 1 und Cam 2 durch,
    um den optimalen Sync-Offset zu ermitteln und direkt im Stitcher zu aktivieren.
    """
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)

    from services.live_stitcher import check_cams_active
    from services.audio_sync import detect_audio_sync_offset

    cams = check_cams_active()
    if not cams.get("cam1") or not cams.get("cam2"):
        raise HTTPException(
            status_code=400,
            detail="Beide Kameras müssen aktiv senden, um eine Audio-Synchronisation durchführen zu können."
        )

    # 6 Sekunden Audioanalyse durchführen
    result = detect_audio_sync_offset(duration_sec=6.0)
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("message", "Auto-Sync fehlgeschlagen."))

    offset_ms = int(result.get("offset_ms", 0))

    # Aktuelle Stitch-Konfiguration laden und sync_offset_ms aktualisieren
    cfg = getattr(settings, "livestream_stitch_config", None) or {}
    cfg["sync_offset_ms"] = offset_ms
    settings.livestream_stitch_config = dict(cfg)
    db.commit()

    return {
        "success": True,
        "offset_ms": offset_ms,
        "confidence": result.get("confidence", 1.0),
        "cam_to_delay": result.get("cam_to_delay", "none"),
        "delay_amount_ms": result.get("delay_amount_ms", 0),
        "message": result.get("message")
    }

@router.post("/livestream/recordings/start")
def start_livestream_recording(
    body: StartRecordingIn,
    current_user: User = Depends(require_admin)
):
    """
    Startet die Server-Aufnahme des Livestreams via FFmpeg Stream-Copy (0% CPU).
    save_permanently bestimmt, ob die Datei nach dem Stream behalten oder gelöscht wird.
    """
    save_perm = body.save_permanently if body.save_permanently is not None else True
    res = start_recording(stream_key=body.stream_key or "stitched", title=body.title, save_permanently=save_perm)
    if not res.get("success"):
        raise HTTPException(status_code=400, detail=res.get("message", "Aufnahme konnte nicht gestartet werden."))
    return res

@router.post("/livestream/recordings/stop")
def stop_livestream_recording(
    body: Optional[StopRecordingIn] = None,
    current_user: User = Depends(require_admin)
):
    """
    Beendet die aktive Aufnahme. Falls discard=True angegeben ist, wird die Datei sofort gelöscht.
    """
    discard_val = body.discard if body else None
    res = stop_recording(discard=discard_val)
    if not res.get("success"):
        raise HTTPException(status_code=400, detail=res.get("message", "Aufnahme konnte nicht gestoppt werden."))
    return res

@router.get("/livestream/recordings")
def get_livestream_recordings(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Liefert alle gespeicherten Livestream-Aufnahmen.
    """
    rec_status = get_active_recording_status()
    recordings = db.query(LivestreamRecording).order_by(LivestreamRecording.created_at.desc()).all()
    
    out = []
    for r in recordings:
        out.append({
            "id": r.id,
            "title": r.title,
            "file_path": r.file_path,
            "file_size_bytes": r.file_size_bytes,
            "duration_seconds": r.duration_seconds,
            "mode": r.mode,
            "status": r.status,
            "converted_match_id": r.converted_match_id,
            "created_at": r.created_at.isoformat() if r.created_at else None
        })

    return {
        "active_recording": rec_status,
        "recordings": out
    }

@router.delete("/livestream/recordings/{recording_id}")
def delete_livestream_recording(
    recording_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Löscht eine Aufnahme von der Festplatte und aus der Datenbank.
    """
    rec = db.query(LivestreamRecording).filter(LivestreamRecording.id == recording_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Aufnahme nicht gefunden.")

    if rec.file_path and os.path.exists(rec.file_path):
        try:
            os.remove(rec.file_path)
        except Exception as e:
            print(f"[Admin] Fehler beim Löschen der Datei {rec.file_path}: {e}")

    db.delete(rec)
    db.commit()
    return {"success": True, "message": "Aufnahme erfolgreich gelöscht."}

@router.post("/livestream/recordings/{recording_id}/convert-to-match")
async def convert_recording_to_match(
    recording_id: str,
    body: ConvertRecordingToMatchIn,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    """
    Konvertiert eine gespeicherte Livestream-Aufnahme in ein reguläres Match.
    """
    rec = db.query(LivestreamRecording).filter(LivestreamRecording.id == recording_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Aufnahme nicht gefunden.")

    if not rec.file_path or not os.path.exists(rec.file_path):
        raise HTTPException(status_code=400, detail="Aufnahmedatei existiert nicht mehr auf der Festplatte.")

    match_id = str(uuid.uuid4())
    match_folder = os.path.join(UPLOAD_DIR, match_id)
    os.makedirs(match_folder, exist_ok=True)

    target_video_path = os.path.join(match_folder, "match.mp4")
    shutil.copy2(rec.file_path, target_video_path)

    # Team ermitteln
    team_name = None
    if body.team_id:
        team_obj = db.query(Team).filter(Team.id == body.team_id).first()
        if team_obj:
            team_name = team_obj.name

    rec_date_dt = None
    if body.recording_date:
        try:
            rec_date_dt = datetime.fromisoformat(body.recording_date)
        except Exception:
            rec_date_dt = datetime.utcnow()
    else:
        rec_date_dt = rec.created_at or datetime.utcnow()

    # Match in DB anlegen
    new_match = Match(
        id=match_id,
        name=body.name.strip() if body.name else rec.title,
        team_name=team_name,
        team_id=body.team_id,
        category=body.category or "Punktspiel",
        recording_date=rec_date_dt,
        video_quality="720p",
        stitching_status="NONE",
        stitching_time_offset=0
    )
    db.add(new_match)

    rec.status = "CONVERTED"
    rec.converted_match_id = match_id
    size_mb = int(os.path.getsize(target_video_path) / (1024 * 1024)) if os.path.exists(target_video_path) else 0
    new_chunk = VideoChunk(
        match_id=match_id,
        video_path=f"uploads/{match_id}/match.mp4",
        file_size_mb=size_mb,
        conversion_status="processing",
        conversion_progress=0
    )
    db.add(new_chunk)
    db.commit()
    db.refresh(new_match)

    db.refresh(new_chunk)
    background_tasks.add_task(generate_hls_playlist, new_chunk.id, None, False)

    # Thumbnail im Hintergrund erzeugen
    try:
        thumb_dir = os.path.join(UPLOAD_DIR, "thumbnails")
        os.makedirs(thumb_dir, exist_ok=True)
        thumb_name = f"thumb_{match_id}.jpg"
        thumb_path = os.path.join(thumb_dir, thumb_name)
        
        # Schnell Thumbnail via ffmpeg erzeugen
        cmd_thumb = [
            "ffmpeg", "-nostdin", "-y",
            "-ss", "00:00:05",
            "-i", target_video_path,
            "-vframes", "1",
            "-vf", "scale=640:-1",
            thumb_path
        ]
        subprocess.run(cmd_thumb, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
        if os.path.exists(thumb_path):
            new_match.thumbnail_path = f"/api/uploads/thumbnails/{thumb_name}"
            db.commit()
    except Exception as thumb_err:
        print(f"[Convert] Thumbnail Generierung Hinweis: {thumb_err}")

    return {
        "success": True,
        "match_id": match_id,
        "message": f"Aufnahme erfolgreich als Match '{new_match.name}' angelegt!"
    }


# ==============================================================================
# SPONSOREN VERWALTUNG (Livestream Sponsoren-Laufband)
# ==============================================================================

class SponsorSettingsIn(BaseModel):
    enabled: Optional[bool] = None
    title: Optional[str] = None
    speed: Optional[int] = None

class SponsorUpdateIn(BaseModel):
    name: Optional[str] = None
    website_url: Optional[str] = None
    is_active: Optional[bool] = None
    sort_order: Optional[int] = None

@router.get("/livestream/sponsors")
def get_admin_livestream_sponsors(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    settings = db.query(SystemSettings).first()
    sponsors = db.query(LivestreamSponsor).order_by(LivestreamSponsor.sort_order.asc(), LivestreamSponsor.created_at.asc()).all()
    return {
        "enabled": bool(getattr(settings, "livestream_sponsors_enabled", True)),
        "title": getattr(settings, "livestream_sponsors_title", "Dieses Turnier wird präsentiert von:") or "Dieses Turnier wird präsentiert von:",
        "speed": int(getattr(settings, "livestream_sponsors_speed", 25) or 25),
        "sponsors": [
            {
                "id": s.id,
                "name": s.name,
                "logo_url": s.logo_url,
                "website_url": s.website_url,
                "is_active": s.is_active,
                "sort_order": s.sort_order,
                "created_at": s.created_at
            }
            for s in sponsors
        ]
    }

@router.put("/livestream/sponsors/settings")
def update_admin_livestream_sponsor_settings(
    body: SponsorSettingsIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    settings = db.query(SystemSettings).first()
    if not settings:
        settings = SystemSettings(id=1)
        db.add(settings)

    if body.enabled is not None:
        settings.livestream_sponsors_enabled = body.enabled
    if body.title is not None:
        settings.livestream_sponsors_title = body.title.strip()
    if body.speed is not None:
        settings.livestream_sponsors_speed = max(5, min(120, body.speed))

    db.commit()
    db.refresh(settings)

    return {
        "success": True,
        "enabled": bool(settings.livestream_sponsors_enabled),
        "title": settings.livestream_sponsors_title,
        "speed": settings.livestream_sponsors_speed
    }

@router.post("/livestream/sponsors")
async def create_livestream_sponsor(
    file: UploadFile = File(...),
    name: str = Form(...),
    website_url: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    if not name or not name.strip():
        raise HTTPException(status_code=400, detail="Bitte gib einen Namen für den Sponsor ein.")

    allowed_extensions = {".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif"}
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in allowed_extensions and not (file.content_type and file.content_type.startswith("image/")):
        raise HTTPException(status_code=400, detail="Ungültiges Dateiformat. Erlaubt sind PNG, JPG, SVG, WebP.")

    if not ext:
        ext = ".png"

    sponsors_dir = os.path.join(UPLOAD_DIR, "sponsors")
    os.makedirs(sponsors_dir, exist_ok=True)

    sponsor_id = f"spon_{uuid.uuid4().hex[:12]}"
    filename = f"{sponsor_id}{ext}"
    file_path = os.path.join(sponsors_dir, filename)

    content = await file.read()

    # Automatische Skalierung: Maximal 120px Höhe, dynamische Breite (Aspect-Ratio beibehalten)
    if ext in [".png", ".jpg", ".jpeg", ".webp"]:
        try:
            from PIL import Image
            import io

            img = Image.open(io.BytesIO(content))
            # Wenn Bildhöhe größer als 120px ist, proportional runterskalieren
            if img.height > 120:
                aspect_ratio = img.width / float(img.height)
                new_height = 120
                new_width = max(1, int(round(new_height * aspect_ratio)))
                
                # Resampling Filter (LANCZOS für gestochen scharfe Logos)
                resample_filter = getattr(getattr(Image, 'Resampling', Image), 'LANCZOS', getattr(Image, 'ANTIALIAS', 1))
                resized_img = img.resize((new_width, new_height), resample=resample_filter)
                
                out_buf = io.BytesIO()
                if ext in [".jpg", ".jpeg"]:
                    if resized_img.mode in ("RGBA", "P"):
                        resized_img = resized_img.convert("RGB")
                    resized_img.save(out_buf, format="JPEG", quality=90, optimize=True)
                elif ext == ".webp":
                    resized_img.save(out_buf, format="WEBP", quality=90, method=6)
                else:  # .png
                    resized_img.save(out_buf, format="PNG", optimize=True)
                
                content = out_buf.getvalue()
        except Exception as resize_err:
            print(f"[Admin] Sponsoren-Logo Resize Warnung (Originaldatei bleibt erhalten): {resize_err}")

    with open(file_path, "wb") as f:
        f.write(content)

    rel_logo_url = f"/uploads/sponsors/{filename}"

    last_sponsor = db.query(LivestreamSponsor).order_by(LivestreamSponsor.sort_order.desc()).first()
    next_order = (last_sponsor.sort_order + 1) if last_sponsor and last_sponsor.sort_order is not None else 0

    new_sponsor = LivestreamSponsor(
        id=sponsor_id,
        name=name.strip(),
        logo_url=rel_logo_url,
        website_url=website_url.strip() if website_url and website_url.strip() else None,
        is_active=True,
        sort_order=next_order
    )
    db.add(new_sponsor)
    db.commit()
    db.refresh(new_sponsor)

    return {
        "success": True,
        "sponsor": {
            "id": new_sponsor.id,
            "name": new_sponsor.name,
            "logo_url": new_sponsor.logo_url,
            "website_url": new_sponsor.website_url,
            "is_active": new_sponsor.is_active,
            "sort_order": new_sponsor.sort_order,
            "created_at": new_sponsor.created_at
        }
    }

@router.put("/livestream/sponsors/{sponsor_id}")
def update_livestream_sponsor(
    sponsor_id: str,
    body: SponsorUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    sponsor = db.query(LivestreamSponsor).filter(LivestreamSponsor.id == sponsor_id).first()
    if not sponsor:
        raise HTTPException(status_code=404, detail="Sponsor nicht gefunden.")

    if body.name is not None and body.name.strip():
        sponsor.name = body.name.strip()
    if body.website_url is not None:
        sponsor.website_url = body.website_url.strip() if body.website_url.strip() else None
    if body.is_active is not None:
        sponsor.is_active = body.is_active
    if body.sort_order is not None:
        sponsor.sort_order = body.sort_order

    db.commit()
    db.refresh(sponsor)

    return {
        "success": True,
        "sponsor": {
            "id": sponsor.id,
            "name": sponsor.name,
            "logo_url": sponsor.logo_url,
            "website_url": sponsor.website_url,
            "is_active": sponsor.is_active,
            "sort_order": sponsor.sort_order
        }
    }

@router.delete("/livestream/sponsors/{sponsor_id}")
def delete_livestream_sponsor(
    sponsor_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    sponsor = db.query(LivestreamSponsor).filter(LivestreamSponsor.id == sponsor_id).first()
    if not sponsor:
        raise HTTPException(status_code=404, detail="Sponsor nicht gefunden.")

    if sponsor.logo_url:
        try:
            rel_name = os.path.basename(sponsor.logo_url)
            local_file = os.path.join(UPLOAD_DIR, "sponsors", rel_name)
            if os.path.exists(local_file):
                os.remove(local_file)
        except Exception as e:
            print(f"[Admin] Fehler beim Löschen des Sponsorlogos {sponsor.logo_url}: {e}")

    db.delete(sponsor)
    db.commit()

    return {"success": True, "message": "Sponsor erfolgreich gelöscht."}


# ==============================================================================
# API-KEY VERWALTUNG (Für MatchTrack-Stitcher & Externe Integrationen)
# ==============================================================================

class ApiKeyCreateIn(BaseModel):
    name: str
    user_id: Optional[str] = None
    expires_in_days: Optional[int] = None


def _serialize_api_key(ak: ApiKey) -> Dict[str, Any]:
    now = datetime.utcnow()
    is_expired = bool(ak.expires_at and ak.expires_at < now)
    return {
        "id": ak.id,
        "name": ak.name,
        "key_prefix": ak.key_prefix,
        "user_id": ak.user_id,
        "username": ak.user.username if ak.user else "Unbekannt",
        "user_role": str(ak.user.role.value if ak.user and hasattr(ak.user.role, "value") else (ak.user.role if ak.user else "")),
        "is_active": ak.is_active,
        "is_expired": is_expired,
        "expires_at": ak.expires_at.isoformat() if ak.expires_at else None,
        "last_used_at": ak.last_used_at.isoformat() if ak.last_used_at else None,
        "created_at": ak.created_at.isoformat() if ak.created_at else None,
    }


@router.get("/api-keys")
def list_api_keys(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Listet alle generierten API-Keys auf (nur Präfix & Metadaten, niemals Klartext)."""
    keys = db.query(ApiKey).order_by(ApiKey.created_at.desc()).all()
    return {
        "keys": [_serialize_api_key(k) for k in keys]
    }


@router.post("/api-keys")
def create_api_key(
    body: ApiKeyCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """
    Generiert einen neuen kryptografisch sicheren API-Key ('mto_ak_...').
    Speichert ausschließlich den SHA-256-Hash in der Datenbank und gibt den
    Klartext-Schlüssel einmalig bei der Erstellung zurück.
    """
    clean_name = (body.name or "").strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Bitte einen Namen für den API-Key angeben.")

    target_user_id = body.user_id or current_user.id
    target_user = db.query(User).filter(User.id == target_user_id).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="Zugewiesener Benutzer wurde nicht gefunden.")

    raw_key = f"mto_ak_{secrets.token_hex(24)}"
    key_hash = hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
    key_prefix = f"{raw_key[:13]}...{raw_key[-4:]}"

    expires_at = None
    if body.expires_in_days and body.expires_in_days > 0:
        expires_at = datetime.utcnow() + timedelta(days=int(body.expires_in_days))

    new_key = ApiKey(
        id=str(uuid.uuid4()),
        name=clean_name[:120],
        key_prefix=key_prefix,
        key_hash=key_hash,
        user_id=target_user.id,
        is_active=True,
        expires_at=expires_at,
        created_at=datetime.utcnow(),
    )
    db.add(new_key)
    db.commit()
    db.refresh(new_key)

    try:
        create_system_log(
            db=db,
            source="backend",
            level="INFO",
            message=f"Neuer API-Key '{clean_name}' ({key_prefix}) von Admin '{current_user.username}' für '{target_user.username}' erstellt.",
            module="api.admin.api_keys",
        )
    except Exception:
        pass

    return {
        "api_key": raw_key,
        "item": _serialize_api_key(new_key),
    }


@router.patch("/api-keys/{key_id}/toggle")
def toggle_api_key(
    key_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Aktiviert oder pausiert einen bestehenden API-Key."""
    ak = db.query(ApiKey).filter(ApiKey.id == key_id).first()
    if not ak:
        raise HTTPException(status_code=404, detail="API-Key nicht gefunden.")

    ak.is_active = not ak.is_active
    db.commit()
    db.refresh(ak)
    return {
        "success": True,
        "item": _serialize_api_key(ak),
    }


@router.delete("/api-keys/{key_id}")
def delete_api_key(
    key_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin),
):
    """Widerruft und löscht einen API-Key unwiderruflich."""
    ak = db.query(ApiKey).filter(ApiKey.id == key_id).first()
    if not ak:
        raise HTTPException(status_code=404, detail="API-Key nicht gefunden.")

    key_name = ak.name
    key_prefix = ak.key_prefix
    db.delete(ak)
    db.commit()

    try:
        create_system_log(
            db=db,
            source="backend",
            level="WARNING",
            message=f"API-Key '{key_name}' ({key_prefix}) wurde von Admin '{current_user.username}' widerrufen.",
            module="api.admin.api_keys",
        )
    except Exception:
        pass

    return {
        "success": True,
        "message": f"API-Key '{key_name}' wurde widerrufen.",
    }


# --- Weather / DWD Open Data Endpoints ---

class GeocodeRequest(BaseModel):
    query: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    postal_code: Optional[str] = None

@router.post("/weather/geocode")
def geocode_weather_location(
    payload: GeocodeRequest,
    current_user: User = Depends(require_admin)
):
    from services.weather_service import geocode_address
    query_parts = []
    if payload.address:
        query_parts.append(payload.address.strip())
    if payload.postal_code:
        query_parts.append(payload.postal_code.strip())
    if payload.city:
        query_parts.append(payload.city.strip())
    
    full_query = ", ".join(query_parts) if query_parts else (payload.query or "").strip()
    if not full_query:
        raise HTTPException(status_code=400, detail="Keine Adresse oder Suchbegriff übergeben.")
    
    res = geocode_address(full_query)
    if not res:
        raise HTTPException(status_code=404, detail=f"Keine Koordinaten für '{full_query}' gefunden.")
    return res


@router.get("/weather/forecast")
def get_weather_forecast_data(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_viewer)
):
    from services.weather_service import get_weekly_weather_forecast
    settings = db.query(SystemSettings).first()
    lat = getattr(settings, "weather_latitude", 52.52) or 52.52
    lon = getattr(settings, "weather_longitude", 13.41) or 13.41
    forecast = get_weekly_weather_forecast(lat, lon)
    return forecast


class TestWeatherWarningRequest(BaseModel):
    target_email: Optional[str] = None

@router.post("/weather/test-warning")
def trigger_test_weather_warning(
    payload: TestWeatherWarningRequest = TestWeatherWarningRequest(),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    from services.notification_service import send_training_weather_warning_email, send_web_push
    settings = db.query(SystemSettings).first()
    
    target_email = payload.target_email or current_user.email
    dummy_event = type('DummyEvent', (), {
        'id': 9999,
        'title': 'Test-Training A-Junioren (Simulation)',
        'start_time': datetime.now() + timedelta(days=1, hours=2),
        'end_time': datetime.now() + timedelta(days=1, hours=3, minutes=30),
        'location': getattr(settings, "weather_location_name", "Vereinsgelände") or "Vereinsgelände",
        'team_ids': []
    })()

    eval_result = {
        "has_warning": True,
        "warning_reasons": [
            f"🥶 Kälte: 3.2°C während des Trainings (unter Schwellenwert {getattr(settings, 'weather_temp_threshold', 5.0)}°C)",
            "🌧️ Regen vorhergesagt (1.8 mm Niederschlag)",
            "💨 Windböen bis 54 km/h"
        ],
        "summary_text": "3.2°C, Regen (1.8mm), Böen 54 km/h",
        "min_temp": 3.2,
        "max_temp": 4.5,
        "sum_precip": 1.8,
        "max_gust": 54.0,
        "is_rain": True,
        "is_snow": False,
        "is_storm": True,
        "is_cold": True
    }

    push_sent = 0
    if getattr(settings, "weather_notify_push", True):
        push_sent = send_web_push([current_user.id], title="⚠️ Test-Wetterwarnung Training", body="Testlauf: Morgen um 18:00 Uhr: 3.2°C & Regen vorhergesagt!", url="/organizer", db=db)

    email_sent = False
    if getattr(settings, "weather_notify_email", True) and target_email:
        test_user = type('TestUser', (), {'id': current_user.id, 'email': target_email, 'username': current_user.username, 'first_name': current_user.first_name})()
        send_training_weather_warning_email([test_user], dummy_event, eval_result, settings, db)
        email_sent = True

    return {
        "success": True,
        "message": f"Test-Wetterwarnung ausgelöst (Push: {push_sent} Gerät(e), E-Mail an {target_email}: {'Ja' if email_sent else 'Nein'})",
        "eval_result": eval_result
    }


class TestWeeklyReportRequest(BaseModel):
    target_email: Optional[str] = None

@router.post("/weather/test-weekly-report")
def trigger_test_weekly_report(
    payload: TestWeeklyReportRequest = TestWeeklyReportRequest(),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_admin)
):
    from services.weather_service import get_weekly_weather_forecast
    from services.notification_service import send_weekly_weather_email
    settings = db.query(SystemSettings).first()
    lat = getattr(settings, "weather_latitude", 52.52) or 52.52
    lon = getattr(settings, "weather_longitude", 13.41) or 13.41

    weekly_forecast = get_weekly_weather_forecast(lat, lon)
    
    from models import CalendarEvent
    today_date = datetime.now().date()
    monday = today_date - timedelta(days=today_date.weekday())
    sunday = monday + timedelta(days=6)
    week_start_dt = datetime.combine(monday, datetime.min.time())
    week_end_dt = datetime.combine(sunday, datetime.max.time())

    trainings = db.query(CalendarEvent).filter(
        CalendarEvent.event_type == "TRAINING",
        CalendarEvent.start_time >= week_start_dt,
        CalendarEvent.start_time <= week_end_dt
    ).order_by(CalendarEvent.start_time.asc()).all()

    target_email = payload.target_email or current_user.email
    if not target_email:
        raise HTTPException(status_code=400, detail="Keine Ziel-E-Mail-Adresse vorhanden.")

    test_user = type('TestUser', (), {'email': target_email, 'username': current_user.username, 'first_name': current_user.first_name})()
    send_weekly_weather_email([test_user], weekly_forecast, trainings, settings, db)

    return {
        "success": True,
        "message": f"Test-Wochenbericht erfolgreich an {target_email} gesendet.",
        "forecast_title": weekly_forecast.get("title")
    }

