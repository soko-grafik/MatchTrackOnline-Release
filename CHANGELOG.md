# 📋 MatchTrack Online - Versions-Changelog

## Release: v1.0.11 - 2026-12-17 13:44:56 (Dev Commit: `2a6123f1`)

### 🚀 Letzte Änderungen aus dem Entwicklungs-Repository:
* fix(cgi): redirect sys.stdout to stderr in matchtrack.py so startup prints never corrupt HTTP headers (2a6123f1 - 2026-12-17)
* fix(backend): make cv2 and numpy imports optional at startup for core-only installs (a85e46bc - 2026-12-17)
* fix(install): default UPLOAD_DIR to backend/uploads in CGI/FTP mode and guard import-time makedirs (cb5591a0 - 2026-12-17)
* fix(install): allow temporary SECRET_KEY before setup.lock exists (ef19ceb8 - 2026-12-17)
* fix(install): allow FastAPI boot before .env exists and add /install/bootstrap-status (f7fd9032 - 2026-12-17)
* fix(release): route /api directly via matchtrack.py CGI in .htaccess (da86327e - 2026-12-17)
* feat(release): add api.php bridge and async core bootstrap for Zero-SSH FTP installs (55c0e193 - 2026-12-17)
* feat(release): add Zero-SSH FTP static export, CGI auto-bootstrap, and auto-worker (6c0728c7 - 2026-12-17)
* fix(release): avoid batch delayed-expansion bug in build_production.bat (277297e2 - 2026-12-17)
* build(release): auto-increment semver tag and GitHub release in build_production.bat (d8a84a5c - 2026-12-17)

---
*Automatisch generiert durch die MatchTrack Release Pipeline.*
