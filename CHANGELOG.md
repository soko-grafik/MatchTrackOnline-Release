# 📋 MatchTrack Online - Versions-Changelog

## Release: v1.0.8 - 2026-12-17 12:14:09 (Dev Commit: `ef19ceb8`)

### 🚀 Letzte Änderungen aus dem Entwicklungs-Repository:
* fix(install): allow temporary SECRET_KEY before setup.lock exists (ef19ceb8 - 2026-12-17)
* fix(install): allow FastAPI boot before .env exists and add /install/bootstrap-status (f7fd9032 - 2026-12-17)
* fix(release): route /api directly via matchtrack.py CGI in .htaccess (da86327e - 2026-12-17)
* feat(release): add api.php bridge and async core bootstrap for Zero-SSH FTP installs (55c0e193 - 2026-12-17)
* feat(release): add Zero-SSH FTP static export, CGI auto-bootstrap, and auto-worker (6c0728c7 - 2026-12-17)
* fix(release): avoid batch delayed-expansion bug in build_production.bat (277297e2 - 2026-12-17)
* build(release): auto-increment semver tag and GitHub release in build_production.bat (d8a84a5c - 2026-12-17)
* build(release): auto-increment semver git tag and release in build_production.sh (993bff19 - 2026-12-17)
* feat(account): add self-service account deletion endpoint and /konto-loeschen page (1d78eabd - 2026-12-17)
* fix(hls): strip broken SEI buffering_period NALUs and add native HLS error fallback (62359256 - 2026-12-16)

---
*Automatisch generiert durch die MatchTrack Release Pipeline.*
