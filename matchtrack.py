#!/usr/bin/python3
import glob
import json
import os
import subprocess
import sys

# CRITICAL FOR CGI:
# Save the real CGI stdout stream and redirect sys.stdout -> sys.stderr immediately,
# so ANY print() in main.py, migrate.py, or API routes goes to stderr (Apache error log)
# instead of corrupting the CGI HTTP response headers!
_CGI_STDOUT = sys.stdout
_CGI_STDOUT_BIN = sys.stdout.buffer
sys.stdout = sys.stderr

# Mark runtime as CGI so backend adapts chunk sizes & worker strategy
os.environ["MATCHTRACK_RUNTIME"] = "cgi"

# Pfade absolut ermitteln
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.join(BASE_DIR, "backend")
LIB_DIR = os.path.join(BACKEND_DIR, "lib")
LOCK_FILE = os.path.join(BACKEND_DIR, "setup.lock")
BOOTSTRAP_STATUS_FILE = os.path.join(BACKEND_DIR, ".bootstrap_status.json")

# Suchpfad für Python erweitern: zuerst venv (falls vorhanden), dann backend/lib, dann backend
for site_dir in sorted(glob.glob(os.path.join(BACKEND_DIR, "venv", "lib", "python*", "site-packages"))):
    if os.path.isdir(site_dir) and site_dir not in sys.path:
        sys.path.insert(0, site_dir)
for site_dir in (os.path.join(BACKEND_DIR, "venv", "Lib", "site-packages"), LIB_DIR, BACKEND_DIR):
    if os.path.isdir(site_dir) and site_dir not in sys.path:
        sys.path.insert(0, site_dir)


def _extract_api_path() -> str:
    uri = os.environ.get("REQUEST_URI", "/")
    path = uri.split("?", 1)[0]
    if "/api" in path:
        path = path.split("/api", 1)[-1]
    if not path:
        path = "/"
    return path


def _send_json(status_line: str, payload: dict) -> None:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = (
        f"Status: {status_line}\r\n"
        "Content-Type: application/json; charset=utf-8\r\n"
        "Cache-Control: no-store\r\n"
        f"Content-Length: {len(body)}\r\n\r\n"
    ).encode("ascii")
    _CGI_STDOUT_BIN.write(headers + body)
    _CGI_STDOUT_BIN.flush()


def _write_bootstrap_status(data: dict) -> None:
    try:
        with open(BOOTSTRAP_STATUS_FILE, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False)
    except OSError:
        pass


def _read_bootstrap_status() -> dict:
    if not os.path.isfile(BOOTSTRAP_STATUS_FILE):
        return {"status": "idle"}
    try:
        with open(BOOTSTRAP_STATUS_FILE, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return {"status": "idle"}


def _run_bootstrap_worker() -> None:
    """
    Executed in a detached background process (`python3 matchtrack.py --run-bootstrap`).
    Installs only lightweight core packages (requirements-core.txt) so setup completes
    quickly without hitting Nginx/Apache timeouts.
    """
    core_req = os.path.join(BACKEND_DIR, "requirements-core.txt")
    req_file = core_req if os.path.isfile(core_req) else os.path.join(BACKEND_DIR, "requirements.txt")
    venv_dir = os.path.join(BACKEND_DIR, "venv")
    venv_python = (
        os.path.join(venv_dir, "Scripts", "python.exe")
        if os.name == "nt"
        else os.path.join(venv_dir, "bin", "python")
    )

    try:
        _write_bootstrap_status({"status": "running", "step": "Erstelle Python-Umgebung (venv)..."})
        if not os.path.exists(venv_python):
            res_venv = subprocess.run(
                [sys.executable, "-m", "venv", venv_dir],
                capture_output=True,
                text=True,
                timeout=180,
            )
            if res_venv.returncode != 0:
                raise RuntimeError(f"venv creation failed: {res_venv.stderr.strip()}")

        _write_bootstrap_status({"status": "running", "step": "Installiere Core-Pakete (FastAPI, SQLAlchemy, a2wsgi)..."})
        res_pip = subprocess.run(
            [venv_python, "-m", "pip", "install", "--no-cache-dir", "-r", req_file],
            capture_output=True,
            text=True,
            timeout=600,
        )
        if res_pip.returncode != 0:
            raise RuntimeError(f"pip install failed: {(res_pip.stderr or res_pip.stdout)[-800:]}")

        _write_bootstrap_status({"status": "done", "step": "Python-Umgebung erfolgreich eingerichtet."})
    except Exception as exc:
        _write_bootstrap_status({"status": "error", "detail": str(exc)})


def _handle_zero_dep_bootstrap(path: str, import_error: str) -> None:
    """
    Minimal CGI handler when FastAPI / a2wsgi are not yet installed.
    Starts async core bootstrap so HTTP requests never hit reverse-proxy timeouts.
    """
    method = os.environ.get("REQUEST_METHOD", "GET").upper()
    clean_path = path.rstrip("/")

    if clean_path == "/install/status" and method == "GET":
        bstat = _read_bootstrap_status()
        _send_json(
            "200 OK",
            {
                "installed": os.path.exists(LOCK_FILE),
                "needs_bootstrap": True,
                "bootstrap_status": bstat,
                "runtime": "cgi",
                "detail": import_error,
            },
        )
        return

    if clean_path == "/install/bootstrap-status" and method == "GET":
        _send_json("200 OK", _read_bootstrap_status())
        return

    if clean_path == "/install/bootstrap" and method == "POST":
        if os.path.exists(LOCK_FILE):
            _send_json("403 Forbidden", {"detail": "Application is already installed."})
            return

        current = _read_bootstrap_status()
        if current.get("status") == "running":
            _send_json("202 Accepted", current)
            return

        _write_bootstrap_status({"status": "running", "step": "Starte Einrichtung..."})
        try:
            popen_kwargs = {
                "cwd": BASE_DIR,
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

            subprocess.Popen([sys.executable, os.path.abspath(__file__), "--run-bootstrap"], **popen_kwargs)
            _send_json(
                "202 Accepted",
                {"status": "running", "step": "Starte Einrichtung der Python-Core-Umgebung..."},
            )
        except Exception as exc:
            _write_bootstrap_status({"status": "error", "detail": str(exc)})
            _send_json("500 Internal Server Error", {"status": "error", "detail": str(exc)})
        return

    _send_json(
        "503 Service Unavailable",
        {
            "needs_bootstrap": True,
            "runtime": "cgi",
            "detail": f"Backend-Abhängigkeiten fehlen noch ({import_error}). Bitte /install öffnen.",
        },
    )


if __name__ == "__main__" and "--run-bootstrap" in sys.argv:
    _run_bootstrap_worker()
    sys.exit(0)

try:
    from main import app
    from a2wsgi import ASGIMiddleware
    from wsgiref.handlers import BaseCGIHandler

    path = _extract_api_path()
    os.environ["PATH_INFO"] = path
    os.environ["SCRIPT_NAME"] = ""

    wsgi_app = ASGIMiddleware(app)
    BaseCGIHandler(sys.stdin.buffer, _CGI_STDOUT_BIN, sys.stderr, os.environ).run(wsgi_app)

except ImportError as e:
    _handle_zero_dep_bootstrap(_extract_api_path(), str(e))
except Exception as e:
    import traceback

    _send_json(
        "500 Internal Server Error",
        {
            "error": str(e),
            "trace": traceback.format_exc(),
        },
    )
