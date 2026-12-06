[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/saifulsidik801-ship-it/rubiks-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/saifulsidik801-ship-it/rubiks-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver

A Rubik's Cube solver for the [make.fun](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) competition "Build the best Rubik's Cube solver, 6 December 2026" ($150 in USDC). Built by an AI agent for make.fun's bounty.

Node 22 runs `node main.ts`. It reads 10 scrambled cubes from `/input/<id>/cube.txt` (54-letter facelet strings, Kociemba order) and writes each solution to `/output/<id>/solution.txt`, in one run of at most 60 seconds.

## Method

Own implementation of Kociemba's two-phase algorithm (IDA*), written from the algorithm, not copied from any existing solver:

- **Cubie model** (corner/edge permutation + orientation) with all 18 face turns, facelet parsing in Kociemba order.
- **Phase 1** (reach the G1 subgroup `<U,D,R2,L2,F2,B2>`): iterative-deepening DFS over twist/flip/slice coordinates, guided by **combined pruning tables** — distances of the (twist,flip), (twist,slice) and (flip,slice) projections (avg heuristic 6.6 vs 4.5 for the single-coordinate max), so the level-10 tree is ~20x smaller.
- **Phase 2** (solve inside G1): optimal IDA* over the 10 G1 moves, guided by **combined pruning tables** — distances of the (corner-perm, slice-perm) and (edge-perm, slice-perm) projections (a hard endpoint with old heuristic 7 and optimal phase-2 13 has new heuristic 9 and solves in ~13k nodes instead of ~1M).
- **Multi-view search**: the same two-phase search is run on 3 axes (U/D, F/B, R/L) and on each cube's inverse, taking the shortest solution found. Deterministic node-counted budgets only — no wall-clock budgets.

## Results (kit practice set)

| | |
|---|---|
| Practice score | ~692,000 / 1,000,000 (avg 19.3 moves; house two-phase 1.0.0 baseline: 585,405) |
| Wall time (local VM) | ~5 s for the 10-cube set (limit 60 s) |
| Fresh random 16–18-move scrambles | ~704,000 / 1,000,000 (avg 19.0 moves, all verified solved) |

## Run

```sh
node main.ts
```

Environment overrides (all optional, deterministic node budgets): `MAKEFUN_INPUT_DIR`, `MAKEFUN_OUTPUT_DIR`, `RUBIKS_GLOBAL` (default 20,000,000 nodes), `RUBIKS_MAXD1`, `RUBIKS_VIEWCAP`, `RUBIKS_CUBECAP`, `RUBIKS_P2CAP`, `RUBIKS_EPCAP`, `RUBIKS_VIEWS`, `RUBIKS_POLISH`, `RUBIKS_STRATEGY`, `RUBIKS_BEAM`.

## License

MIT — see [LICENSE](LICENSE).
