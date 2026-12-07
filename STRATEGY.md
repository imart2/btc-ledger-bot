# Strategy: slow trend-following with a trailing stop

## The problem

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY
against BTC on 15-minute candles. Score = final BTC × (1 − worst
drawdown). Two facts drive every choice below:

1. **Fees punish activity.** Every trade pays 0.3%, so a round trip costs
   0.6%. A single candle moves only ~0.3–0.5% on average, so trading on
   one-candle signals loses money to fees. The bot must trade rarely, on
   multi-hour moves.
2. **The final window is unseen.** It is recorded after entries close, so
   the practice window (1–4 Dec 2026) can only calibrate a robust rule,
   never a fitted one. The rule must win in an uptrend, survive a
   downtrend, and not bleed in chop.

## The rule

Per asset, from its close history only (prices are quoted in BTC):

- **Warmup.** No trade before 49 closes (12 hours of data), so the
  12-hour return exists.
- **Enter long.** Buy 33% of total holdings when the 3-hour return
  (12 candles) is above +0.3% **and** the 12-hour return (48 candles)
  is positive. Both windows must agree the asset is rising against BTC.
- **Ride the trend.** While holding, track the highest close since
  entry.
- **Exit.** Sell 100% (the whole position) when either:
  - the close falls 4% below that peak (trailing stop), or
  - the 12-hour return falls below −1.5% (the trend has reversed).
- **Cool down.** After a sell, wait 8 steps (2 hours) before buying the
  same asset again, so one bounce cannot trigger an immediate re-entry.
- **Stop entering late.** No new entries in the last 16 steps (4 hours):
  a trade that late cannot earn back its fee before the window ends.
  Positions still held at the end are sold by the harness at the latest
  close, so there is no need to force an exit.

## Position sizing and the ledger

The bot keeps its own ledger in exact integers (BigInt): BTC balance,
quantity held per asset, and pending orders. It replicates the harness
fill rules — a buy or sell decided on a candle fills at the next
candle's open with the 0.3% fee, and only when the next candle arrives
exactly one step later — so it always knows whether it holds an asset
and what its total holdings E are. A buy spends 33% of E, but never
more than the BTC balance less the spend of buys still waiting to fill;
if that caps the size below the 20% minimum trade, it holds instead.
A sell of 100% of E always covers the whole position.

Up to three positions of 33% means at most 99% of holdings is ever
invested; the rest stays in BTC as a buffer.

## Why this rule, and what it gave up

The practice window trended up (+7% to +10% per asset), so a plain
buy-and-hold scored 1.050 on it — better than this bot's 1.037. But
buy-and-hold has no defence: on the same candles played in reverse (a
−8% downtrend) it scores 0.810, while this bot scores 0.957, because
the trend exit and trailing stop get it out early and the cooldown
keeps it from buying the falling knife. On return-shuffled practice
data (chop, no trend) it scores 0.98–1.07 across seeds — it does not
bleed to fees. The bot trades the certainty of a small give-up in a
pure uptrend for survival in the regimes it cannot see coming.

## Practice-window result (grade-local, kit's frozen dataset)

- Final BTC: 1.0601, worst drawdown 2.21%, score 1.0366, 9 filled trades.
- Baselines on the same data: hold 1.0000 (no trade, no prize);
  buy-and-hold-everything 1.0503 with a 2.48% drawdown; the kit's
  one-candle momentum baseline trades on every candle and loses to fees.

## Determinism

No randomness anywhere: the same candles always produce the same
decision on every line. All signal arithmetic is on close-price ratios;
all ledger arithmetic is exact BigInt.
