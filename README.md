# Token Launch Radar (Empirical Peer-Calibrated FDV & Farm Intelligence)

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/okaerepotori-maker/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/okaerepotori-maker/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Built for [make.fun's Token Launch Radar bounty](https://make.fun/bounty/token-radar-01).

## Architecture
- `lib/model.ts`: Two-stage empirical model (`empirical-v3-2stage`) accounting for all 758 snapshot protocols (`40` watchlist, `20` parent-linked >=$50M, `138` early <$50M, `402` live, `158` CEX/infra/wrapped excluded). Stage A fits a Huber-weighted Ridge power-law size curve on `119` priced peers (5-fold OOS R² `+0.126` vs `-0.037` naive `0.25x` baseline, plus split-half holdout validation). Stage B fits an IRLS L2 Logistic token-odds model across `442` clean protocols (`OOS AUC 0.741`, `Brier 0.203`). Stage C computes pro-rata costed farm economics (gas + 4% opportunity cost, hours, net `$/hr`, and verdict) and step-by-step plans.
- `main.ts`: Deterministic Node 22 entrypoint (stdlib only) producing `/output/board.json`, `/output/data.js`, `/output/dashboard/`, `/output/screenshots/`, and `/output/dossier.json`.
- `dashboard/`: Zero-network terminal UI (`56.9 KB`) with an inline SVG size-curve scatter plot, 758-protocol universe reconciliation, browser-side Huber refit parity, 3-protocol side-by-side comparison, Refit Sandbox sliders, and costed farm plan drawer.

## Run locally

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```
