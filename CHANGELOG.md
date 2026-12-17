# 📋 MatchTrack Online - Versions-Changelog

## Release: v1.0.4 - 2026-12-17 11:22:47 (Dev Commit: `6c0728c7`)

### 🚀 Letzte Änderungen aus dem Entwicklungs-Repository:
* feat(release): add Zero-SSH FTP static export, CGI auto-bootstrap, and auto-worker (6c0728c7 - 2026-12-17)
* fix(release): avoid batch delayed-expansion bug in build_production.bat (277297e2 - 2026-12-17)
* build(release): auto-increment semver tag and GitHub release in build_production.bat (d8a84a5c - 2026-12-17)
* build(release): auto-increment semver git tag and release in build_production.sh (993bff19 - 2026-12-17)
* feat(account): add self-service account deletion endpoint and /konto-loeschen page (1d78eabd - 2026-12-17)
* fix(hls): strip broken SEI buffering_period NALUs and add native HLS error fallback (62359256 - 2026-12-16)
* fix(hls): scale Phase 1 progress to 98% when ABR is skipped (44c666b4 - 2026-12-16)
* fix(hls): do not mark cancelled ffmpeg jobs as successful (1f9a7119 - 2026-12-16)
* perf(hls): use dynamic CPU threads for ABR and default repair to fast Phase 1 (a564ab7e - 2026-12-16)
* fix(video): add per-stream repair option and improve web HLS fallback (26b702d1 - 2026-12-16)

---
*Automatisch generiert durch die MatchTrack Release Pipeline.*
