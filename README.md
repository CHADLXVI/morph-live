# MORPH Watch

An independent, auto-updating holder dashboard for $MORPH on Robinhood Chain.

**Live page:** https://chadlxvi.github.io/morph-live/

Not affiliated with AlphaMorph. Not financial advice.

## What it shows
- **Project health (Alpha Check):** research releases from the project's public changelog, treasury stablecoins, creator fees claimed, staking, HEY Research builder rank, and three market-health gauges.
- **Price story (Alpha Chart):** 4h candles since launch (log scale), fib levels of the run to the high, 7-day range, holders $100+ per day, and who bought or sold in the last 24 hours by wallet size.
- **Team & treasury check:** whether team wallets have sold MORPH, treasury balances on Robinhood Chain and Ethereum, and staking payouts.

## How it updates
A GitHub Action (`.github/workflows/update.yml`) runs `scripts/collect.mjs` then `scripts/stamp.mjs` about every 2 hours. It pulls public data and writes `docs/data/latest.json` and `docs/data/history.json`. The page in `docs/` reads those files. You can also run it any time from the **Actions** tab → **Update MORPH Watch data** → **Run workflow**.

## Data sources
DexScreener (price, liquidity, volume), GeckoTerminal (candles), Blockscout for Robinhood Chain and Ethereum (holders, transfers, team, treasury, staking), HEY Research Builder Radar, and the AlphaMorph changelog RSS feed.

## Definitions
- **Holders $100+:** personal wallets (not contracts or pools) holding MORPH worth $100 or more at that hour's price.
- **People's wallets:** holders that aren't contracts; upgraded smart wallets (EIP-7702) count as people.
- **Who traded:** each wallet's balance now vs. 24 hours ago, grouped by its size 24 hours ago. Wallet-to-wallet transfers are included.
- **Holder history before Nov 29, 2026** was reconstructed once from on-chain transfers; after that, each run adds a new reading.
