# CTA browser regression

This package isolates browser-test dependencies from Rigby's application package and lockfile. Run the following from the repository root (Node 20 or newer):

```powershell
npm ci
npm ci --prefix test/cta-browser
node test/cta-browser/node_modules/playwright/cli.js install chromium --only-shell
node scripts/check-cta-functional.mjs
node scripts/check-cta-frames.mjs
node scripts/check-cta-frame-pixels.mjs --self-test
```

The browser commands start their own loopback Vite server on an available port and close the server and Chromium afterward. They can instead use an existing development server with `--url http://127.0.0.1:1420/`. Functional tests read the existing DEV observer, so a production preview is insufficient. Avoid changing application source during a run: Vite reloads invalidate active UI scenarios.

Reports, screenshots, per-frame PNGs and the saved `.rigby` project are written under `test/cta-browser/reports/`, which is ignored by Git. Use `--out DIRECTORY` to retain another run. The numeric comparison needs no browser installation.

| Command | Default output | Exit status |
| --- | --- | --- |
| `check-cta-functional.mjs` | `functional/functional-report.html` and JSON | Nonzero for a failed UI assertion or unapproved application error |
| `check-cta-frames.mjs` | `frame-numeric/index.html`, `frames.json`, `frames.csv` | Nonzero for failed geometry, timing or round-trip budgets |
| `check-cta-frame-pixels.mjs` | `frame-pixels/index.html`, JSON, CSV and PNGs | Nonzero if either matched geometry or actual native renderer comparison fails |

The pixel command currently reports actual cross-renderer failures: the original demo fills triangles each frame, while the native software renderer warps a baked texture. The report preserves the differences and thresholds. A successful geometry comparison does not turn a renderer failure into a pass. See [the regression report](../../docs/cta-functional-regression.md).

To inspect a shorter sequence:

```powershell
node scripts/check-cta-frames.mjs --case walk --duration .2 --fps 30
node scripts/check-cta-frame-pixels.mjs --case walk --duration .2 --out test/cta-browser/reports/pixel-smoke
```

Optional environment overrides: `CTA_PLAYWRIGHT_MODULE` is an absolute path or file URL to an installed Playwright ESM entry; `CTA_CHROMIUM_EXECUTABLE` selects a compatible Chromium executable. The pinned package is the normal reproducible route.

The reference is the reviewed, migrated classic-script demo, including the documented numerical repairs. These commands do not run proprietary Cartoon Animator or verify GPU/external-engine playback.

`--self-test` checks the matched-rendering oracle with intact data, changed UVs, missing triangles, empty output and displaced vertices. It also verifies that two empty images cannot count as success. Self-test results are reported separately from the actual native-renderer failures.
