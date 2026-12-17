import gc
import os
import shutil
import subprocess
import sys
from typing import Dict, Any, Optional

from db.session import SessionLocal
from models.models import Match, HeatmapStatus, VideoChunk

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORKER_SCRIPT = os.path.join(BACKEND_DIR, "worker.py")
WORKER_PID_FILE = os.path.join(BACKEND_DIR, "worker.pid")


def is_cgi_runtime() -> bool:
    return (
        os.environ.get("MATCHTRACK_RUNTIME", "").lower() == "cgi"
        or "GATEWAY_INTERFACE" in os.environ
    )


def _pid_is_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        if os.name == "nt":
            res = subprocess.run(
                ["tasklist", "/FI", f"PID eq {pid}"],
                capture_output=True,
                text=True,
                check=False,
            )
            return str(pid) in res.stdout
        os.kill(pid, 0)
        return True
    except (ProcessLookupError, PermissionError, OSError):
        return False


def get_worker_pid() -> Optional[int]:
    if not os.path.isfile(WORKER_PID_FILE):
        return None
    try:
        with open(WORKER_PID_FILE, "r", encoding="utf-8") as fh:
            pid = int(fh.read().strip())
        if _pid_is_alive(pid):
            return pid
    except Exception:
        pass
    return None


def is_worker_running() -> bool:
    return get_worker_pid() is not None


def ensure_worker_running() -> Dict[str, Any]:
    """
    Ensures backend/worker.py is running as a detached background process.
    Safe to call from CGI requests or FastAPI endpoints; never raises on
    restricted shared-hosting environments.
    """
    existing_pid = get_worker_pid()
    if existing_pid is not None:
        return {"status": "running", "pid": existing_pid, "started": False}

    if not os.path.isfile(WORKER_SCRIPT):
        return {"status": "unavailable", "reason": "worker.py not found", "started": False}

    # Prefer the backend venv python if present
    venv_py = (
        os.path.join(BACKEND_DIR, "venv", "Scripts", "python.exe")
        if os.name == "nt"
        else os.path.join(BACKEND_DIR, "venv", "bin", "python")
    )
    py_exe = venv_py if os.path.isfile(venv_py) else sys.executable

    try:
        popen_kwargs: Dict[str, Any] = {
            "cwd": BACKEND_DIR,
            "stdin": subprocess.DEVNULL,
            "stdout": subprocess.DEVNULL,
            "stderr": subprocess.DEVNULL,
            "close_fds": True,
        }
        if os.name == "nt":
            popen_kwargs["creationflags"] = (
                subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
            )
        else:
            popen_kwargs["start_new_session"] = True

        proc = subprocess.Popen([py_exe, WORKER_SCRIPT], **popen_kwargs)
        with open(WORKER_PID_FILE, "w", encoding="utf-8") as fh:
            fh.write(str(proc.pid))
        return {"status": "running", "pid": proc.pid, "started": True}
    except Exception as exc:
        return {"status": "unavailable", "reason": str(exc), "started": False}


def process_one_worker_tick() -> Dict[str, Any]:
    """
    Processes at most one queued heatmap job synchronously.
    Used both by worker.py's loop and by POST /api/system/worker-tick
    for shared-hosting cron fallbacks.
    """
    db = SessionLocal()
    try:
        queued_match = (
            db.query(Match)
            .filter(Match.heatmap_status == HeatmapStatus.QUEUED)
            .first()
        )
        if not queued_match:
            return {"status": "idle", "processed": False}

        processing_match = (
            db.query(Match)
            .filter(Match.heatmap_status == HeatmapStatus.PROCESSING)
            .first()
        )
        if processing_match:
            return {
                "status": "busy",
                "processed": False,
                "processing_match_id": processing_match.id,
            }

        match_id = queued_match.id
        queued_match.heatmap_status = HeatmapStatus.PROCESSING
        db.commit()

        video_chunk = (
            db.query(VideoChunk).filter(VideoChunk.match_id == match_id).first()
        )
        if not video_chunk or not os.path.exists(video_chunk.video_path):
            queued_match.heatmap_status = HeatmapStatus.ERROR
            db.commit()
            return {"status": "error", "processed": False, "match_id": match_id, "detail": "Video not found"}

        match_upload_dir = os.path.dirname(video_chunk.video_path)
        os.makedirs(match_upload_dir, exist_ok=True)

        if os.name == "nt":
            command = [
                sys.executable,
                "-c",
                f"from services.ai.heatmap_generator import run_heatmap_generation; run_heatmap_generation({repr(match_id)})",
            ]
        else:
            command = [
                "nice",
                "-n",
                "10",
                sys.executable,
                "-c",
                f"from services.ai.heatmap_generator import run_heatmap_generation; run_heatmap_generation({repr(match_id)})",
            ]

        try:
            subprocess.run(command, cwd=BACKEND_DIR, check=True)
            return {"status": "completed", "processed": True, "match_id": match_id}
        except subprocess.CalledProcessError as e:
            err_db = SessionLocal()
            try:
                m = err_db.query(Match).filter(Match.id == match_id).first()
                if m:
                    m.heatmap_status = HeatmapStatus.ERROR
                    m.heatmap_step_text = f"Fehler im Hintergrundprozess: {e}"
                    err_db.commit()
            finally:
                err_db.close()
            return {"status": "error", "processed": False, "match_id": match_id, "detail": str(e)}
    except Exception as exc:
        if db.is_active:
            db.rollback()
        return {"status": "error", "processed": False, "detail": str(exc)}
    finally:
        db.close()
        gc.collect()


def detect_server_capabilities() -> Dict[str, Any]:
    cgi = is_cgi_runtime()
    ffmpeg_path = shutil.which("ffmpeg")
    pm2_path = shutil.which("pm2")
    worker_pid = get_worker_pid()

    return {
        "runtime": "cgi" if cgi else "vps",
        "ffmpeg_available": bool(ffmpeg_path),
        "ffmpeg_path": ffmpeg_path or "",
        "pm2_available": bool(pm2_path),
        "worker_running": worker_pid is not None,
        "worker_pid": worker_pid,
        "recommended_chunk_size_bytes": (4 * 1024 * 1024) if cgi else (16 * 1024 * 1024),
        "direct_mp4_fallback": not bool(ffmpeg_path),
    }
