#!/usr/bin/python3
import glob
import json
import os
import subprocess
import sys

# Mark runtime as CGI so backend adapts chunk sizes & worker strategy
os.environ["MATCHTRACK_RUNTIME"] = "cgi"

# Pfade absolut ermitteln
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.join(BASE_DIR, "backend")
LIB_DIR = os.path.join(BACKEND_DIR, "lib")
LOCK_FILE = os.path.join(BACKEND_DIR, "setup.lock")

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
    body = json.dumps(payload, ensure_ascii=False)
    sys.stdout.write(f"Status: {status_line}\r\n")
    sys.stdout.write("Content-Type: application/json; charset=utf-8\r\n")
    sys.stdout.write("Cache-Control: no-store\r\n\r\n")
    sys.stdout.write(body)


def _handle_zero_dep_bootstrap(path: str, import_error: str) -> None:
    """
    Minimal CGI handler when FastAPI / a2wsgi are not yet installed.
    Allows the /install UI to detect the state and trigger venv/lib bootstrap
    without requiring manual SSH commands.
    """
    method = os.environ.get("REQUEST_METHOD", "GET").upper()

    if path.rstrip("/") == "/install/status" and method == "GET":
        _send_json(
            "200 OK",
            {
                "installed": os.path.exists(LOCK_FILE),
                "needs_bootstrap": True,
                "runtime": "cgi",
                "detail": import_error,
            },
        )
        return

    if path.rstrip("/") == "/install/bootstrap" and method == "POST":
        if os.path.exists(LOCK_FILE):
            _send_json("403 Forbidden", {"detail": "Application is already installed."})
            return

        req_file = os.path.join(BACKEND_DIR, "requirements.txt")
        venv_dir = os.path.join(BACKEND_DIR, "venv")
        venv_python = os.path.join(venv_dir, "bin", "python")
        logs = []
        try:
            if not os.path.exists(venv_python):
                res_venv = subprocess.run(
                    [sys.executable, "-m", "venv", venv_dir],
                    capture_output=True,
                    text=True,
                    timeout=180,
                )
                logs.append(res_venv.stdout + res_venv.stderr)
                if res_venv.returncode != 0:
                    raise RuntimeError(f"venv creation failed: {res_venv.stderr}")

            res_pip = subprocess.run(
                [venv_python, "-m", "pip", "install", "--no-cache-dir", "-r", req_file, "a2wsgi"],
                capture_output=True,
                text=True,
                timeout=600,
            )
            logs.append(res_pip.stdout[-2000:] + res_pip.stderr[-2000:])
            if res_pip.returncode != 0:
                raise RuntimeError(f"pip install failed: {res_pip.stderr[-1000:]}")

            _send_json(
                "200 OK",
                {
                    "status": "success",
                    "message": "Python-Umgebung erfolgreich eingerichtet.",
                    "logs": "\n".join(logs)[-3000:],
                },
            )
        except Exception as exc:
            _send_json(
                "500 Internal Server Error",
                {
                    "status": "error",
                    "detail": str(exc),
                    "logs": "\n".join(logs)[-3000:],
                },
            )
        return

    _send_json(
        "503 Service Unavailable",
        {
            "needs_bootstrap": True,
            "runtime": "cgi",
            "detail": f"Backend-Abhängigkeiten fehlen noch ({import_error}). Bitte /install öffnen.",
        },
    )


try:
    from main import app
    from a2wsgi import ASGIMiddleware
    from wsgiref.handlers import CGIHandler

    path = _extract_api_path()
    os.environ["PATH_INFO"] = path
    os.environ["SCRIPT_NAME"] = ""

    wsgi_app = ASGIMiddleware(app)
    CGIHandler().run(wsgi_app)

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
