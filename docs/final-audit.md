# Final audit (issues #42, #43, #44)

State: version 0.3.0. Overall result: **pass**, except that nobody has run it on a physical phone yet.

Evidence is the automated tests (`npm test`), the browser journeys (`npm run e2e`) in Chromium and in WebKit on macOS, real dark frames from a Nikon Z 30, and reading the code and screens.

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
- **Speed in Node on the development container**: see the table in section 4.

## 4. Real sensor noise

Version 0.2.0 used a threshold of 6σ and passed every synthetic test. On real lens-cap frames it failed: brightened as an automatic gain would, a frame gave hundreds to tens of thousands of false candidates. Real frames are black-clipped, gamma-encoded and interpolated, so their noise reaches much further than Gaussian noise. Version 0.3.0 reads the reach of the noise from each frame.

Data: 23 lens-cap frames ([Nikon Z 30 dark frames](https://huggingface.co/datasets/khangly/z30-dark-frames), Khang Ly, CC BY 4.0), rendered at half and full size and at gains of 1, 8 and 32, in sections of 1280 × 720.

| | 0.2.0 | 0.3.0 |
|---|---|---|
| Candidates per section, ISO 1000, 1/8 s, half size, gain 8 | about 17 | 1.3 |
| Candidates per section, ISO 1000, 1/8 s, half size, gain 32 | about 170 | 0.8 |
| Candidates per section, ISO 1000, 1/8 s, full size, gain 32 | about 1,670 | 2.9 |

- **Sessions**: 1,296 comparisons of consecutive frames gave 196 candidates. 194 of them lie on pixels that also light up in other frames, which means hot pixels. Exposure rose from frame to frame here, so new hot pixels kept appearing; no calibration was applied.
- **Tracks drawn into the real frames** (30 px long): at brightness 200 and above, 89–100% were found in every setting. At brightness 60 it ranged from 0% at the highest noise to 100% at the lowest. The app flags frames whose noise hides faint events.
- **Calibration**: 40 different sections used as frames, at four settings and three gains, gave no wrongly masked pixel.

Six small crops of these frames are part of the tests (`tests/fixtures/z30`).

| Frame size | Time per frame |
|---|---|
| 1280 × 720 | 34 ms |
| 4000 × 3000 | 412 ms |

Phones will be slower.

## Open points

1. **Physical phones.** Phone cameras process video differently from a still camera: they reduce noise over time and compress. Observe for a few hours with a covered phone and compare the candidates.
2. **Safari on an iPhone.** The journeys pass in WebKit on macOS with a synthetic camera stream. The permission prompt, the real camera and the screen lock of an iPhone are not covered.
3. **Evidence limits.** The floors for artifact risk are design choices and cannot be derived from this data.
