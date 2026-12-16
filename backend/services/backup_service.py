import base64
import datetime as dt
import decimal
import enum
import io
import json
import os
import shutil
import zipfile
from typing import Any, Dict, List, Tuple

from sqlalchemy import inspect as sa_inspect, text
from sqlalchemy.orm import Session

from db.session import UPLOAD_DIR, use_sqlite
from models.models import (
    ApiKey,
    CalendarEvent,
    LivestreamRecording,
    LivestreamSponsor,
    Match,
    MatchEvent,
    Player,
    PlayerAttendance,
    PlayerEvaluation,
    PushSubscription,
    SchoolHoliday,
    Subscription,
    SystemLog,
    SystemSettings,
    TacticsBoard,
    TacticsFormationPreset,
    Team,
    TrainingExercise,
    TrainingSession,
    TrainingSessionExercise,
    User,
    UserActivityLog,
    UserTacticsPreference,
    VideoChunk,
    VideoStitchJob,
)

BACKUP_SCHEMA_VERSION = 1

# Definition der auswählbaren Backup-Module (Scopes) in topologischer Reihenfolge (Eltern vor Kindern)
BACKUP_SCOPES: Dict[str, Dict[str, Any]] = {
    "settings": {
        "label": "Systemeinstellungen & API-Keys",
        "description": "Vereinsname, SMTP, Rechtstexte, Sponsoren, Feiertage & API-Keys",
        "models": [SystemSettings, SchoolHoliday, ApiKey, LivestreamSponsor],
    },
    "users": {
        "label": "Benutzer & Berechtigungen",
        "description": "Benutzerkonten, Rollen, Push-Abos, Taktik-Präferenzen & Aktivitätslogs",
        "models": [User, Subscription, PushSubscription, UserTacticsPreference, UserActivityLog],
    },
    "teams_players": {
        "label": "Teams & Spieler",
        "description": "Mannschaften, Spielerprofile, Anwesenheiten & Bewertungen",
        "models": [Team, Player, PlayerAttendance, PlayerEvaluation],
    },
    "matches_events": {
        "label": "Spiele, Events & Videos",
        "description": "Matches, Spielereignisse, Video-Chunks, Stitch-Jobs & Aufnahmen",
        "models": [Match, VideoChunk, MatchEvent, VideoStitchJob, LivestreamRecording],
    },
    "training_calendar": {
        "label": "Training, Kalender & Taktik",
        "description": "Trainingsübungen, Einheiten, Kalender-Events & Taktikboards",
        "models": [
            TrainingExercise,
            TrainingSession,
            TrainingSessionExercise,
            CalendarEvent,
            TacticsBoard,
            TacticsFormationPreset,
        ],
    },
    "logs": {
        "label": "System-Logs",
        "description": "Interne Fehler- und Systemprotokolle",
        "models": [SystemLog],
    },
    "uploads": {
        "label": "Uploads & Medien",
        "description": "Alle hochgeladenen Dateien (Vereinslogos, Spielerfotos, Videos, etc.)",
        "models": [],
    },
}

ALL_SCOPE_KEYS = list(BACKUP_SCOPES.keys())


def _serialize_value(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, enum.Enum):
        return val.value
    if isinstance(val, (dt.datetime, dt.date)):
        return val.isoformat()
    if isinstance(val, decimal.Decimal):
        return str(val)
    if isinstance(val, bytes):
        return {"__type__": "bytes", "data": base64.b64encode(val).decode("ascii")}
    return val


def _deserialize_value(val: Any, col_type: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, dict) and val.get("__type__") == "bytes":
        return base64.b64decode(val["data"])
    type_name = type(col_type).__name__.lower()
    if "datetime" in type_name and isinstance(val, str):
        return dt.datetime.fromisoformat(val)
    if type_name == "date" and isinstance(val, str):
        return dt.date.fromisoformat(val)
    if "numeric" in type_name or "decimal" in type_name:
        return decimal.Decimal(str(val))
    return val


def _validate_scopes(scopes: List[str] | None) -> List[str]:
    if not scopes:
        return ALL_SCOPE_KEYS
    valid = [s for s in scopes if s in BACKUP_SCOPES]
    if not valid:
        raise ValueError("Keine gültigen Backup-Module ausgewählt.")
    return valid


def export_to_zip(db: Session, scopes: List[str] | None = None) -> Tuple[bytes, str]:
    """Exportiert ausgewählte Module (Datenbank + optional Uploads) in ein ZIP-Archiv."""
    selected_scopes = _validate_scopes(scopes)
    db_data: Dict[str, List[Dict[str, Any]]] = {}
    counts: Dict[str, int] = {}

    for scope in selected_scopes:
        scope_count = 0
        for model in BACKUP_SCOPES[scope]["models"]:
            table_name = model.__tablename__
            mapper = sa_inspect(model)
            col_names = [col.key for col in mapper.column_attrs]
            rows = db.query(model).all()
            serialized_rows = []
            for row in rows:
                row_dict = {}
                for col in col_names:
                    row_dict[col] = _serialize_value(getattr(row, col))
                serialized_rows.append(row_dict)
            db_data[table_name] = serialized_rows
            scope_count += len(serialized_rows)
        counts[scope] = scope_count

    upload_count = 0
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        if "uploads" in selected_scopes and os.path.isdir(UPLOAD_DIR):
            for root, _, files in os.walk(UPLOAD_DIR):
                for fname in files:
                    full_path = os.path.join(root, fname)
                    rel_path = os.path.relpath(full_path, UPLOAD_DIR).replace("\\", "/")
                    zf.write(full_path, arcname=f"uploads/{rel_path}")
                    upload_count += 1
        counts["uploads"] = upload_count

        manifest = {
            "schema_version": BACKUP_SCHEMA_VERSION,
            "exported_at": dt.datetime.utcnow().isoformat() + "Z",
            "db_type": "sqlite" if use_sqlite else "mysql",
            "included_scopes": selected_scopes,
            "counts": counts,
        }
        zf.writestr("manifest.json", json.dumps(manifest, indent=2, ensure_ascii=False))
        zf.writestr("database.json", json.dumps(db_data, ensure_ascii=False))

    timestamp = dt.datetime.utcnow().strftime("%Y-%m-%d_%H-%M")
    filename = f"matchtrack_backup_{timestamp}.zip"
    return buf.getvalue(), filename


def inspect_backup(zip_bytes: bytes) -> Dict[str, Any]:
    """Liest manifest.json aus einem Backup-ZIP aus und gibt verfügbare Module & Statistiken zurück."""
    try:
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            names = zf.namelist()
            if "manifest.json" not in names or "database.json" not in names:
                raise ValueError("Ungültiges Backup-Archiv: manifest.json oder database.json fehlt.")
            manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
    except zipfile.BadZipFile:
        raise ValueError("Die hochgeladene Datei ist kein gültiges ZIP-Archiv.")

    if manifest.get("schema_version") != BACKUP_SCHEMA_VERSION:
        raise ValueError(
            f"Inkompatible Schema-Version ({manifest.get('schema_version')}). "
            f"Erwartet: {BACKUP_SCHEMA_VERSION}."
        )

    included = manifest.get("included_scopes", [])
    counts = manifest.get("counts", {})
    scopes_info = []
    for key in included:
        if key in BACKUP_SCOPES:
            scopes_info.append(
                {
                    "key": key,
                    "label": BACKUP_SCOPES[key]["label"],
                    "description": BACKUP_SCOPES[key]["description"],
                    "count": counts.get(key, 0),
                }
            )

    return {
        "schema_version": manifest.get("schema_version"),
        "exported_at": manifest.get("exported_at"),
        "db_type": manifest.get("db_type"),
        "scopes": scopes_info,
    }


def _set_foreign_keys(db: Session, enabled: bool) -> None:
    if use_sqlite:
        db.execute(text(f"PRAGMA foreign_keys = {'ON' if enabled else 'OFF'}"))
    else:
        db.execute(text(f"SET FOREIGN_KEY_CHECKS = {1 if enabled else 0}"))


def import_from_zip(db: Session, zip_bytes: bytes, scopes: List[str] | None = None) -> Dict[str, Any]:
    """Importiert ausgewählte Module aus einem Backup-ZIP transaktional in die Datenbank und UPLOAD_DIR."""
    try:
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            names = zf.namelist()
            if "manifest.json" not in names or "database.json" not in names:
                raise ValueError("Ungültiges Backup-Archiv: manifest.json oder database.json fehlt.")
            manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            if manifest.get("schema_version") != BACKUP_SCHEMA_VERSION:
                raise ValueError("Inkompatible Backup-Schema-Version.")

            available_scopes = manifest.get("included_scopes", [])
            requested_scopes = _validate_scopes(scopes)
            target_scopes = [s for s in requested_scopes if s in available_scopes]
            if not target_scopes:
                raise ValueError("Keines der gewählten Module ist im Backup enthalten.")

            db_data: Dict[str, List[Dict[str, Any]]] = json.loads(zf.read("database.json").decode("utf-8"))

            # Alle betroffenen Models in topologischer Reihenfolge sammeln
            models_to_import = []
            for scope in target_scopes:
                models_to_import.extend(BACKUP_SCOPES[scope]["models"])

            imported_counts: Dict[str, int] = {}

            try:
                _set_foreign_keys(db, False)

                # 1. Bestehende Daten in umgekehrter Reihenfolge löschen
                for model in reversed(models_to_import):
                    db.query(model).delete(synchronize_session=False)

                # 2. Neue Daten in topologischer Reihenfolge einfügen
                for model in models_to_import:
                    table_name = model.__tablename__
                    rows = db_data.get(table_name, [])
                    if not rows:
                        imported_counts[table_name] = 0
                        continue

                    mapper = sa_inspect(model)
                    col_types = {col.name: col.type for col in mapper.columns}
                    objects = []
                    for row_dict in rows:
                        cleaned = {}
                        for k, v in row_dict.items():
                            if k in col_types:
                                cleaned[k] = _deserialize_value(v, col_types[k])
                        objects.append(model(**cleaned))
                    db.bulk_save_objects(objects)
                    imported_counts[table_name] = len(objects)

                db.commit()
            except Exception:
                db.rollback()
                raise
            finally:
                _set_foreign_keys(db, True)

            # 3. Uploads wiederherstellen (falls gewählt)
            restored_files = 0
            if "uploads" in target_scopes:
                upload_entries = [n for n in names if n.startswith("uploads/") and not n.endswith("/")]
                if os.path.isdir(UPLOAD_DIR):
                    shutil.rmtree(UPLOAD_DIR)
                os.makedirs(UPLOAD_DIR, exist_ok=True)

                base_abs = os.path.abspath(UPLOAD_DIR)
                for entry in upload_entries:
                    rel_path = entry[len("uploads/"):]
                    # Path-Traversal-Schutz
                    dest_path = os.path.abspath(os.path.join(base_abs, rel_path))
                    if not dest_path.startswith(base_abs + os.sep):
                        raise ValueError(f"Unsicherer Dateipfad im Backup: {entry}")
                    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
                    with zf.open(entry) as src, open(dest_path, "wb") as dst:
                        shutil.copyfileobj(src, dst)
                    restored_files += 1

            return {
                "status": "success",
                "imported_scopes": target_scopes,
                "imported_tables": imported_counts,
                "restored_files": restored_files,
            }
    except zipfile.BadZipFile:
        raise ValueError("Die hochgeladene Datei ist kein gültiges ZIP-Archiv.")
import os
import io
import ftplib
import sqlite3
from datetime import datetime
from sqlalchemy.orm import Session
from db.session import DB_PATH
from models import SystemSettings


def generate_sql_dump() -> str:
    """
    Erstellt einen vollständigen SQL-Dump der SQLite-Datenbank.
    """
    if os.path.exists(DB_PATH):
        conn = sqlite3.connect(DB_PATH)
        dump_io = io.StringIO()
        for line in conn.iterdump():
            dump_io.write(f"{line}\n")
        conn.close()
        return dump_io.getvalue()
    
    if "sqlite" in str(engine.url):
        db_file = str(engine.url).replace("sqlite:///", "")
        if os.path.exists(db_file):
            conn = sqlite3.connect(db_file)
            dump_io = io.StringIO()
            for line in conn.iterdump():
                dump_io.write(f"{line}\n")
            conn.close()
            return dump_io.getvalue()

    raise FileNotFoundError(f"Datenbankdatei nicht gefunden unter: {DB_PATH}")


def upload_to_ftp(host: str, port: int, user: str, password: str, remote_path: str, filename: str, content: bytes):
    """
    Lädt eine Datei auf den angegebenen FTP-Server hoch.
    """
    if not host or not user:
        raise ValueError("FTP Host und Benutzername sind erforderlich.")

    ftp = ftplib.FTP()
    ftp.connect(host=host, port=port or 21, timeout=30)
    ftp.login(user=user, passwd=password or "")

    # Ziel-Verzeichnis sicherstellen / durchwechseln
    if remote_path:
        remote_dirs = [d for d in remote_path.strip("/").split("/") if d]
        for d in remote_dirs:
            try:
                ftp.cwd(d)
            except ftplib.error_perm:
                try:
                    ftp.mkd(d)
                    ftp.cwd(d)
                except Exception:
                    pass

    # Datei hochladen
    file_obj = io.BytesIO(content)
    ftp.storbinary(f"STOR {filename}", file_obj)
    ftp.quit()


def run_ftp_backup_job(db: Session) -> dict:
    """
    Führt ein manuelles oder automatisches FTP-Backup der Datenbank aus.
    """
    settings = db.query(SystemSettings).filter(SystemSettings.id == 1).first()
    if not settings:
        raise ValueError("SystemSettings nicht gefunden.")

    if not settings.ftp_host or not settings.ftp_user:
        raise ValueError("FTP-Zugangsdaten sind unvollständig konfiguriert.")

    try:
        sql_dump = generate_sql_dump()
        dump_bytes = sql_dump.encode('utf-8')
        timestamp_str = datetime.utcnow().strftime("%Y%m%d_%H%M%S")
        filename = f"matchtrack_backup_{timestamp_str}.sql"

        upload_to_ftp(
            host=settings.ftp_host,
            port=settings.ftp_port or 21,
            user=settings.ftp_user,
            password=settings.ftp_password,
            remote_path=settings.ftp_path or "/backups",
            filename=filename,
            content=dump_bytes
        )

        settings.ftp_last_backup_at = datetime.utcnow()
        settings.ftp_last_backup_status = "SUCCESS"
        db.commit()

        return {
            "status": "success",
            "message": f"Backup '{filename}' wurde erfolgreich per FTP hochgeladen.",
            "timestamp": settings.ftp_last_backup_at.isoformat()
        }
    except Exception as e:
        error_msg = f"ERROR: {str(e)}"
        settings.ftp_last_backup_at = datetime.utcnow()
        settings.ftp_last_backup_status = error_msg[:250]
        db.commit()
        raise Exception(f"FTP-Backup fehlgeschlagen: {str(e)}")
