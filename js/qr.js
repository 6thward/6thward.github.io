// A small QR code maker (2026-12-26) for the "hymn words" code on the printed program. No library, no imports.
// Byte mode, versions 1–6 (up to 134 characters at level L), error-correction level M when it fits the
// smallest version, else L. qrSvg(text) returns an inline <svg>; qrMatrix(text) the squares (true = dark).
// Checked square-for-square against the Python "qrcode" package for every mask pattern.

const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsDivisor(n) { // generator polynomial, highest power first, leading 1 dropped
  let g = [1];
  for (let i = 0; i < n; i++) { const ng = new Array(g.length + 1).fill(0); g.forEach((c, j) => { ng[j] ^= c; ng[j + 1] ^= mul(c, EXP[i]); }); g = ng; }
  return g.slice(1);
}
function rsRemainder(data, div) {
  const res = new Array(div.length).fill(0);
  for (const b of data) { const f = b ^ res.shift(); res.push(0); div.forEach((c, j) => { res[j] ^= mul(c, f); }); }
  return res;
}
// version → [all codewords, { L: [error-correction codewords per block, blocks], M: [...] }]
const VERSIONS = [null,
  [26, { L: [7, 1], M: [10, 1] }], [44, { L: [10, 1], M: [16, 1] }], [70, { L: [15, 1], M: [26, 1] }],
  [100, { L: [20, 1], M: [18, 2] }], [134, { L: [26, 1], M: [24, 2] }], [172, { L: [18, 2], M: [16, 4] }]];
const dataCodewords = (v, ec) => VERSIONS[v][0] - VERSIONS[v][1][ec][0] * VERSIONS[v][1][ec][1];
const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];

function penalty(m) {
  const n = m.length; let p = 0, dark = 0;
  const line = (get) => { // one row or column: runs of five or more, and the finder look-alikes
    let run = 1; for (let i = 1; i <= n; i++) { if (i < n && get(i) === get(i - 1)) run++; else { if (run >= 5) p += 3 + (run - 5); run = 1; } }
    for (let i = 0; i + 10 < n; i++) { let a = true, b = true;
      for (let k = 0; k < 11; k++) { const v = get(i + k) ? 1 : 0; if (v !== "10111010000".charCodeAt(k) - 48) a = false; if (v !== "00001011101".charCodeAt(k) - 48) b = false; }
      if (a) p += 40; if (b) p += 40; }
  };
  for (let y = 0; y < n; y++) { line((i) => m[y][i]); line((i) => m[i][y]); }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { if (m[y][x]) dark++;
    if (y + 1 < n && x + 1 < n && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3; }
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

// The squares for a text. opts.mask (0–7) forces a mask pattern (for testing); opts.ec forces "L" or "M".
export function qrMatrix(text, opts = {}) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let v = 0, ec = "L";
  for (let k = 1; k <= 6 && !v; k++) if (bytes.length + 2 <= dataCodewords(k, "L")) v = k;      // mode + count = 12 bits; the rest of that byte and one more are spare
  if (!v) throw new Error("Too long for a QR code here");
  if (opts.ec) ec = opts.ec; else if (bytes.length + 2 <= dataCodewords(v, "M")) ec = "M";
  if (bytes.length + 2 > dataCodewords(v, ec)) throw new Error("Too long for that error-correction level");
  // the data bits: mode 0100, the count, the bytes, a terminator, then padding
  const cap = dataCodewords(v, ec), bits = [];
  const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, 8); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, cap * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; data.length < cap; pad ^= 0xec ^ 0x11) data.push(pad);
  // blocks and their error-correction codewords, interleaved
  const [ecLen, nBlocks] = VERSIONS[v][1][ec], per = cap / nBlocks, div = rsDivisor(ecLen), blocks = [];
  for (let b = 0; b < nBlocks; b++) { const d = data.slice(b * per, (b + 1) * per); blocks.push([d, rsRemainder(d, div)]); }
  const stream = [];
  for (let i = 0; i < per; i++) blocks.forEach(([d]) => stream.push(d[i]));
  for (let i = 0; i < ecLen; i++) blocks.forEach(([, e]) => stream.push(e[i]));
  // the fixed patterns
  const n = 17 + 4 * v, m = Array.from({ length: n }, () => new Array(n).fill(false)), fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (x, y, on) => { if (x >= 0 && x < n && y >= 0 && y < n) { m[y][x] = !!on; fixed[y][x] = true; } };
  const finder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); } };
  for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  finder(3, 3); finder(n - 4, 3); finder(3, n - 4);
  if (v >= 2) { const c = n - 7; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }
  const format = (mask) => { const d = ((ec === "L" ? 1 : 0) << 3) | mask; let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((d << 10) | rem) ^ 0x5412, bit = (i) => ((f >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(i));
    set(8, n - 8, true); };
  format(0); // reserves the format squares before the data goes in
  // the data, zig-zagging up and down in two-square columns from the right
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) { if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) for (let j = 0; j < 2; j++) { const x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
      if (!fixed[y][x] && i < stream.length * 8) { m[y][x] = ((stream[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0; i++; } } }
  const apply = (mask) => { for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[mask](y, x)) m[y][x] = !m[y][x]; };
  let best = opts.mask;
  if (!(best >= 0 && best <= 7)) { let low = Infinity;
    for (let k = 0; k < 8; k++) { apply(k); format(k); const p = penalty(m); if (p < low) { low = p; best = k; } apply(k); } }
  apply(best); format(best);
  return m;
}

// An inline SVG of the code. size like "0.5in"; border = clear squares around it (2 is enough on white paper).
export function qrSvg(text, { size = "0.5in", border = 2, cls = "" } = {}) {
  const m = qrMatrix(text), n = m.length + border * 2; let d = "";
  m.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x + border},${y + border}h1v1h-1z`; }));
  return `<svg class="${cls}" viewBox="0 0 ${n} ${n}" style="width:${size};height:${size}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
