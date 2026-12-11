# TODO

## Lizenzen (Modelle offen)

Die alte `LICENSE` (AGPL-3.0, Object Counter / YOLOv8) liegt im lokalen Backup `../scene-lens-revision_alt-backup/`. V5 hat eine neue `LICENSE` (MIT, eigener Code). Offen sind nur noch die Modell-Lizenzen.

- [x] Lizenz für V5: MIT für den eigenen Code (`LICENSE`, `package.json`, README, Notices). Die Modelle bleiben auf nicht-kommerzielle Nutzung beschränkt (siehe unten). Änderbar, falls du eine andere Lizenz willst, z. B. eine Nicht-kommerziell-Lizenz.
- [ ] D-FINE-M `obj2coco` (Stand der Prüfung 2026-12-04): Code und HF-Modellkarte (`ustc-community/dfine_m_obj2coco`) sagen Apache-2.0. Die README der Autoren warnt aber, dass Objects365-Checkpoints den Objects365-Bedingungen unterliegen können, und die offizielle Objects365-Seite sagt: nur akademische Nutzung (Annotationen CC BY 4.0, Bilder nach Flickr-Bedingungen). Für ein nicht-kommerzielles Studienprojekt vertretbar. Bei jeder anderen Nutzung auf ein reines COCO-Modell (`dfine_m_coco`) wechseln.
- [ ] HSEmotion `enet_b0_8_va_mtl`: Code Apache-2.0 (ohne Einschränkung, laut README von EmotiEffLib), Gewichte auf AffectNet trainiert (Datensatz nur für nicht-kommerzielle Forschung und Lehre), vortrainiert auf VGGFace2 (eigene Bedingungen). Eine ausdrückliche Lizenz für die Gewichte gibt es nicht. Autoren (sb-ai-lab/EmotiEffLib) oder University of Denver fragen.
- [ ] MediaPipe Face Landmarker: Modellkarten nennen Apache-2.0, Google hat nicht schriftlich bestätigt, dass das ganze `.task`-Bündel (BlazeFace, Face Mesh, Blendshapes) und eine Weitergabe darunter fällt. Offene Frage im Google-Forum, keine Antwort.
- [ ] Text recognition (OCR, part of V5): PP-OCRv5 mobile detection (`ppocrv5_mobile_det.onnx`, RapidOCR ModelScope tag v3.4.0, SHA-256 `4d97c44a…78ae`) and Korean recognition (`ppocrv5_korean_mobile_rec.onnx`, `monkt/paddleocr-onnx`, SHA-256 `322f1401…eaa`). Original models and PaddleOCR code are Apache-2.0 (model cards), the ONNX files are community conversions that state Apache-2.0. The training data of the models is not documented in detail. Check against the original Paddle models if the project ever leaves non-commercial use.
- [x] Font Awesome Free: CC BY 4.0 verlangt Namensnennung. Laut Font Awesome genügen die eingebetteten Kommentare in den Dateien (im Bundle vorhanden, nicht entfernen) plus der Eintrag in den Notices.
- [ ] `public/ONNXRUNTIME_THIRD_PARTY_NOTICES.txt` stammt aus dem alten Projekt (onnxruntime-web 1.30.0). Gegen das Original von Microsoft für 1.30.0 abgleichen; der Abgleich per GitHub war nicht möglich.
- [x] Lizenzen der Dependencies geprüft (2026-12-04): onnxruntime-web MIT, tasks-vision Apache-2.0, Font Awesome CC BY 4.0 und MIT.
- [x] Microsoft-Volltext liegt als `public/ONNXRUNTIME_THIRD_PARTY_NOTICES.txt` in `public/` und ist verlinkt.
- [x] `CLAUDE.md` für V5 neu geschrieben (die alte liegt im Backup).

## eval-Skripte mit puppeteer-core (ins Backup verschoben)

Diese 8 Skripte importierten `puppeteer-core`, das nicht in der `package.json` steht. Sie liegen jetzt in
`../scene-lens-revision_alt-backup/eval/scripts/`: `models.ts`, `perf.ts`, `run.ts`, `sheet.ts`, `shots.ts`,
`smoke.ts`, `treemap.ts`, `ttfr.ts`. Sie sind außerdem in der Git-Historie (`feature/scene-lens-revision`) enthalten.

- [ ] Bei Bedarf zurückholen und `puppeteer-core` als devDependency ergänzen. Gleiches gilt für `eval/scripts/ocr_bench.mjs` (OCR-Bench; läuft mit `PUPPETEER_FROM=<Ordner mit node_modules/puppeteer-core>`).

## Evaluierung nur lokal

`eval/fixtures/` (43 Wikimedia-Commons-Bilder mit eigenen Lizenzen) ist nicht mehr im Git getrackt und steht in `.gitignore`.
Die Dateien liegen weiter lokal. In der Git-Historie von `V5` und `feature/scene-lens-revision` sind sie noch enthalten,
solange die Historie nicht umgeschrieben wird.

- [ ] Vor einer Veröffentlichung des Repos entscheiden, ob die Historie bereinigt wird.
