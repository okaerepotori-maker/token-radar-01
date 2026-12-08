# Token Launch Radar (Empirical Peer-Calibrated FDV & Farm Intelligence)

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/okaerepotori-maker/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/okaerepotori-maker/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Built for [make.fun's Token Launch Radar bounty](https://make.fun/bounty/token-radar-01).

## Architecture
- `lib/model.ts`: Calibrates empirical `mcap_usd / tvl_usd` multiples by category from all live-token peers in `snapshot.json` (empirical Bayes shrinkage toward the snapshot median), scores all 40 watchlist protocols plus 138 clean early pre-token protocols (`< $50M` TVL) using TVL, 7-day momentum, pre-token maturity, and multi-chain breadth, and derives chain-, TVL-, and category-specific farm plans.
- `main.ts`: Deterministic Node 22 entrypoint (stdlib only) producing `/output/board.json`, `/output/data.js`, `/output/dashboard/`, `/output/screenshots/`, and `/output/dossier.json`.
- `dashboard/`: Zero-network terminal UI with live peer benchmark cards, multi-facet filters (tier, search, category, chain), interactive Model Sandbox sliders, sortable columns, and a detail drawer with browser-side valuation parity verification.

## Run locally

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```
