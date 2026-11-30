# Spotlight document-scroll evidence — PR #647

These are unchanged original PNG screenshots and WebM recordings captured from the **same candidate**, not pre-fix/post-fix comparisons. This bounded, sanitized selection is committed with explicit owner authorization as a fallback to direct GitHub media attachment. No app or workflow change is part of this evidence publication.

## Provenance and validation

- Tested source commit: `32c19313b441435f9e09240d0b309de7601bb2d7`.
- [PR #647](https://github.com/planetaryescape/gbfm/pull/647), [CI run 46488554624](https://github.com/planetaryescape/gbfm/actions/runs/46488554624), [browser job 142094595247](https://github.com/planetaryescape/gbfm/actions/runs/46488554624/job/142094595247).
- That source commit passed all nine CI jobs; Chromium executed 25 spotlight tests (31 tests including dashboard coverage), with no retries. This is not a claim about later evidence-only commits; consult the PR checks for their status.
- Captured by `apps/www/e2e/spotlight.spec.ts` long-entry cases using the checked-out production build in the existing digest-pinned Playwright CI container. Original attachments were recovered from that job's evidence log, then copied byte-for-byte; no recompression, cropping, speed changes or transcoding.
- Disposable synthetic API fixture: “Synthetic spotlight”, “Second record”, “Synthetic track”, “Fixture artist”, and 30 generated “Listening note N.” paragraphs. No real user data, account writes, production CSS injection or live Spotify playback.
- Reduced motion is enabled. Tests assert wheel and gg/j/G document movement, no independent stage scrolling, final-paragraph visibility, Previous entry and Back to start. Both published and draft modes were tested at all three viewports; this selection shows published-mode captures only.

## Files

“entry-before-scroll” means the entry top before wheel/key scrolling. “entry-after-G” means the bottom of the **same entry in the same candidate** after the G key; it is not a pre-fix comparison. The videos show the full short automated test, including navigation and return to the intro, at original speed.

| File | Viewport (CSS px) | Bytes | Description |
| --- | --- | ---: | --- |
| [desktop-published-entry-before-scroll.png](desktop-published-entry-before-scroll.png) | 1440×900 | 48,582 | Desktop entry top |
| [desktop-published-entry-after-G.png](desktop-published-entry-after-G.png) | 1440×900 | 45,428 | Desktop entry bottom after G |
| [mobile-published-entry-before-scroll.png](mobile-published-entry-before-scroll.png) | 390×844 | 34,893 | Mobile viewport entry top |
| [mobile-published-entry-after-G.png](mobile-published-entry-after-G.png) | 390×844 | 31,747 | Mobile viewport entry bottom after G |
| [short-desktop-published-entry-before-scroll.png](short-desktop-published-entry-before-scroll.png) | 1440×633 | 36,971 | Short desktop entry top |
| [short-desktop-published-entry-after-G.png](short-desktop-published-entry-after-G.png) | 1440×633 | 32,776 | Short desktop entry bottom after G |
| [desktop-published-video.webm](desktop-published-video.webm) | 1440×900 | 304,787 | Original VP9 WebM, 1.96 s |
| [mobile-published-video.webm](mobile-published-video.webm) | 390×844 | 199,856 | Original VP9 WebM, 2.08 s; see canvas note below |

Media total: **735,040 bytes**. PNG pixel dimensions equal their viewports. Both original video canvases are **1440×900**, as configured by Playwright; the mobile viewport occupies only the left portion of its canvas, with gray padding to the right/bottom. That padding is recording output, not an app layout defect. Use the PNGs for full-size mobile inspection. Video playback depends on the browser/GitHub viewer; a blob or raw link is not a promise of inline playback. Download the unchanged WebM if necessary.

## Measured geometry after G

| Viewport | Document height / scrollTop | Stage height / scrollHeight / scrollTop |
| --- | --- | --- |
| 1440×900 | 1737 / 837 | 1485 / 1485 / 0 |
| 1440×633 | 1737 / 1104 | 1485 / 1485 / 0 |
| 390×844 | 2258 / 1414 | 1950 / 1950 / 0 |

Values are CSS pixels from the original geometry attachments. They demonstrate the tested synthetic candidate behavior, not production performance or matched pre/post-fix improvement. Coverage is Chromium desktop/mobile viewports only; no WebKit, physical-iPhone, live-provider, performance or LCP claim is made. No native mobile changes, merge or deployment.

The existing log reporter remains to retain evidence from future browser runs without workflow permission changes. Its base64 output is not committed here. This directory is a bounded review snapshot, not an ongoing media archive.
