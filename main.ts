// Rubik's cube solver — own implementation (Kociemba two-phase IDA* + multi-view
// search + bounded optimal polish). Written from the algorithm, not copied from
// any existing solver. Node 22, plain JavaScript in a .ts file (erasable syntax
// only: no enums, namespaces, or parameter properties).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FACES = 'URFDLB';
// Corner slots URF UFL ULB UBR DFR DLF DBL DRB; edge slots UR UF UL UB DR DF DL DB FR FL BL BR.
const C_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const E_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const C_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const E_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Six basic quarter turns, cubejs/Kociemba convention:
// newCp[i] = cp[m.cp[i]], newCo[i] = (co[m.cp[i]] + m.co[i]) % 3, same for edges.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// Move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
export const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (const s of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + s);
export function moveFace(m) { return (m / 3) | 0; }
export function moveInv(m) { return (m - (m % 3)) + (2 - (m % 3)); }

// 18-move cubie tables, built by composing basic turns.
const MCP = []; const MCO = []; const MEP = []; const MEO = [];
for (let f = 0; f < 6; f++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7]; let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    const b = BASIC[f];
    const ncp = new Array(8); const nco = new Array(8);
    const nep = new Array(12); const neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[b.cp[i]]; nco[i] = (co[b.cp[i]] + b.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[b.ep[i]]; neo[i] = (eo[b.ep[i]] + b.eo[i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
    MCP.push(Int8Array.from(cp)); MCO.push(Int8Array.from(co));
    MEP.push(Int8Array.from(ep)); MEO.push(Int8Array.from(eo));
  }
}
export const FACE_OF = MOVE_NAMES.map((_, m) => moveFace(m));

// ---------- cubie state ----------
export function solvedState() {
  return { cp: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]), co: new Int8Array(8),
           ep: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), eo: new Int8Array(12) };
}
export function cloneState(s) {
  return { cp: Int8Array.from(s.cp), co: Int8Array.from(s.co),
           ep: Int8Array.from(s.ep), eo: Int8Array.from(s.eo) };
}
export function applyMove(s, m) {
  const cp = MCP[m]; const co = MCO[m]; const ep = MEP[m]; const eo = MEO[m];
  const ncp = new Int8Array(8); const nco = new Int8Array(8);
  const nep = new Int8Array(12); const neo = new Int8Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = s.cp[cp[i]]; nco[i] = (s.co[cp[i]] + co[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = s.ep[ep[i]]; neo[i] = (s.eo[ep[i]] + eo[i]) % 2; }
  s.cp = ncp; s.co = nco; s.ep = nep; s.eo = neo;
  return s;
}
export function applyMoves(s, moves) { for (const m of moves) applyMove(s, m); return s; }
export function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}
export function invertState(s) {
  const o = solvedState();
  for (let i = 0; i < 8; i++) { o.cp[s.cp[i]] = i; o.co[s.cp[i]] = (3 - s.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { o.ep[s.ep[i]] = i; o.eo[s.ep[i]] = s.eo[i]; }
  return o;
}
export function stateToFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
    out[C_FACELET[i][(n + s.co[i]) % 3]] = C_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
    out[E_FACELET[i][(n + s.eo[i]) % 2]] = E_COLOR[s.ep[i]][n];
  return out.join('');
}
export function faceletsToState(str) {
  if (typeof str !== 'string' || !/^[URFDLB]{54}$/.test(str)) return null;
  for (let i = 0; i < 6; i++) if (str[9 * i + 4] !== FACES[i]) return null;
  const c = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && str[C_FACELET[i][ori]] !== 'U' && str[C_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = str[C_FACELET[i][(ori + 1) % 3]];
    const col2 = str[C_FACELET[i][(ori + 2) % 3]];
    const j = C_COLOR.findIndex((cc) => cc[0] === str[C_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = str[E_FACELET[i][0]]; const b = str[E_FACELET[i][1]];
    let j = E_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = E_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (stateToFacelets(c) !== str) return null;
  return c;
}
export function parseMoveToken(tok) {
  const m = /^([URFDLB])([2']?)$/.exec(tok);
  if (!m) return -1;
  return FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2);
}
export function movesToString(moves) { return moves.map((m) => MOVE_NAMES[m]).join(' '); }
export function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) out.push(moveInv(moves[i]));
  return out;
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) { BINOM[n] = []; for (let k = 0; k <= 4; k++) BINOM[n][k] = 0; }
for (let n = 0; n <= 12; n++) { BINOM[n][0] = 1; for (let k = 1; k <= Math.min(4, n); k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k]; }

export function twistOf(s) {
  let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + s.co[i];
  return t;
}
export function flipOf(s) {
  let t = 0; for (let i = 10; i >= 0; i--) t = t * 2 + s.eo[i];
  return t;
}
export function sliceOf(s) {
  // Combination index of the 4 slice-edge positions, counted from the end so
  // the solved state (slice edges at positions 8..11) is 0.
  const p = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) p.push(i);
  let idx = 0;
  for (let k = 0; k < 4; k++) idx += BINOM[11 - p[3 - k]][k + 1];
  return idx;
}
function lehmer(perm, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
export function cpOf(s) { return lehmer(s.cp, 8); }
export function epUDOf(s) {
  const p = new Array(8);
  for (let i = 0; i < 8; i++) p[i] = s.ep[i];
  return lehmer(p, 8);
}
export function slicePermOf(s) {
  const p = new Array(4);
  for (let i = 0; i < 4; i++) p[i] = s.ep[8 + i] - 8;
  return lehmer(p, 4);
}
function unlehmer(idx, n) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  const perm = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const q = (idx / f) | 0; idx -= q * f; perm[i] = avail.splice(q, 1)[0]; }
  return perm;
}

// ---------- tables: coordinate move tables + pruning tables (BFS) ----------
// G1 moves: U,U2,U' (0,1,2), D,D2,D' (9,10,11), R2 (4), L2 (13), F2 (7), B2 (16).
const G1 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let T = null; // all tables, built once
export function tables() {
  if (T) return T;
  // --- decode helpers for building move tables ---
  function twistDecode(t) {
    const co = new Int8Array(8); let sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    return co;
  }
  function flipDecode(t) {
    const eo = new Int8Array(12); let sum = 0;
    for (let i = 0; i < 11; i++) { eo[i] = t % 2; sum += eo[i]; t = (t / 2) | 0; }
    eo[11] = sum % 2;
    return eo;
  }
  function sliceDecode(idx) {
    // Invert sliceOf: q_k = 11 - p_{3-k}; find q ascending from idx, then p.
    const q = []; let rem = idx;
    for (let k = 4; k >= 1; k--) {
      let p = k - 1;
      while (BINOM[p + 1][k] <= rem) p++;
      q.unshift(p); rem -= BINOM[p][k];
    }
    const pos = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
    // Representative edge array: slice edges (8..11) at those positions,
    // non-slice edges (0..7) in order elsewhere. Only the positions of the
    // slice edges matter for the slice coordinate.
    const ep = new Int8Array(12);
    let si = 0; let ni = 0;
    for (let i = 0; i < 12; i++) {
      if (pos.includes(i)) ep[i] = 8 + si++;
      else ep[i] = ni++;
    }
    return ep;
  }
  // --- coordinate move tables ---
  const twistMove = new Uint16Array(2187 * 18);
  const flipMove = new Uint16Array(2048 * 18);
  const sliceMove = new Uint16Array(495 * 18);
  const cpMove18 = new Uint16Array(40320 * 18);
  const cpMove10 = new Uint16Array(40320 * 10);
  const epMove10 = new Uint16Array(40320 * 10);
  const spMove10 = new Uint8Array(24 * 10);
  const tmpC = solvedState();
  for (let t = 0; t < 2187; t++) {
    const co = twistDecode(t);
    for (let m = 0; m < 18; m++) {
      let v = 0;
      for (let i = 6; i >= 0; i--) v = v * 3 + ((co[MCP[m][i]] + MCO[m][i]) % 3);
      twistMove[t * 18 + m] = v;
    }
  }
  for (let t = 0; t < 2048; t++) {
    const eo = flipDecode(t);
    for (let m = 0; m < 18; m++) {
      let v = 0;
      for (let i = 10; i >= 0; i--) v = v * 2 + ((eo[MEP[m][i]] + MEO[m][i]) % 2);
      flipMove[t * 18 + m] = v;
    }
  }
  for (let t = 0; t < 495; t++) {
    const ep = sliceDecode(t);
    for (let m = 0; m < 18; m++) {
      const p = [];
      for (let i = 0; i < 12; i++) if (ep[MEP[m][i]] >= 8) p.push(i);
      let idx = 0;
      for (let k = 0; k < 4; k++) idx += BINOM[11 - p[3 - k]][k + 1];
      sliceMove[t * 18 + m] = idx;
    }
  }
  for (let t = 0; t < 40320; t++) {
    const cp = unlehmer(t, 8);
    for (let m = 0; m < 18; m++) {
      const np = new Array(8);
      for (let i = 0; i < 8; i++) np[i] = cp[MCP[m][i]];
      cpMove18[t * 18 + m] = lehmer(np, 8);
    }
    for (let g = 0; g < 10; g++) {
      const m = G1[g];
      const np = new Array(8);
      for (let i = 0; i < 8; i++) np[i] = cp[MCP[m][i]];
      cpMove10[t * 10 + g] = lehmer(np, 8);
    }
  }
  for (let t = 0; t < 40320; t++) {
    const ep = unlehmer(t, 8);
    for (let g = 0; g < 10; g++) {
      const m = G1[g];
      const np = new Array(8);
      for (let i = 0; i < 8; i++) np[i] = ep[MEP[m][i]];
      epMove10[t * 10 + g] = lehmer(np, 8);
    }
  }
  for (let t = 0; t < 24; t++) {
    const sp = unlehmer(t, 4);
    for (let g = 0; g < 10; g++) {
      const m = G1[g];
      const np = new Array(4);
      for (let i = 0; i < 4; i++) np[i] = sp[MEP[m][8 + i] - 8];
      spMove10[t * 10 + g] = lehmer(np, 4);
    }
  }
  // --- pruning tables by BFS ---
  function bfs(size, moveTable, nMoves, start) {
    const dist = new Int8Array(size).fill(-1);
    dist[start] = 0;
    const q = new Int32Array(size); let qh = 0; let qt = 0;
    q[qt++] = start;
    let depth = 0;
    while (qh < qt) {
      const levelEnd = qt;
      depth++;
      while (qh < levelEnd) {
        const s = q[qh++];
        const base = s * nMoves;
        for (let m = 0; m < nMoves; m++) {
          const ns = moveTable[base + m];
          if (dist[ns] < 0) { dist[ns] = depth; q[qt++] = ns; }
        }
      }
    }
    return dist;
  }
  const twistD = bfs(2187, twistMove, 18, 0);
  const flipD = bfs(2048, flipMove, 18, 0);
  const sliceD = bfs(495, sliceMove, 18, 0);
  const cpD10 = bfs(40320, cpMove10, 10, 0);
  const epD10 = bfs(40320, epMove10, 10, 0);
  const spD10 = bfs(24, spMove10, 10, 0);
  const cpD18 = bfs(40320, cpMove18, 18, 0);
  // Combined phase-2 pruning tables: distance over G1 moves of the
  // (corner-perm, slice-perm) and (edge-perm, slice-perm) projections.
  // Far stronger than max(cpD10, epD10, spD10) — e.g. a hard endpoint with
  // old h=7 and optimal phase-2 13 has new h=9 and solves in ~13k nodes
  // instead of ~1M. BFS cost is ~0.2 s total.
  function bfsProd(moveA, moveB, sizeA, sizeB, nMoves) {
    const N = sizeA * sizeB;
    const dist = new Int8Array(N).fill(-1);
    dist[0] = 0;
    const q = new Int32Array(N); let qh = 0; let qt = 0;
    q[qt++] = 0;
    let depth = 0;
    while (qh < qt) {
      const levelEnd = qt; depth++;
      while (qh < levelEnd) {
        const s = q[qh++];
        const a = (s / sizeB) | 0; const b = s % sizeB;
        const baseA = a * nMoves; const baseB = b * nMoves;
        for (let g = 0; g < nMoves; g++) {
          const ns = moveA[baseA + g] * sizeB + moveB[baseB + g];
          if (dist[ns] < 0) { dist[ns] = depth; q[qt++] = ns; }
        }
      }
    }
    return dist;
  }
  const cpSpD = bfsProd(cpMove10, spMove10, 40320, 24, 10);
  const epSpD = bfsProd(epMove10, spMove10, 40320, 24, 10);
  // Combined phase-1 pruning tables: distance over all 18 moves of the
  // (twist,flip), (twist,slice) and (flip,slice) projections. Far stronger
  // than max(twistD, flipD, sliceD) — avg heuristic 6.6 vs 4.5 on random
  // scrambles. BFS cost is ~1 s total.
  const tfD = bfsProd(twistMove, flipMove, 2187, 2048, 18);
  const tsD = bfsProd(twistMove, sliceMove, 2187, 495, 18);
  const fsD = bfsProd(flipMove, sliceMove, 2048, 495, 18);
  T = { twistMove, flipMove, sliceMove, cpMove18, cpMove10, epMove10, spMove10,
        twistD, flipD, sliceD, cpD10, epD10, spD10, cpD18, cpSpD, epSpD, tfD, tsD, fsD };
  return T;
}
// Phase-1 heuristic: max of the combined (twist,flip), (twist,slice),
// (flip,slice) distances.
function h1Of(tw, fl, sl) {
  const t = tables();
  return Math.max(t.tfD[tw * 2048 + fl], t.tsD[tw * 495 + sl], t.fsD[fl * 495 + sl]);
}
// Phase-2 heuristic: max of the combined (cp,sp) and (ep,sp) distances.
function h2Of(cp, ep, sp) {
  const t = tables();
  return Math.max(t.cpSpD[cp * 24 + sp], t.epSpD[ep * 24 + sp]);
}

// ---------- search ----------
const OPP = [3, 4, 5, 0, 1, 2];
function oppOrderedOk(f, prevFace) {
  if (f === prevFace) return false;
  if (prevFace >= 0 && OPP[f] === prevFace && f < prevFace) return false;
  return true;
}
// In-place move application on a cubie state object with Int8Array fields.
function applyInPlace(st, m, tmp) {
  const cp = MCP[m]; const co = MCO[m]; const ep = MEP[m]; const eo = MEO[m];
  for (let i = 0; i < 8; i++) { tmp.cp[i] = st.cp[cp[i]]; tmp.co[i] = (st.co[cp[i]] + co[i]) % 3; }
  for (let i = 0; i < 12; i++) { tmp.ep[i] = st.ep[ep[i]]; tmp.eo[i] = (st.eo[ep[i]] + eo[i]) % 2; }
  st.cp.set(tmp.cp); st.co.set(tmp.co); st.ep.set(tmp.ep); st.eo.set(tmp.eo);
}

// Phase-2 IDA* over G1 moves. Returns the move list (array of move numbers)
// or null. ctx.nodes is shared (deterministic node budget).
function dfs2(cp, ep, sp, depth, limit, prevFace, path, ctx, nodeDeadline) {
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === limit) return false;
  const t = tables();
  const h = h2Of(cp, ep, sp);
  if (depth + h > limit) return false;
  // Try the most promising G1 moves first (lowest successor heuristic).
  const ord = ctx.ord2[depth]; const oh = ctx.oh2[depth];
  let n = 0;
  for (let g = 0; g < 10; g++) {
    const m = G1[g]; const f = FACE_OF[m];
    if (!oppOrderedOk(f, prevFace)) continue;
    const ncp = t.cpMove10[cp * 10 + g];
    const nep = t.epMove10[ep * 10 + g];
    const nsp = t.spMove10[sp * 10 + g];
    const hh = h2Of(ncp, nep, nsp);
    if (depth + 1 + hh > limit) continue;
    let j = n;
    while (j > 0 && (oh[j - 1] > hh || (oh[j - 1] === hh && ord[j - 1] > g))) { ord[j] = ord[j - 1]; oh[j] = oh[j - 1]; j--; }
    ord[j] = g; oh[j] = hh; n++;
  }
  for (let oi = 0; oi < n; oi++) {
    const g = ord[oi];
    ctx.nodes++;
    if (ctx.nodes > nodeDeadline) return false;
    path.push(G1[g]);
    if (dfs2(t.cpMove10[cp * 10 + g], t.epMove10[ep * 10 + g], t.spMove10[sp * 10 + g],
        depth + 1, limit, FACE_OF[G1[g]], path, ctx, nodeDeadline)) return true;
    path.pop();
  }
  return false;
}
function phase2Search(st, maxD2, ctx, nodeDeadline) {
  const cp0 = cpOf(st); const ep0 = epUDOf(st); const sp0 = slicePermOf(st);
  const h0 = h2Of(cp0, ep0, sp0);
  if (h0 > maxD2) return null;
  const path = [];
  for (let limit = h0; limit <= maxD2; limit++) {
    if (dfs2(cp0, ep0, sp0, 0, limit, -1, path, ctx, nodeDeadline)) return path.slice();
    if (ctx.nodes > nodeDeadline) return null;
  }
  return null;
}

// Phase-1 DFS over all 18 moves. Coordinates are tracked incrementally; the
// full cubie state is rebuilt from the path only at an endpoint (cheap: the
// path is at most maxD1 moves), so the hot loop does no cubie work at all.
// At every G1 node at exactly the level's depth it tries phase 2.
// ctx: { nodes, nodeCap, bestTotal, bestMoves, p2Cap, tmp, root, epLeft, abort,
//        ord, oh } — bestTotal/bestMoves are updated in place; the search only
// looks for totals strictly below bestTotal.
function dfs1(tw, fl, sl, depth, limit, prevFace, path, ctx) {
  ctx.nodes++;
  if (ctx.nodes > ctx.nodeCap) return;
  const t = tables();
  if (tw === 0 && fl === 0 && sl === 0 && depth === limit) {
    if (ctx.epLeft <= 0) { ctx.abort = true; return; }
    ctx.epLeft--;
    // Rebuild the cubie state at this endpoint from the root + path.
    const st = cloneState(ctx.root);
    for (const m of path) applyInPlace(st, m, ctx.tmp);
    const maxD2 = Math.min(ctx.bestTotal - 1 - depth, ctx.maxD2First);
    if (maxD2 >= 0) {
      const h2 = h2Of(cpOf(st), epUDOf(st), slicePermOf(st));
      if (h2 <= maxD2) {
        const deadline = Math.min(ctx.nodeCap, ctx.nodes + ctx.p2Cap);
        const sol2 = phase2Search(st, maxD2, ctx, deadline);
        if (sol2 !== null) {
          ctx.bestTotal = depth + sol2.length;
          ctx.bestMoves = path.concat(sol2);
        }
      }
    }
    if (ctx.nodes > ctx.nodeCap || ctx.abort) return;
  }
  if (depth === limit) return;
  const h = h1Of(tw, fl, sl);
  if (depth + h > limit) return;
  if (depth + h >= ctx.bestTotal) return;
  // Try the moves that look most promising first (lowest successor heuristic),
  // so G1 endpoints are reached early and the best-total prune bites sooner.
  // Order is deterministic: ties break by move number. Scratch is per depth
  // because the search recurses.
  const ord = ctx.ord[depth]; const oh = ctx.oh[depth];
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const f = FACE_OF[m];
    if (!oppOrderedOk(f, prevFace)) continue;
    const ntw = t.twistMove[tw * 18 + m];
    const nfl = t.flipMove[fl * 18 + m];
    const nsl = t.sliceMove[sl * 18 + m];
    const hh = h1Of(ntw, nfl, nsl);
    if (depth + 1 + hh > limit) continue;
    // insertion sort by hh, then by m
    let j = n;
    while (j > 0 && (oh[j - 1] > hh || (oh[j - 1] === hh && ord[j - 1] > m))) { ord[j] = ord[j - 1]; oh[j] = oh[j - 1]; j--; }
    ord[j] = m; oh[j] = hh; n++;
  }
  for (let oi = 0; oi < n; oi++) {
    const m = ord[oi];
    path.push(m);
    dfs1(t.twistMove[tw * 18 + m], t.flipMove[fl * 18 + m], t.sliceMove[sl * 18 + m],
      depth + 1, limit, FACE_OF[m], path, ctx);
    path.pop();
    if (ctx.nodes > ctx.nodeCap || ctx.abort) return;
  }
}
export function twoPhase(st, maxD1, ctx) {
  ctx.root = st;
  if (ctx.strategy === 'beam') { beamPhase1(st, maxD1, ctx); return; }
  const t = tables();
  const tw0 = twistOf(st); const fl0 = flipOf(st); const sl0 = sliceOf(st);
  const h0 = h1Of(tw0, fl0, sl0);
  if (h0 > maxD1) return;
  // Iterative deepening on the phase-1 depth: short phase-1 paths are tried
  // first, so a good total is found early and prunes the deeper levels hard.
  // Endpoints are only tried at exactly the current level's depth; shallower
  // ones were already tried at their own level. Each level tries at most
  // epCap endpoints, then moves on (breadth across levels/views beats
  // exhausting one level).
  for (let d1 = h0; d1 <= maxD1; d1++) {
    ctx.epLeft = ctx.epCap;
    ctx.abort = false;
    dfs1(tw0, fl0, sl0, 0, d1, -1, [], ctx);
    if (ctx.nodes > ctx.nodeCap) return;
    if (ctx.bestTotal <= d1 + 1) return; // deeper levels cannot beat it
  }
}

// Bounded full-cube IDA* (optimal polish): tries to find a solution of length
// at most maxDepth. Heuristic: max of twist/flip/slice/corner-perm distances.
function dfsOpt(st, tw, fl, sl, cp, depth, limit, prevFace, path, ctx, nodeDeadline) {
  if (isSolved(st)) return true;
  if (depth === limit) return false;
  const t = tables();
  const h = Math.max(h1Of(tw, fl, sl), t.cpD18[cp]);
  if (depth + h > limit) return false;
  for (let m = 0; m < 18; m++) {
    const f = FACE_OF[m];
    if (!oppOrderedOk(f, prevFace)) continue;
    ctx.nodes++;
    if (ctx.nodes > nodeDeadline) return false;
    applyInPlace(st, m, ctx.tmp);
    path.push(m);
    if (dfsOpt(st, t.twistMove[tw * 18 + m], t.flipMove[fl * 18 + m],
        t.sliceMove[sl * 18 + m], t.cpMove18[cp * 18 + m],
        depth + 1, limit, f, path, ctx, nodeDeadline)) return true;
    path.pop();
    applyInPlace(st, moveInv(m), ctx.tmp);
  }
  return false;
}
export function optimalSearch(st, maxDepth, ctx, nodeDeadline) {
  const t = tables();
  const h0 = Math.max(h1Of(twistOf(st), flipOf(st), sliceOf(st)), t.cpD18[cpOf(st)]);
  if (h0 > maxDepth) return null;
  const path = [];
  for (let limit = h0; limit <= maxDepth; limit++) {
    const stCopy = cloneState(st);
    if (dfsOpt(stCopy, twistOf(st), flipOf(st), sliceOf(st), cpOf(st), 0, limit, -1, path, ctx, nodeDeadline)) return path.slice();
    if (ctx.nodes > nodeDeadline) return null;
  }
  return null;
}

// ---------- views: whole-cube rotations (conjugation) + inverse ----------
// A rotation is a 3x3 signed permutation matrix on (x=R, y=U, z=F). The state
// C is conjugated by R: the cubie at slot i moves to the slot with coords
// M.coords(i), its primary sticker direction rotating with it. Solving the
// rotated state with the U/D-axis search is solving the original with the
// rotated axis; moves map back by conjugating with R^-1 (face f -> the face
// whose normal is M^T.n_f), powers unchanged.
const C_COORDS = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
const E_COORDS = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1],
  [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1],
  [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];
// Facelet directions per slot, in C_FACELET / E_FACELET order.
const C_DIRS = [
  [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, 1, 0], [0, 0, 1], [-1, 0, 0]],
  [[0, 1, 0], [-1, 0, 0], [0, 0, -1]], [[0, 1, 0], [0, 0, -1], [1, 0, 0]],
  [[0, -1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [-1, 0, 0], [0, 0, 1]],
  [[0, -1, 0], [0, 0, -1], [-1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]],
];
const E_DIRS = [
  [[0, 1, 0], [1, 0, 0]], [[0, 1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 0]],
  [[0, 1, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0]], [[0, -1, 0], [0, 0, 1]],
  [[0, -1, 0], [-1, 0, 0]], [[0, -1, 0], [0, 0, -1]], [[0, 0, 1], [1, 0, 0]],
  [[0, 0, 1], [-1, 0, 0]], [[0, 0, -1], [-1, 0, 0]], [[0, 0, -1], [1, 0, 0]],
];
const FACE_NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function matVec(M, v) {
  return [M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2],
          M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2],
          M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2]];
}
function matMul(A, B) { // apply B, then A
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    for (let k = 0; k < 3; k++) C[i][j] += A[i][k] * B[k][j];
  return C;
}
function matKey(M) { return M.flat().join(','); }
function dirIndex(dirs, d) {
  for (let i = 0; i < dirs.length; i++)
    if (dirs[i][0] === d[0] && dirs[i][1] === d[1] && dirs[i][2] === d[2]) return i;
  return -1;
}
let ROTATIONS = null;
export function rotations() {
  if (ROTATIONS) return ROTATIONS;
  const ident = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const rx90 = [[1, 0, 0], [0, 0, -1], [0, 1, 0]]; // about R axis: U->F, F->D
  const rzM90 = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]]; // about F axis: U->R, R->D
  const seen = new Map();
  const q = [ident];
  seen.set(matKey(ident), ident);
  while (q.length) {
    const M = q.shift();
    for (const G of [rx90, rzM90]) {
      const NM = matMul(G, M);
      const k = matKey(NM);
      if (!seen.has(k)) { seen.set(k, NM); q.push(NM); }
    }
  }
  const mats = [...seen.values()];
  const slotByCoords = (coords, n) => {
    const map = new Map();
    for (let i = 0; i < n; i++) map.set(coords[i].join(','), i);
    return map;
  };
  const cMap = slotByCoords(C_COORDS, 8);
  const eMap = slotByCoords(E_COORDS, 12);
  const fMap = new Map();
  for (let f = 0; f < 6; f++) fMap.set(FACE_NORMALS[f].join(','), f);
  ROTATIONS = mats.map((M) => {
    const MT = [[M[0][0], M[1][0], M[2][0]], [M[0][1], M[1][1], M[2][1]], [M[0][2], M[1][2], M[2][2]]];
    const sigmaC = new Array(8); const sigmaE = new Array(12);
    for (let i = 0; i < 8; i++) sigmaC[i] = cMap.get(matVec(M, C_COORDS[i]).join(','));
    for (let i = 0; i < 12; i++) sigmaE[i] = eMap.get(matVec(M, E_COORDS[i]).join(','));
    // Conjugation C' = R C R^-1 as a cubie map: cp'[sigma(i)] = sigma(cp[i]).
    // Orientation: for the cubie c = cp[i] at slot i, let a = the index of the
    // facelet that rho^-1 sends the primary facelet of slot sigma(c) to, in
    // slot c's list; the cubie's primary sticker then sits at index
    // (a + co[i]) of slot i, and rho rotates that direction by M.
    const aC = new Array(8); const aE = new Array(12);
    for (let c = 0; c < 8; c++)
      aC[c] = dirIndex(C_DIRS[c], matVec(MT, C_DIRS[sigmaC[c]][0]));
    for (let c = 0; c < 12; c++)
      aE[c] = dirIndex(E_DIRS[c], matVec(MT, E_DIRS[sigmaE[c]][0]));
    const rotDirC = [];
    for (let i = 0; i < 8; i++)
      rotDirC.push([0, 1, 2].map((k) => dirIndex(C_DIRS[sigmaC[i]], matVec(M, C_DIRS[i][k]))));
    const rotDirE = [];
    for (let i = 0; i < 12; i++)
      rotDirE.push([0, 1].map((k) => dirIndex(E_DIRS[sigmaE[i]], matVec(M, E_DIRS[i][k]))));
    const faceMap = new Array(6); // move face f -> face with normal M^T.n_f
    for (let f = 0; f < 6; f++) faceMap[f] = fMap.get(matVec(MT, FACE_NORMALS[f]).join(','));
    return { sigmaC, sigmaE, aC, aE, rotDirC, rotDirE, faceMap, matrix: M };
  });
  return ROTATIONS;
}
export function rotateState(s, rot) {
  const o = solvedState();
  for (let i = 0; i < 8; i++) {
    const j = rot.sigmaC[i];
    o.cp[j] = rot.sigmaC[s.cp[i]];
    o.co[j] = rot.rotDirC[i][(rot.aC[s.cp[i]] + s.co[i]) % 3];
  }
  for (let i = 0; i < 12; i++) {
    const j = rot.sigmaE[i];
    o.ep[j] = rot.sigmaE[s.ep[i]];
    o.eo[j] = rot.rotDirE[i][(rot.aE[s.ep[i]] + s.eo[i]) % 2];
  }
  return o;
}
export function buildViews(mode) {
  const rots = rotations();
  const identIdx = rots.findIndex((r) => r.sigmaC.every((v, i) => v === i) &&
    r.faceMap.every((v, i) => v === i));
  const views = [];
  const add = (rot) => {
    views.push({ rot, inv: false });
    views.push({ rot, inv: true });
  };
  if (mode === 'id') { add(rots[identIdx]); return views; }
  if (mode === 'axes') {
    // identity (U/D axis) + the two rotations taking U/D to F/B and R/L.
    add(rots[identIdx]);
    const rx = rots.find((r) => r.faceMap[0] === 2); // U -> F
    const rz = rots.find((r) => r.faceMap[0] === 1); // U -> R
    add(rx); add(rz);
    return views;
  }
  // 'all': every rotation, direct then inverse
  for (const r of rots) add(r);
  return views;
}

function freshCtx(opts) {
  const ord = []; const oh = []; const ord2 = []; const oh2 = [];
  for (let d = 0; d < 24; d++) { ord.push(new Int8Array(18)); oh.push(new Int8Array(18)); ord2.push(new Int8Array(10)); oh2.push(new Int8Array(10)); }
  return {
    nodes: 0, nodeCap: opts.viewCap, bestTotal: Infinity, bestMoves: null,
    p2Cap: opts.p2Cap, maxD2First: opts.maxD2First, ord, oh,
    epCap: opts.epCap, epLeft: 0, abort: false, root: null,
    strategy: opts.strategy, beamWidth: opts.beamWidth, ord2, oh2,
    tmp: { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) },
  };
}
export const DEFAULT_OPTS = {
  maxD1: 12, viewCap: 2000000, cubeCap: 10000000, p2Cap: 20000, epCap: 500,
  viewMode: 'axes', polishCap: 0, maxD2First: 14, strategy: 'dfs', beamWidth: 2000,
};
export function solveOne(facelets, par, opts) {
  const o = { ...DEFAULT_OPTS, ...opts };
  const base = faceletsToState(facelets);
  if (!base) throw new Error('bad cube');
  let best = null; let bestLen = Infinity;
  let nodesTotal = 0;
  const views = buildViews(o.viewMode);
  for (const v of views) {
    if (bestLen <= par) break;
    if (nodesTotal >= o.cubeCap) break;
    let st = rotateState(base, v.rot);
    if (v.inv) st = invertState(st);
    const ctx = freshCtx(o);
    ctx.bestTotal = bestLen;
    twoPhase(st, o.maxD1, ctx);
    nodesTotal += ctx.nodes;
    if (ctx.bestMoves) {
      let mv = ctx.bestMoves;
      if (v.inv) mv = invertMoves(mv);
      mv = mv.map((m) => v.rot.faceMap[FACE_OF[m]] * 3 + (m % 3));
      if (mv.length < bestLen) { bestLen = mv.length; best = mv; }
    }
  }
  if (o.polishCap > 0 && best && bestLen > par && nodesTotal < o.cubeCap) {
    const ctx = freshCtx(o);
    ctx.nodes = 0;
    const budget = Math.min(o.cubeCap - nodesTotal, o.polishCap);
    const sol = optimalSearch(base, bestLen - 1, ctx, budget);
    nodesTotal += ctx.nodes;
    if (sol && sol.length < bestLen) { bestLen = sol.length; best = sol; }
  }
  return { moves: best, length: bestLen, nodes: nodesTotal };
}

// ---------- CLI ----------
function envInt(name, def) {
  const v = process.env[name];
  if (v === undefined) return def;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}
export function cliOpts() {
  return {
    maxD1: envInt('RUBIKS_MAXD1', DEFAULT_OPTS.maxD1),
    viewCap: envInt('RUBIKS_VIEWCAP', DEFAULT_OPTS.viewCap),
    cubeCap: envInt('RUBIKS_CUBECAP', DEFAULT_OPTS.cubeCap),
    p2Cap: envInt('RUBIKS_P2CAP', DEFAULT_OPTS.p2Cap),
    epCap: envInt('RUBIKS_EPCAP', DEFAULT_OPTS.epCap),
    viewMode: process.env.RUBIKS_VIEWS ?? DEFAULT_OPTS.viewMode,
    polishCap: envInt('RUBIKS_POLISH', DEFAULT_OPTS.polishCap),
    strategy: process.env.RUBIKS_STRATEGY ?? DEFAULT_OPTS.strategy,
    beamWidth: envInt('RUBIKS_BEAM', DEFAULT_OPTS.beamWidth),
    maxD2First: DEFAULT_OPTS.maxD2First,
  };
}
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const opts = cliOpts();
  tables();
  // Global deterministic node budget across the whole set; the per-cube cap
  // is the smaller of the configured cap and what is left. Stop improving a
  // cube at 14 moves: par is 14..16 and 14 always scores 1000.
  let left = envInt('RUBIKS_GLOBAL', 20000000);
  const ids = readdirSync(I).sort();
  for (const id of ids) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const o = { ...opts, cubeCap: Math.min(opts.cubeCap, Math.max(0, left)) };
    const r = solveOne(facelets, 14, o);
    left -= r.nodes;
    if (!r.moves) throw new Error(`${id}: no solution found`);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), movesToString(r.moves) + '\n');
    process.stderr.write(`${id}: ${r.length} moves, ${r.nodes} nodes, ${left} global left\n`);
  }
}
const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();

// ---------- beam phase-1 ----------
// Beam search over phase-1 coordinates (twist, flip, slice): at each depth
// keep the best `beamWidth` distinct coordinate triples by heuristic, and run
// phase 2 on every G1 state the beam reaches. Far cheaper than an exhaustive
// DFS level (the level-10 DFS tree is tens of millions of nodes) and it
// reaches G1 endpoints in depth order. Deterministic: fixed expansion order,
// dedupe keeps the first path, sort is by (h, coordinate key).
function beamPhase1(st, maxD1, ctx) {
  const t = tables();
  const tw0 = twistOf(st); const fl0 = flipOf(st); const sl0 = sliceOf(st);
  const h0 = h1Of(tw0, fl0, sl0);
  if (h0 > maxD1) return;
  const W = ctx.beamWidth;
  // Ranking by the combined phase-1 heuristic h1Of (lower is better); ties
  // break by the sum of the single-coordinate distances. The ranking is only
  // a guide, so it need not be admissible. Paths are parent pointers
  // (cheap); only endpoints rebuild the move list.
  const sumOf = (s) => h1Of(s.tw, s.fl, s.sl);
  const maxOf = (s) => t.twistD[s.tw] + t.flipD[s.fl] + t.sliceD[s.sl];
  const keyOf = (s) => (s.tw * 2048 + s.fl) * 495 + s.sl;
  const pathOf = (s) => {
    const out = [];
    let n = s;
    while (n.parent) { out.push(n.move); n = n.parent; }
    out.reverse();
    return out;
  };
  let frontier = [{ tw: tw0, fl: fl0, sl: sl0, parent: null, move: -1 }];
  const tryEndpoint = (node) => {
    const path = pathOf(node);
    const st2 = cloneState(ctx.root);
    for (const m of path) applyInPlace(st2, m, ctx.tmp);
    const d = path.length;
    const maxD2 = Math.min(ctx.bestTotal - 1 - d, ctx.maxD2First);
    if (maxD2 < 0) return;
    const h2 = h2Of(cpOf(st2), epUDOf(st2), slicePermOf(st2));
    if (h2 > maxD2) return;
    const deadline = Math.min(ctx.nodeCap, ctx.nodes + ctx.p2Cap);
    const sol2 = phase2Search(st2, maxD2, ctx, deadline);
    if (sol2 !== null) {
      ctx.bestTotal = d + sol2.length;
      ctx.bestMoves = path.concat(sol2);
    }
  };
  for (let d = 0; d <= maxD1; d++) {
    let tried = 0;
    for (const s of frontier) {
      if (s.tw === 0 && s.fl === 0 && s.sl === 0) {
        if (tried >= ctx.epCap) break;
        tried++;
        tryEndpoint(s);
        if (ctx.nodes > ctx.nodeCap) return;
      }
    }
    if (d === maxD1) break;
    if (ctx.bestTotal <= d + 1) return; // deeper levels cannot beat it
    const next = new Map();
    for (const s of frontier) {
      const prevFace = s.move >= 0 ? FACE_OF[s.move] : -1;
      for (let m = 0; m < 18; m++) {
        const f = FACE_OF[m];
        if (!oppOrderedOk(f, prevFace)) continue;
        ctx.nodes++;
        if (ctx.nodes > ctx.nodeCap) return;
        const ns = {
          tw: t.twistMove[s.tw * 18 + m],
          fl: t.flipMove[s.fl * 18 + m],
          sl: t.sliceMove[s.sl * 18 + m],
          parent: s, move: m,
        };
        const k = keyOf(ns);
        if (!next.has(k)) next.set(k, ns);
      }
    }
    const arr = [...next.values()];
    arr.sort((a, b) => (sumOf(a) - sumOf(b)) || (maxOf(a) - maxOf(b)) || (keyOf(a) - keyOf(b)));
    frontier = arr.slice(0, W);
    if (frontier.length === 0) return;
  }
}
