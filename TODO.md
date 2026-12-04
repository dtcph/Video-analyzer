# TODO

## Lizenzen gegenprüfen (offen)

Beim Umzug auf V5 wurden `LICENSE` (AGPL-3.0, alte Version / Ultralytics YOLOv8) und
`public/ONNXRUNTIME_THIRD_PARTY_NOTICES.txt` (Microsoft-Volltext) nicht übernommen.
Sie liegen im lokalen Backup `../scene-lens-revision_alt-backup/`.

- [ ] Lizenz für V5 festlegen und `LICENSE` anlegen.
- [ ] Lizenzen der verwendeten Modelle prüfen: D-FINE (`dfine_m_obj2coco`), EfficientNet-Emotionsmodell (`enet_b0_8_va_mtl`), MediaPipe `face_landmarker.task`.
- [ ] Lizenzen der Dependencies prüfen: `onnxruntime-web`, `@mediapipe/tasks-vision`, `@fortawesome/free-solid-svg-icons`.
- [ ] Prüfen, ob der Microsoft-Volltext zu onnxruntime-web in `public/THIRD_PARTY_NOTICES.txt` bzw. `public/` gehört.
- [ ] `CLAUDE.md` für V5 neu schreiben (die alte liegt im Backup).

## eval-Skripte mit puppeteer-core (ins Backup verschoben)

Diese 8 Skripte importierten `puppeteer-core`, das nicht in der `package.json` steht. Sie liegen jetzt in
`../scene-lens-revision_alt-backup/eval/scripts/`: `models.ts`, `perf.ts`, `run.ts`, `sheet.ts`, `shots.ts`,
`smoke.ts`, `treemap.ts`, `ttfr.ts`. Sie sind außerdem in der Git-Historie (`feature/scene-lens-revision`) enthalten.

- [ ] Bei Bedarf zurückholen und `puppeteer-core` als devDependency ergänzen.
