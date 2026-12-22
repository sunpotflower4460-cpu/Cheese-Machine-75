# Final audit (issues #42, #43, #44)

State: version 0.3.1. Overall result: **pass**, except that nobody has run it on a physical phone yet.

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

Version 0.2.0 used a threshold of 6σ and passed every synthetic test. On real lens-cap frames it failed: brightened as an automatic gain would, a frame gave hundreds to tens of thousands of false candidates. Real frames are black-clipped, gamma-encoded and interpolated, so their noise reaches much further than Gaussian noise. Since version 0.3.0 the app reads the reach of the noise from each frame. Version 0.3.1 made the cut stricter: 0.3.0 allowed one noise pixel in 100 frames, which is about 70 per hour of observing.

Data: 23 lens-cap frames ([Nikon Z 30 dark frames](https://huggingface.co/datasets/khangly/z30-dark-frames), Khang Ly, CC BY 4.0), rendered at half and full size and at gains of 1, 8 and 32, in sections of 1280 × 720.

| | 0.2.0 | 0.3.1 |
|---|---|---|
| Candidates per section, ISO 1000, 1/8 s, half size, gain 8 | about 17 | 1.0 |
| Candidates per section, ISO 1000, 1/8 s, half size, gain 32 | about 170 | 0.5 |
| Candidates per section, ISO 1000, 1/8 s, full size, gain 32 | about 1,670 | 1.6 |

- **Sessions**: 1,296 comparisons of consecutive frames gave 144 candidates. 143 of them lie on pixels that also stand out in at least two other frames, which means hot pixels. Exposure rose from frame to frame here, so new hot pixels kept appearing; no calibration was applied.
- **Tracks drawn into the real frames** (30 px long), share found at each brightness:

| Setting (all exposures, 1/15 to 30 s) | 60 | 120 | 200 | 255 |
|---|---|---|---|---|
| Gain 1, both ISO values and sizes | 100% | 100% | 100% | 100% |
| ISO 100, gain 8, full size | 72% | 100% | 100% | 100% |
| ISO 1000, gain 8, half size | 42% | 89% | 100% | 100% |
| ISO 1000, gain 8, full size | 2% | 91% | 91% | 100% |
| ISO 100, gain 32, full size | 4% | 64% | 84% | 96% |
| ISO 1000, gain 32, half size | 0% | 0% | 89% | 89% |
| ISO 1000, gain 32, full size | 0% | 0% | 13% | 89% |

  The stricter cut costs sensitivity in the noisiest settings. The app flags frames whose noise hides faint events.
- **Calibration**: 40 different sections used as frames, at four settings and three gains, gave no wrongly masked pixel.

### Video processing

Phones and webcams reduce noise over time and compress their video. To imitate this, sections of the 1/8 s frames were put together as 80-frame recordings at 640 × 360, with hot pixels replaced by nearby noise, five fixed hot pixels added and 12 tracks drawn in. The recordings went through ffmpeg's temporal noise reduction (hqdn3d), H.264 at 2 Mbit/s, both together, and MJPEG.

| Processing | False candidates in 3 × 80 frames | Tracks found at brightness 120 | at 200 |
|---|---|---|---|
| None | 0 | 24 of 36 | 36 of 36 |
| Noise reduction | 0 | 24 of 36 | 36 of 36 |
| H.264 | 0 | 36 of 36 | 36 of 36 |
| Noise reduction and H.264 | 1 | 29 of 36 | 36 of 36 |
| MJPEG | 8 (5 with calibration) | 36 of 36 | 36 of 36 |

With MJPEG, which many USB webcams use, compression spreads a strong hot pixel over its 8 × 8 block, and that causes most of the false candidates. This is an imitation: the processing inside a phone is not public and may behave differently. The cut was chosen with the same frames that these numbers come from.

Six small crops of these frames are part of the tests (`tests/fixtures/z30`).

| Frame size | Time per frame |
|---|---|
| 1280 × 720 | 34 ms |
| 4000 × 3000 | 412 ms |

Phones will be slower.

## Open points

1. **Physical phones and other sensors.** All real noise here comes from one camera model, and phone processing was only imitated. Observe for a few hours with a covered phone and compare the candidates.
2. **Safari on an iPhone.** The journeys pass in WebKit on macOS with a synthetic camera stream. The permission prompt, the real camera and the screen lock of an iPhone are not covered.
3. **Evidence limits.** The floors for artifact risk are design choices and cannot be derived from this data.
