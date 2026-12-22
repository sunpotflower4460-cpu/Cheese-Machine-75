# Cheese Machine 75

**An observation notebook for particle-like sensor event candidates from a covered camera.**

Cover a phone or webcam lens, and the sensor should stay dark. Now and then a few pixels light up. The cause may be a hot pixel, heat, a light leak, or something passing through the sensor. Cheese Machine 75 records these moments, rules out what it can, and shows what is left as a *candidate*.

The philosophy is **don't overclaim**. One camera cannot confirm a particle, so the app never says that it did.

Everything runs in the browser. No image or measurement is uploaded.

## What it does

- **Observation sessions**: samples the camera 1, 2, 5 or 10 times a second and keeps a frame when something bright appears that was absent one sample earlier. Up to 12 candidates wait for review, and they survive a reload. The session also records observing time and why other bright frames were set aside.
- **Dark calibration**: records 30–100 dark frames and maps pixels that are hot or unstable. A baseline belongs to one camera and resolution, and is reported as out of date after 7 days.
- **Single frames and uploads**: runs the same measurements on one camera frame or a JPEG, PNG or WebP file.
- **Candidate review**: shows the raw image, overlays in image-pixel coordinates, quality flags, and a caution check before you save.
- **Archive**: keeps saved events as *Observation Crystals* in IndexedDB, with JSON backup and import, and CSV export.
- **Reviews**: you label an event later (likely artifact, worth a recheck, …). Reviews are appended and never change the original record.
- **Similar events**: finds comparable events in the archive and shows every value behind the match. Their reviews can make the app more cautious, never less.
- **Studio** shows how a result was derived, and **Lab** compares two events.

## Using it

1. Cover the lens completely and keep the device still.
2. Observe → Camera → **Calibrate**.
3. **Observe** → Start observation. The page must stay open and visible; browsers stop the camera in background tabs.
4. Review the candidates: save or discard.
5. Export a backup from time to time. The archive exists only in that browser.

The camera needs HTTPS or `localhost`.

## Development

```bash
npm ci
npm run dev      # development server
npm run lint
npm test         # measurement, real sensor noise, calibration, session, caution, storage
npm run build    # type check and static build in dist/
npm run e2e      # all user journeys in Chromium with a synthetic camera; needs Playwright
```

For `npm run e2e`, install Playwright once: `npm install --no-save playwright@1.63.0 && npx playwright install chromium`. `E2E_BROWSER=webkit npm run e2e` runs the same journeys in Safari's engine. Set `E2E_SHOTS=<folder>` to keep screenshots.

`node tools/evaluate-recording.mjs <video>` runs the detector over a recording of a covered camera and reports candidates, thresholds and which drawn tracks it finds. Needs ffmpeg.

`dist/` is static and uses hash URLs, so any static host works.

## Relationship to Node-AI-Z

Cheese Machine 75 is built on the Node-AI-Z pipeline architecture:

| Node-AI-Z Layer | Cheese Machine 75 Layer |
|---|---|
| Text → Emotional nodes | Image features → Observation nodes |
| Node bindings | Observation bindings |
| Pattern lift | Pattern lift (particle / artifact / geometry) |
| State vector | Observation state vector |
| Home return / caution | Home check (artifact risk, claim softening) |
| Guide / utterance | Observation guide bundle |
| Self-revision | Crystal revision history |
| Memory | Archive + similar event links |

## Mapping / 写像

Cheese Machine 75 では、観測データは一度に完成するのではなく、
**複数の層を経て段階的に変換**される。
この変換の経路を「写像」として明示することで、Guide や Crystal の根拠が追いやすくなる。

「写像」とは、ある情報の世界（例: Raw 画像）を別の情報の世界（例: Measured 特徴量）へ
変換する責務を指す。コード上では関数・型・コメントによってその境界を可視化している。

### 主要写像

| ID | 名前 | 入力 | 出力 | 実装場所 (`src/core/`) |
|---|---|---|---|---|
| **M1** | DarkFramesToBaseline | 暗フレーム列 | BackgroundModel (hot / unstable mask) | `calibration/darkCalibration.ts` |
| **M2** | EventToMeasured | Raw frame | EventFeatures (Measured) | `measurement/analyzeFrame.ts` |
| **M3** | FramesToTemporalEvidence | 連続する2フレーム | TemporalEvidence (Measured) | `session/sessionAnalyzer.ts` |
| **M4** | MeasuredToNodes | EventFeatures + Quality | Nodes / Bindings / Patterns | `runObservationPipeline.ts` |
| **M6** | NodesToStateVector | Nodes / Features / Evidence | ObservationStateVector | `observation/buildObservationStateVector.ts` |
| **M7** | ArchiveToContext | 保存済み Crystal + Review | SimilarContext | `memory/similarCrystals.ts` |
| **M8** | StateToCaution | StateVector + SimilarContext | ObservationHomeCheck | `observation/buildObservationHomeCheck.ts` |
| **M10** | PipelineToGuide | Pipeline result + HomeCheck | GuideBundle | `guide/buildGuideText.ts` |
| **M11** | LayersToCrystal | Raw + Measured + Inferred | ObservationCrystal | `buildObservationCrystal.ts` |
| **M12** | ReviewToRevised | UserReview | Revision history (追記のみ) | `revision/review.ts` |

これにより、「なぜこの Guide が出たか」「Crystal に何が記録されているか」を
M2 → M4 → M6 → M8 → M10 → M11 の順に遡ることができる。

M1 / M2 / M3 の出力が Measured 層、M12 の出力が Revised 層。
M4〜M10の出力は Inferred 層に属する。

特に M6 では、Nodes / Bindings / Patterns / Features を
ObservationStateVector（confidence, artifactRisk, particleLikelihood, caution など）へ写像する。
そのため Guide の根拠は「測定値からノードを立てる」だけでなく、
「そのノード場がどの状態ベクトルを作ったか」まで追える。

写像一覧は `src/core/mappings/mappingCatalog.ts` にも辞書として管理している。


## 4 Layers

1. **Raw**: the captured frame or uploaded file, stored unchanged, with its capture context
2. **Measured**: values computed from pixels, calibration, or two consecutive frames
3. **Inferred**: nodes, patterns, state vector, morphology, caution check, guide, predicted and simulated overlays
4. **Revised**: your reviews and later findings, appended to the history

## How measuring works

- **Background**: median and σ-clipped standard deviation of the frame.
- **Detection**: a spot needs a pixel brighter than the frame's own noise is expected to reach, and at least 6σ and 16 levels above the background. It then grows into connected fainter pixels. Spots of one pixel are counted but are not candidates.
- **Noise reach**: camera noise is not Gaussian, so the app reads the upper tail of the noise from each frame and extends it to the level that noise would pass in about one of 100,000 frames. If that level is high, the frame is flagged, because fainter events cannot be seen.
- **Shape**: weighted principal axes give length and width in pixels, and a quadratic fit gives curvature. Features are scaled to 0–1 and the pixel values stay visible.
- **Sessions**: a candidate must be absent in the previous sample. Static light, known bad pixels, places that flash repeatedly, whole-frame changes and frames that are not dark are set aside, and each reason is counted.
- **Rarity**: the rank among at least 10 saved events measured by the same version. Below that it is shown as "not measured".
- **Evidence limits**: artifact risk has a floor and confidence a ceiling that depend on what was checked:

| Measurement | Lowest artifact risk | Highest confidence |
|---|---|---|
| Built-in sample, or pixels not readable | 50% | 50% |
| Single frame, not calibrated | 40% | 55% |
| Compared with the previous frame, not calibrated | 30% | 65% |
| Single frame, calibrated | 25% | 70% |
| Compared with the previous frame, calibrated | 15% | 80% |

These percentages are design choices that order the evidence. They are not measured probabilities.

## Limits

- Anything that happens between two samples is not seen.
- Phone cameras apply noise reduction and compression that the browser cannot switch off. Faint or one-pixel events can disappear before the app sees them.
- Many browsers do not report the exposure time. It is then shown as "not reported".
- Detection was tested on synthetic tracks and on real lens-cap frames from one camera model (see [the audit](docs/final-audit.md)), not on phones ([test plan, in Japanese](docs/device-test-request.md)) and not against a reference particle detector.
- Not suitable for measuring radiation, or for medical or safety decisions.

## Not planned for now

Cloud accounts, machine-learning classification, cross-device coincidence and particle-physics file formats. The first useful next step would be recordings from covered phone cameras.
