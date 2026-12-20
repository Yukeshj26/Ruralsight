# Privacy, Media Handling & Redaction Rules

1. **Localhost-only boundary:** The server binds to `127.0.0.1:8000` with no remote telemetry, analytics, CDN assets, cloud uploads, or remote map tiles.
2. **Offline JSON field packets (`rs2-field-packet-1`):** Contain opaque `survey_id`, checklist statuses and text notes only. Packets containing `raw_media`, `images`, or `exif` are explicitly rejected (HTTP 422).
3. **Media storage & redaction:** Uploaded images are decoded via Pillow to confirm real MIME type, stripped of all EXIF metadata, and saved outside `web/dist` under `runtime/uploads/media/{project_id}/`. Reports and browser views expose only a blurred, low-detail JPEG preview (`preview_url`), never the raw file. Users can delete media permanently at any time.
4. **Bus GPS privacy:** Normalized CSV ingestion stores ephemeral `trip_token` values only — never persistent vehicle registration numbers or driver IDs. `DELETE /api/v1/projects/{project_id}/fleet/raw-traces` removes raw pings and tokens after aggregation.
5. **No surveillance features:** Number plate OCR, driver identification, live vehicle tracking, fines and blacklists are explicitly excluded.
6. **Export redaction & CSV safety:** JSON/CSV report exports recursively strip `raw_filename`, `preview_filename`, `trip_token`, `ping_id`, `exif`, tokens/secrets, and absolute filesystem paths. Text cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with `'` to prevent spreadsheet formula injection.
