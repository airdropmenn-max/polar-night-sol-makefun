// Polar Night SOL Hourly Sprint entry.
//
// Idea: stay invested like buy-and-hold when the tape is calm or rising, but
// let each symbol's own recent trend gate its weight down toward cash when it
// is falling, so a broad 3-day slide is met with insurance instead of full
// exposure. Rebalancing is deliberately rare (every 12 hourly bars) and a
// wide drift band suppresses small trades, because at 15 bps round-trip
// friction churn is the main margin killer on hourly bars. A gentle
// relative-strength tilt (trailing return minus a volatility penalty) leans
// toward the steadier names without ever concentrating past the 25% cap.
//
// Everything is a deterministic function of the bars received: no clock, no
// randomness, no network.
import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

// --- parameters (chosen on a wide plateau, not a dev optimum) ---
const CADENCE = 12; // decide every 12 bars
const LOOK = 16; // trailing bars for trend / volatility
const BAND = 0.035; // ignore weight drift under 3.5% of equity
const TILT_GAIN = 1.8; // relative-strength tilt strength (gentle: tilt is a lean, not a bet)
const GATE_K = 28; // trend-gate steepness (per unit of 24h-scaled return)
const GATE_FLOOR = 0.15; // a falling symbol keeps at least this gate share
const GATE_TOP = 1.08; // a rising symbol may gate slightly above 1
const GATE_CENTER = 0.005; // gate midpoint sits just below a flat 24h trend
const BUY_BAND_FACTOR = 0.8; // re-risking trades clear a slightly narrower band than de-risking ones
const VOL_PENALTY = 0.35;
const EXP_MIN = 0.55; // never de-risk below 55% invested
const EXP_MAX = 0.97; // keep a small cash buffer even risk-on
const INIT_EXP = 0.95; // cold-start deployment on the first scored bar
const W_CAP = 0.24; // under the 25% harness cap
const W_FLOOR = 0.03;
const SLIPPAGE_BPS = 100;

// Prior weights: liquid majors heavier, memecoins lighter, but kept close
// to equal so the book is not a disguised bet on one name. Unknown symbols
// (should the universe change) fall back to an equal share.
const BASE: Record<string, number> = {
  SOL: 0.19,
  WETH: 0.175,
  JITOSOL: 0.155,
  RAY: 0.13,
  WIF: 0.125,
  POPCAT: 0.115,
  FARTCOIN: 0.11,
};

const history = new Map<string, number[]>();
let filledCount = 0;

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function decide(state: BarsState, batch: Batch): OrderInput[] {
  const symbols = [...state.symbols.keys()];
  const quoteScale = 10 ** state.hello.capital.quote_scale;
  const equity = Number(state.equity) / quoteScale;
  if (!(equity > 0)) return [];

  // Per-symbol trend score and gate from the trailing window.
  const score = new Map<string, number>();
  const gate = new Map<string, number>();
  let haveSignal = false;
  for (const sym of symbols) {
    const h = history.get(sym) ?? [];
    const look = Math.min(LOOK, h.length - 1);
    if (look >= 4) {
      haveSignal = true;
      const ret = h[h.length - 1]! / h[h.length - 1 - look]! - 1;
      let mean = 0;
      const rets: number[] = [];
      for (let j = h.length - look; j < h.length; j++) {
        const r = Math.log(h[j]! / h[j - 1]!);
        rets.push(r);
        mean += r;
      }
      mean /= rets.length;
      let varSum = 0;
      for (const r of rets) varSum += (r - mean) * (r - mean);
      const vol24 = Math.sqrt(varSum / rets.length) * Math.sqrt(24);
      score.set(sym, ret - VOL_PENALTY * vol24);
      const ret24 = (ret * 24) / look;
      gate.set(sym, GATE_FLOOR + (GATE_TOP - GATE_FLOOR) / (1 + Math.exp(-GATE_K * (ret24 + GATE_CENTER))));
    } else {
      score.set(sym, 0);
      gate.set(sym, 1);
    }
  }

  const med = median(symbols.map((s) => score.get(s)!));
  const raw = new Map<string, number>();
  let rawTotal = 0;
  for (const sym of symbols) {
    const base = BASE[sym] ?? 1 / symbols.length;
    const tilt = Math.exp(clamp(TILT_GAIN * (score.get(sym)! - med), -0.55, 0.55));
    const r = base * tilt * gate.get(sym)!;
    raw.set(sym, r);
    rawTotal += r;
  }
  if (!(rawTotal > 0)) return [];

  // Exposure follows the average gate: broad weakness pulls cash up.
  const exposure = haveSignal ? clamp(rawTotal * 1.02, EXP_MIN, EXP_MAX) : INIT_EXP;

  // Normalised weights, capped and floored, renormalised a few passes.
  const weight = new Map<string, number>();
  for (const sym of symbols) weight.set(sym, raw.get(sym)! / rawTotal);
  for (let pass = 0; pass < 3; pass++) {
    let total = 0;
    for (const sym of symbols) {
      const w = clamp(weight.get(sym)!, W_FLOOR, W_CAP);
      weight.set(sym, w);
      total += w;
    }
    for (const sym of symbols) weight.set(sym, weight.get(sym)! / total);
  }

  const scoredBar = state.seq - state.warmupBars;
  // Guardrail insurance: if fills are still scarce late in the window,
  // tighten the band so the >=8 trades rule is comfortably met.
  const band = scoredBar >= 24 && filledCount < 12 ? 0.006 : BAND;

  const sells: OrderInput[] = [];
  const buys: OrderInput[] = [];
  let cashLeft = state.cash;
  for (const sym of symbols) {
    const pos = state.positions.get(sym);
    const curValue = pos ? Number(state.value(sym, pos.qty)) / quoteScale : 0;
    const target = weight.get(sym)! * exposure * equity;
    const diff = target - curValue;
    const effBand = diff > 0 ? band * BUY_BAND_FACTOR : band;
    if (scoredBar !== 0 && Math.abs(diff) < effBand * equity) continue;
    if (diff < 0 && pos && pos.qty > 0n && curValue > 0) {
      const sellBps = Math.min(10_000, Math.floor((-diff / curValue) * 10_000));
      if (sellBps < 50) continue;
      const qty = sellBps >= 9_800 ? pos.qty : (pos.qty * BigInt(sellBps)) / 10_000n;
      if (qty > 0n) sells.push({ side: 'sell', symbol: sym, qty, max_slippage_bps: SLIPPAGE_BPS });
    } else if (diff > 0) {
      let notional = BigInt(Math.floor(diff * quoteScale));
      const cashCap = (cashLeft * 995n) / 1000n;
      if (notional > cashCap) notional = cashCap;
      const room = state.weightRoom(sym);
      if (notional > room) notional = room;
      if (notional < BigInt(Math.floor(25 * quoteScale))) continue;
      cashLeft -= notional;
      buys.push({ side: 'buy', symbol: sym, notional_quote_units: notional, max_slippage_bps: SLIPPAGE_BPS });
    }
  }
  // Sells first so freed cash can fund buys in the same fill bar.
  return [...sells, ...buys].slice(0, state.hello.caps.max_orders_per_bar);
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    for (const fill of batch.fills) if (fill.status === 'filled') filledCount++;
    for (const bar of batch.bars) {
      const h = history.get(bar.symbol) ?? [];
      h.push(Number(bar.c));
      if (h.length > 96) h.shift();
      history.set(bar.symbol, h);
    }
    if (state.warmingUp) return [];
    const scoredBar = state.seq - state.warmupBars;
    if (scoredBar % CADENCE !== 0) return [];
    return decide(state, batch);
  },
});
