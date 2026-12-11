// BTC Ledger bot: slow trend-following on ETH, SOL and RAY quoted in BTC.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in per stdin line,
// exactly one JSON decision line out before the next line is sent, stdin ends
// after the last candle. Prices are decimal integer strings in pBTC (10^-12
// BTC) per whole unit of the asset. No network, no randomness: two runs on
// the same candles give the same decision on every line.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   - Per asset, track the close history and the bot's own ledger (BTC
//     balance, positions, pending orders), replicating the harness's fill
//     rules with BigInt so position sizing is computed on the true total
//     holdings E.
//   - Buy 33% of total holdings when the 3-hour return (12 candles) is
//     positive and the 12-hour return (48 candles) is positive: the asset
//     is in a confirmed uptrend against BTC. No trade before 49 closes.
//   - While holding, ride the trend but exit (sell 100%) on either a
//     trailing stop of 4% below the highest close since entry, or the
//     12-hour return turning below -1.5% (the trend has reversed).
//   - After a sell, wait 8 steps before buying the same asset again, so a
//     single bounce cannot trigger an immediate re-entry. No new entries
//     in the last 16 steps: a trade that late cannot earn its 0.3% fee.
//
// Candle, hold, buy, sell and pct are the only words this bot trades on:
// every line is answered hold, buy with a pct, or sell with a pct.

const STEP_MS = 15 * 60_000;
const START_PBTC = 1_000_000_000_000n;
const FEE_NUM = 9970n; // 0.3% fee: fills keep 9970/10000 of the value.
const FEE_DEN = 10000n;
const PICO = 1_000_000_000_000n; // 10^12: pBTC per BTC, and 10^-12 units per asset unit.

const BUY_PCT = 33;
const MIN_PCT = 20;
const WARMUP_CLOSES = 49; // need 48 prior closes + the current one
const SHORT_WINDOW = 12; // 3 hours of 15-minute candles
const LONG_WINDOW = 48; // 12 hours
const ENTRY_SHORT = 0.003; // +0.3% over 3 hours to enter
const ENTRY_LONG = 0.0; // 12-hour return must be positive to enter
const EXIT_LONG = -0.015; // 12-hour return below -1.5%: trend reversed, exit
const TRAIL = 0.04; // 4% trailing stop below the peak close since entry
const COOLDOWN_STEPS = 8;
const LAST_ENTRY_STEP = 272; // no new entries in the last 16 steps (4 hours)

const HOLD_LINE = '{"action":"hold"}\n';

/** One asset's state: its close history and its position in our own ledger. */
interface AssetState {
  closes: number[]; // close prices as plain numbers (pBTC); only ratios are used
  lastClose: bigint; // latest close, for valuing the position in total holdings
  position: bigint; // quantity held, in 10^-12 units (0 when flat)
  peak: number; // highest close seen while holding (trailing-stop reference)
  cooldown: number; // steps left before this asset may be bought again
  pending: PendingOrder | null;
}

interface PendingOrder {
  side: 'buy' | 'sell';
  t: number; // t of the candle the order was decided on
  spend: bigint; // buy: pBTC to spend at the fill; sell: quantity to sell
}

const assets = new Map<string, AssetState>();
let balance: bigint = START_PBTC;
let pendingBuySpend = 0n; // pBTC committed to buys not yet filled
let lastStepT: number | null = null;
let stepIndex = -1; // 0-based step count over distinct candle timestamps

function assetState(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], lastClose: 0n, position: 0n, peak: 0, cooldown: 0, pending: null };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const s of assets.values()) {
    if (s.position > 0n && s.lastClose > 0n) e += (s.position * s.lastClose) / PICO;
  }
  return e;
}

/**
 * Apply the pending order of this asset, if the order decided on its previous
 * line fills at this candle's open: that is exactly when this line closes one
 * step after the order's candle. Otherwise the order was rejected (the asset
 * had no candle at the next step) and is dropped with no effect.
 */
function applyPending(s: AssetState, t: number, open: bigint): void {
  const p = s.pending;
  s.pending = null;
  if (p === null) return;
  if (t !== p.t + STEP_MS) {
    // Rejected: the asset had no candle at the next step, so no fill happens.
    // A buy's committed BTC must be released, or pendingBuySpend would keep
    // counting BTC that was never spent and block later entries.
    if (p.side === 'buy') pendingBuySpend -= p.spend;
    return;
  }
  if (p.side === 'buy') {
    pendingBuySpend -= p.spend;
    const qty = (((p.spend * FEE_NUM) / FEE_DEN) * PICO) / open;
    if (qty > 0n) {
      s.position += qty;
      balance -= p.spend;
    }
  } else {
    const qty = p.spend < s.position ? p.spend : s.position;
    if (qty > 0n) {
      s.position -= qty;
      balance += ((qty * open) / PICO) * FEE_NUM / FEE_DEN;
    }
  }
}

/**
 * The decision for one candle line. Returns the exact JSON line to write.
 * A line that cannot be read is answered hold, so the bot stays in lockstep.
 */
function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD_LINE;
  }
  if (c === null || typeof c !== 'object') return HOLD_LINE;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD_LINE;
  }
  const tNum = t as number;
  const openB = BigInt(open);
  const closeB = BigInt(close);
  if (openB <= 0n || closeB <= 0n) return HOLD_LINE;

  // Step index: distinct candle timestamps, in arrival order.
  if (lastStepT === null || tNum !== lastStepT) {
    stepIndex += 1;
    lastStepT = tNum;
  }

  const s = assetState(asset);
  applyPending(s, tNum, openB);
  s.lastClose = closeB;
  const closeNum = Number(closeB);
  s.closes.push(closeNum);
  if (s.cooldown > 0) s.cooldown -= 1;

  const held = s.position > 0n;
  const n = s.closes.length;

  // Warmup: with fewer than 49 closes the 12-hour return does not exist yet.
  if (n < WARMUP_CLOSES) return HOLD_LINE;

  const retShort = closeNum / s.closes[n - 1 - SHORT_WINDOW] - 1; // 12-candle return
  const retLong = closeNum / s.closes[n - 1 - LONG_WINDOW] - 1; // 48-candle return

  if (held) {
    if (closeNum > s.peak) s.peak = closeNum;
    const stopHit = closeNum < s.peak * (1 - TRAIL);
    const trendReversed = retLong < EXIT_LONG;
    if (stopHit || trendReversed) {
      // Sell the whole position: pct 100 of total holdings always covers it.
      const qty = s.position;
      s.pending = { side: 'sell', t: tNum, spend: qty };
      s.cooldown = COOLDOWN_STEPS;
      return '{"action":"sell","pct":100}\n';
    }
    return HOLD_LINE;
  }

  // Flat: only buy a confirmed uptrend, never in the last 16 steps.
  if (s.cooldown > 0 || stepIndex >= LAST_ENTRY_STEP) return HOLD_LINE;
  if (retShort > ENTRY_SHORT && retLong > ENTRY_LONG) {
    const e = totalHoldings();
    if (e <= 0n) return HOLD_LINE;
    // Never commit more BTC than the balance less pending buys can pay.
    const affordable = Number(((balance - pendingBuySpend) * 100n) / e);
    const pct = Math.min(BUY_PCT, affordable);
    if (pct < MIN_PCT) return HOLD_LINE;
    const spend = (e * BigInt(pct)) / 100n;
    s.pending = { side: 'buy', t: tNum, spend };
    pendingBuySpend += spend;
    s.peak = closeNum;
    return `{"action":"buy","pct":${pct}}\n`;
  }
  return HOLD_LINE;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(decide(line))) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
