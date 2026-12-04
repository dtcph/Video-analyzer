# TODO

## Lizenzen gegenprüfen (offen)

Beim Umzug auf V5 wurden `LICENSE` (AGPL-3.0, alte Version / Ultralytics YOLOv8) und
`public/ONNXRUNTIME_THIRD_PARTY_NOTICES.txt` (Microsoft-Volltext) nicht übernommen.
Sie liegen im lokalen Backup `../scene-lens-revision_alt-backup/`.

- [ ] Lizenz für V5 festlegen und `LICENSE` anlegen (Projekt ist nicht kommerziell).
- [ ] D-FINE-M `obj2coco` (Stand der Prüfung 2026-12-04): Code und HF-Modellkarte (`ustc-community/dfine_m_obj2coco`) sagen Apache-2.0. Die README der Autoren warnt aber, dass Objects365-Checkpoints den Objects365-Bedingungen unterliegen können, und die offizielle Objects365-Seite sagt: nur akademische Nutzung (Annotationen CC BY 4.0, Bilder nach Flickr-Bedingungen). Für ein nicht-kommerzielles Studienprojekt vertretbar. Bei jeder anderen Nutzung auf ein reines COCO-Modell (`dfine_m_coco`) wechseln.
- [ ] HSEmotion `enet_b0_8_va_mtl`: Code Apache-2.0 (ohne Einschränkung, laut README von EmotiEffLib), Gewichte auf AffectNet trainiert (Datensatz nur für nicht-kommerzielle Forschung und Lehre), vortrainiert auf VGGFace2 (eigene Bedingungen). Eine ausdrückliche Lizenz für die Gewichte gibt es nicht. Autoren (sb-ai-lab/EmotiEffLib) oder University of Denver fragen.
- [ ] MediaPipe Face Landmarker: Modellkarten nennen Apache-2.0, Google hat nicht schriftlich bestätigt, dass das ganze `.task`-Bündel (BlazeFace, Face Mesh, Blendshapes) und eine Weitergabe darunter fällt. Offene Frage im Google-Forum, keine Antwort.
- [x] Font Awesome Free: CC BY 4.0 verlangt Namensnennung. Laut Font Awesome genügen die eingebetteten Kommentare in den Dateien (im Bundle vorhanden, nicht entfernen) plus der Eintrag in den Notices.
- [ ] `public/ONNXRUNTIME_THIRD_PARTY_NOTICES.txt` stammt aus dem alten Projekt (onnxruntime-web 1.30.0). Gegen das Original von Microsoft für 1.30.0 abgleichen; der Abgleich per GitHub war nicht möglich.
- [ ] Lizenzen der verwendeten Modelle prüfen: D-FINE (`dfine_m_obj2coco`), EfficientNet-Emotionsmodell (`enet_b0_8_va_mtl`), MediaPipe `face_landmarker.task`.
- [ ] Lizenzen der Dependencies prüfen: `onnxruntime-web`, `@mediapipe/tasks-vision`, `@fortawesome/free-solid-svg-icons`.
- [ ] Prüfen, ob der Microsoft-Volltext zu onnxruntime-web in `public/THIRD_PARTY_NOTICES.txt` bzw. `public/` gehört.
- [x] `CLAUDE.md` für V5 neu geschrieben (die alte liegt im Backup).

## eval-Skripte mit puppeteer-core (ins Backup verschoben)

Diese 8 Skripte importierten `puppeteer-core`, das nicht in der `package.json` steht. Sie liegen jetzt in
`../scene-lens-revision_alt-backup/eval/scripts/`: `models.ts`, `perf.ts`, `run.ts`, `sheet.ts`, `shots.ts`,
`smoke.ts`, `treemap.ts`, `ttfr.ts`. Sie sind außerdem in der Git-Historie (`feature/scene-lens-revision`) enthalten.

- [ ] Bei Bedarf zurückholen und `puppeteer-core` als devDependency ergänzen.

## Evaluierung nur lokal

`eval/fixtures/` (43 Wikimedia-Commons-Bilder mit eigenen Lizenzen) ist nicht mehr im Git getrackt und steht in `.gitignore`.
Die Dateien liegen weiter lokal. In der Git-Historie von `V5` und `feature/scene-lens-revision` sind sie noch enthalten,
solange die Historie nicht umgeschrieben wird.

- [ ] Vor einer Veröffentlichung des Repos entscheiden, ob die Historie bereinigt wird.
