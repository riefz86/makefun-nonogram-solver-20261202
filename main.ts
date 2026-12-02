// Nonogram solver: exact line solving (DP over block placements) to a fixed
// point, then full probing, then deterministic depth-first search with probing
// at every node. Work is budgeted in line solves, never by the clock, so two
// runs write identical bytes. Plain JavaScript in main.ts (Node 22).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Scratch buffers, reused by every line solve (single-threaded, no reentrancy).
const MAXL = 512;
const MAXK = 256;
const SC = {
  emptyBefore: new Int32Array(MAXL + 1),
  filledBefore: new Int32Array(MAXL + 1),
  fwd: new Uint8Array((MAXK + 1) * (MAXL + 1)),
  bwd: new Uint8Array((MAXK + 1) * (MAXL + 1)),
  canEmpty: new Uint8Array(MAXL),
  canFill: new Uint8Array(MAXL),
  diff: new Int32Array(MAXL + 1),
  rowBuf: new Int8Array(MAXL),
  rowOut: new Int8Array(MAXL),
  colBuf: new Int8Array(MAXL),
  colOut: new Int8Array(MAXL),
};

// One line solved exactly. `line` holds UNKNOWN/FILLED/EMPTY cells, `clue` the
// block lengths. Writes the cells every consistent placement agrees on into
// `out`. Returns false when no placement fits (contradiction).
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const emptyBefore = SC.emptyBefore;
  const filledBefore = SC.filledBefore;
  for (let i = 0; i < L; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const W = L + 1;
  // fwd[j*W+i]: blocks 0..j-1 fit in [0, i). Zero the region first: the
  // scratch is reused across calls, and the loops below do not write every
  // cell (fwd[j][0] and bwd[j][L] stay 0).
  const fwd = SC.fwd;
  fwd.fill(0, 0, (k + 1) * W);
  for (let i = 0; i <= L; i++) fwd[i] = filledBefore[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
      const s = i - len;
      if (!ok && s >= 0 && emptyBefore[i] - emptyBefore[s] === 0) {
        if (j === 1) ok = fwd[s] === 1;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[k * W + L] !== 1) return false;
  // bwd[j*W+i]: blocks j..k-1 fit in [i, L).
  const bwd = SC.bwd;
  bwd.fill(0, 0, (k + 1) * W);
  for (let i = 0; i <= L; i++) bwd[k * W + i] = filledBefore[L] - filledBefore[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W;
    const next = (j + 1) * W;
    for (let i = L - 1; i >= 0; i--) {
      let ok = bwd[base + i + 1] === 1 && line[i] !== FILLED;
      const e = i + len;
      if (!ok && e <= L && emptyBefore[e] - emptyBefore[i] === 0) {
        if (j === k - 1) ok = bwd[k * W + e] === 1;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  // canEmpty[i]: some j blocks before i, the rest after i, cell i empty.
  const canEmpty = SC.canEmpty;
  canEmpty.fill(0, 0, L);
  for (let i = 0; i < L; i++) {
    if (line[i] === FILLED) continue; // a filled cell can never be empty
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W + i] === 1 && bwd[j * W + i + 1] === 1) { canEmpty[i] = 1; break; }
    }
  }
  // canFill[i]: some block j placed covering i, consistent on both sides.
  const canFill = SC.canFill;
  canFill.fill(0, 0, L);
  const diff = SC.diff;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    diff.fill(0, 0, L + 1);
    for (let s = 0; s + len <= L; s++) {
      const e = s + len;
      if (emptyBefore[e] - emptyBefore[s] !== 0) continue;
      let pre;
      if (j === 0) pre = fwd[s] === 1;
      else pre = s >= 1 && line[s - 1] !== FILLED && fwd[j * W + s - 1] === 1;
      if (!pre) continue;
      let suf;
      if (j === k - 1) suf = bwd[k * W + e] === 1;
      else suf = e < L && line[e] !== FILLED && bwd[(j + 1) * W + e + 1] === 1;
      if (!suf) continue;
      diff[s] += 1;
      diff[e] -= 1;
    }
    let run = 0;
    for (let i = 0; i < L; i++) {
      run += diff[i];
      if (run > 0) canFill[i] = 1;
    }
  }
  for (let i = 0; i < L; i++) {
    const f = canFill[i] === 1;
    const e = canEmpty[i] === 1;
    if (!f && !e) return false;
    out[i] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Line solving to a fixed point on `grid` (changed in place). Returns
// 'solved' | 'stuck' | 'contradiction'. `work` counts line solves spent.
function lineSolve(puzzle, grid, budget, dirtyRows, dirtyCols) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = SC.rowBuf.subarray(0, W);
  const rowOut = SC.rowOut.subarray(0, W);
  const colBuf = SC.colBuf.subarray(0, H);
  const colOut = SC.colOut.subarray(0, H);
  let work = 0;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(rowBuf, rows[y], rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(colBuf, cols[x], colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: verify(puzzle, grid) ? 'solved' : 'contradiction', work };
}

function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  for (let x = 0; x < W; x++) {
    const col = new Array(H);
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!same(lineClue(col), cols[x])) return false;
  }
  return true;
}

// One trial: set one cell, line-solve a copy from dirty flags.
function trial(puzzle, grid, cell, value, budget) {
  const { width: W, height: H } = puzzle;
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = lineSolve(puzzle, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

// Probing on `grid` (changed in place): line solving, then every unknown cell
// tried both ways; a value that contradicts is ruled out, and the cells both
// trials agree on are set. Repeats until a full pass moves nothing.
function probe(puzzle, grid, budget) {
  let work = 0;
  let r = lineSolve(puzzle, grid, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(puzzle, grid, cell, FILLED, budget - work);
      work += a.work;
      if (work > budget) return { status: 'stuck', work };
      if (a.status === 'solved') { grid.set(a.grid); return { status: 'solved', work }; }
      const b = trial(puzzle, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work };
      let changed = false;
      if (a.status === 'contradiction') { grid.set(b.grid); changed = true; }
      else if (b.status === 'contradiction') { grid.set(a.grid); changed = true; }
      else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          r = lineSolve(puzzle, grid, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
          if (work > budget) return { status: 'stuck', work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

// Branch cell: first unknown cell of the line (row or column) with the fewest
// unknown cells.
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
    if (n > 0 && n < bestCount) { bestCount = n; best = first; }
  }
  return best;
}

// Depth-first search with probing at every node. Returns the solved grid or
// null when the work budget runs out (or the puzzle is contradictory, which
// cannot happen for a generated puzzle).
function search(puzzle, budget) {
  let work = 0;
  let out = false;
  let solution = null;
  const visit = (grid) => {
    if (out || solution) return;
    const r = probe(puzzle, grid, budget - work);
    work += r.work;
    if (work > budget) { out = true; return; }
    if (r.status === 'contradiction') return;
    if (r.status === 'solved') { solution = grid; return; }
    const cell = branchCell(puzzle, grid);
    if (cell < 0) return;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      visit(g);
      if (out || solution) return;
    }
  };
  visit(new Int8Array(puzzle.width * puzzle.height));
  return { solution, work, exhausted: out };
}

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// Work budget per puzzle, scaled by size. Large (60-70) puzzles cannot be
// cracked by probing search within any affordable budget (the kit's own
// reference search fails them at 3,000,000 work), so they get a small budget
// and fail fast, keeping the whole set well inside the 60 s wall budget.
function budgetFor(puzzle) {
  const cells = puzzle.width * puzzle.height;
  if (cells > 2000) return 80000;
  return 100000 + cells * 60;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  const { solution } = search(puzzle, budgetFor(puzzle));
  const grid = solution ?? new Int8Array(puzzle.width * puzzle.height);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
