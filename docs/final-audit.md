# Final audit (issues #42, #43, #44)

State: version 0.2.0. Overall result: **pass for a demo**, with one open point. The app has not been tried on a real covered sensor.

Evidence is the automated tests (`npm test`), the browser journeys (`npm run e2e`, Chromium with a synthetic camera) and reading the code and screens.

## 1. Layer boundaries (#42)

| Layer | Result | How it is ensured |
|---|---|---|
| Raw | Pass | The analysed frame is stored as PNG, uploads as the original file. No enhanced or difference image is stored as raw. |
| Measured | Pass | Values come from pixels, calibration or two frames. Values that could not be measured are listed in `unmeasuredFeatures` and shown as "not measured". |
| Inferred | Pass | Overlay layers carry their origin (Measured, Inferred, Simulated, Rejected). `interpretObservation()` is the only path from input to screen or archive, so the caution check cannot be skipped. |
| Revised | Pass | `appendRevision()` only adds to the history. A unit test and a browser journey compare the rest of the record before and after a review. |

Violations found and fixed:

- Constant values for curvature, scatter and rarity were stored and shown as measurements.
- Stability flags were set although one frame cannot show motion.
- The Guide was generated without the caution check.
- Overlays were shifted on images that are not square.
- Older camera records without a source were labelled as placeholders but given the provenance of an authored sample when loaded.

## 2. Wording (#43)

| Found | Now |
|---|---|
| "particle detection events" | "particle-like sensor event candidates", "brief bright spots" |
| Tag `particle-candidate` | `track-like-candidate` |
| "Particle likelihood" | "Track-like shape" |
| Green "signal" badge (1 − artifact risk) | Uncoloured "artifact risk" |
| "supports making a stronger claim", "aligns with particle hypothesis" | Description of the shape only |
| Artifact risk 0% and confidence 95% for a clean shape | Limits that depend on what was checked, with the reason shown in Studio |

A unit test generates text for samples, empty, bright, calibrated, uncalibrated and recurring frames and fails on detection claims. It covers generated text, not the fixed copy on the pages, which was read by hand.

## 3. Journeys (#44)

| Journey | Result |
|---|---|
| 1. Sample → detail → Studio → Archive | Pass |
| 2. Upload → review → save → detail | Pass |
| 3. Camera frame → review → save | Pass |
| 4. Setup guide → calibration → masked analysis | Pass |
| 5. Similar events → review → history → caution | Pass |
| 6. Session → frozen candidate → save | Pass |
| 7. Failure path (unreadable image) | Pass |
| Reload or leaving during a session | Pass |
| Backup → import in another browser, phone layout | Pass |

- **Data**: crystals from the localStorage version are copied to IndexedDB and the old entry is kept. A failed save is reported as not saved.
- **Detection on synthetic frames**: no false candidate in 200 noise frames and in a simulated 400-frame session; at least 95% of the drawn tracks found.
- **Speed in Node on the development container**: about 17 ms for 1280×720 and 290 ms for 4000×3000. Phones will be slower.

## Open points

1. **Real sensors.** The 6σ threshold, the calibration limits and the evidence limits have only been checked on synthetic frames. Record a few hours with real covered cameras and compare.
2. iOS Safari was not tested. The phone layout was checked in Chromium with iPhone dimensions.
3. Unused code from Node-AI-Z (`src/home`, `src/revision`, `src/ui/modes`, `src/ui/tabs`, `src/app/NodeStudioPage.tsx` and related files) is still in the repository. The app does not load it.
