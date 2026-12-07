[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/imart2/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/imart2/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# btc-ledger-bot

A slow trend-following trading bot for the make.fun bounty
[“BTC Ledger: Trade 14 Assets, Keep the Most BTC”](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
(u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4). It starts with
1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute
candles, scored on final BTC × (1 − worst drawdown).

## Strategy

- Buy 33% of total holdings when an asset's 3-hour return is above +0.3%
  **and** its 12-hour return is positive — a confirmed uptrend against BTC.
- Exit the whole position on a 4% trailing stop below the peak close since
  entry, or when the 12-hour return falls below −1.5%.
- After a sell, wait 8 steps before buying the same asset again. No new
  entries in the last 16 steps of the window.
- A BigInt ledger replicates the harness fill rules exactly, so position
  sizing is computed on the true total holdings. Fully deterministic: no
  randomness, the same candles always give the same decisions.

See [STRATEGY.md](STRATEGY.md) for the full reasoning and practice-window
results (final BTC 1.0601, worst drawdown 2.21%, score 1.0366 on the kit's
frozen practice dataset).

## Run it

```sh
node main.ts
```

The bot reads one JSON candle line per line on stdin
(`{"asset":"ETH","t":...,"open":"...","high":"...","low":"...","close":"...","volume":"0"}`)
and answers each with one JSON decision line on stdout
(`{"action":"hold"}` or `{"action":"buy","pct":N}` /
`{"action":"sell","pct":N}`), then exits at end of input. Node 22 or
later, no dependencies, no network.

Grade it locally with the bounty kit (from the unpacked kit directory):

```sh
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver process
```

## Files

- `main.ts` — the bot (single file, erasable TypeScript).
- `STRATEGY.md` — how the bot decides.
- `LICENSE` — MIT.
