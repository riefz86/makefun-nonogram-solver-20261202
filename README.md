# makefun-nonogram-solver-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/riefz86/makefun-nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/riefz86/makefun-nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver for make.fun's "Build the best nonogram solver, 2 December 2026" bounty ($150). One program (`main.ts`, Node 22, no dependencies) answers all 10 puzzles of a set.

## Approach

- **Exact line solving**: dynamic programming over block placements (forward/backward feasibility) settles every cell all consistent placements agree on, iterated to a fixed point.
- **Full probing**: every unknown cell is tried both ways with propagation; a value that contradicts is ruled out, and cells both trials agree on are fixed.
- **Deterministic depth-first search** with probing at every node, branching on the first unknown cell of the most-constrained line.
- **Work-budgeted, never clock-budgeted**: the search budget is counted in line solves, so two runs write byte-identical outputs. Large (60–70) puzzles get a small budget and fail fast, keeping the whole set well inside the 60-second wall budget.

## Local grade (practice set)

`node cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver process` — 600,000 (6/10 practice puzzles solved; the four 60–70 puzzles are not cracked by probing search — the kit's own reference search fails them too at 3,000,000 work).

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt`, writes `/output/<id>/solution.txt` (`#` filled, `.` empty).
