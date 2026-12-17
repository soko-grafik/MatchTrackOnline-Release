# 📋 MatchTrack Online - Versions-Changelog

## Release: 2026-12-17 09:52:59 (Dev Commit: `1d78eabd`)

### 🚀 Letzte Änderungen aus dem Entwicklungs-Repository:
* feat(account): add self-service account deletion endpoint and /konto-loeschen page (1d78eabd - 2026-12-17)
* fix(hls): strip broken SEI buffering_period NALUs and add native HLS error fallback (62359256 - 2026-12-16)
* fix(hls): scale Phase 1 progress to 98% when ABR is skipped (44c666b4 - 2026-12-16)
* fix(hls): do not mark cancelled ffmpeg jobs as successful (1f9a7119 - 2026-12-16)
* perf(hls): use dynamic CPU threads for ABR and default repair to fast Phase 1 (a564ab7e - 2026-12-16)
* fix(video): add per-stream repair option and improve web HLS fallback (26b702d1 - 2026-12-16)
* docs: update README.md to reflect current implementation (acd19319 - 2026-12-16)
* fix: restore generate_sql_dump, upload_to_ftp, run_ftp_backup_job in backup_service (d9d66463 - 2026-12-16)
* feat: add selective full export/import backup and migration (bb9cf2a5 - 2026-12-16)
* feat(permissions): add UPLOAD module permission and remove remaining TACTICS references (b52e95c2 - 2026-12-07)

---
*Automatisch generiert durch die MatchTrack Release Pipeline.*
