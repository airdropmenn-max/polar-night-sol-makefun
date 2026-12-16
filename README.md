# Polar Night — trend-gated SOL basket

[![make.fun bounty](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)
[![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/airdropmenn-max/polar-night-sol-makefun/rank.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)
[![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/airdropmenn-max/polar-night-sol-makefun/reward.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)

Entry for the [Polar Night SOL Hourly Sprint](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242) on make.fun.

## Strategy

Long-only hourly basket over FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH and
WIF. The book stays near fully invested while the tape is calm or rising,
but each symbol's own trailing 16-hour trend gates its weight down toward
cash when it is falling, so a broad three-day slide is met with insurance
instead of full buy-and-hold exposure. A gentle relative-strength tilt
(trailing return minus a volatility penalty) leans toward steadier names,
weights are capped at 24% per symbol, and rebalancing happens only every
12 bars behind a 3.5%-of-equity drift band — at 15 bps of friction per
trade, churn is the main margin killer on hourly bars. Cold start deploys
95% on the first scored bar.

Fully deterministic: no clock, no randomness, no network. `main.ts` speaks
the bars-replay protocol through the vendored kit SDK in `vendor/`.

## License

MIT — see `LICENSE`.
