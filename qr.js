/* ============================================================
 * Congkak QR pairing — minimal vanilla QR encoder.
 *
 * Byte mode, EC level L, versions 1–40, all 8 masks with the
 * standard penalty scoring. Enough to turn a ~1 KB WebRTC blob
 * into a scannable code with zero dependencies. Decoding on the
 * other end uses the native BarcodeDetector API (with the
 * existing copy/paste flow as fallback).
 *
 * Spec tables (RS block layout, alignment positions) extracted
 * from the ISO/IEC 18004 tables used by python-qrcode and
 * cross-checked against its output.
 * ============================================================ */
const CGQR = (() => {
  'use strict';

  /* ---------- GF(256) arithmetic, primitive polynomial 0x11D ---------- */
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  const gfMul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;

  /* ---------- Reed–Solomon block layout, EC level L ----------
   * RS_L[v-1] = list of [ecCodewordsPerBlock, blockCount, dataCodewordsPerBlock]
   */
  const RS_L = [
    [[7, 1, 19]],
    [[10, 1, 34]],
    [[15, 1, 55]],
    [[20, 1, 80]],
    [[26, 1, 108]],
    [[18, 2, 68]],
    [[20, 2, 78]],
    [[24, 2, 97]],
    [[30, 2, 116]],
    [[18, 2, 68], [18, 2, 69]],
    [[20, 4, 81]],
    [[24, 2, 92], [24, 2, 93]],
    [[26, 4, 107]],
    [[30, 3, 115], [30, 1, 116]],
    [[22, 5, 87], [22, 1, 88]],
    [[24, 5, 98], [24, 1, 99]],
    [[28, 1, 107], [28, 5, 108]],
    [[30, 5, 120], [30, 1, 121]],
    [[28, 3, 113], [28, 4, 114]],
    [[28, 3, 107], [28, 5, 108]],
    [[28, 4, 116], [28, 4, 117]],
    [[28, 2, 111], [28, 7, 112]],
    [[30, 4, 121], [30, 5, 122]],
    [[30, 6, 117], [30, 4, 118]],
    [[26, 8, 106], [26, 4, 107]],
    [[28, 10, 114], [28, 2, 115]],
    [[30, 8, 122], [30, 4, 123]],
    [[30, 3, 117], [30, 10, 118]],
    [[30, 7, 116], [30, 7, 117]],
    [[30, 5, 115], [30, 10, 116]],
    [[30, 13, 115], [30, 3, 116]],
    [[30, 17, 115]],
    [[30, 17, 115], [30, 1, 116]],
    [[30, 13, 115], [30, 6, 116]],
    [[30, 12, 121], [30, 7, 122]],
    [[30, 6, 121], [30, 14, 122]],
    [[30, 17, 122], [30, 4, 123]],
    [[30, 4, 122], [30, 18, 123]],
    [[30, 20, 117], [30, 4, 118]],
    [[30, 19, 118], [30, 6, 119]],
  ];

  /* Alignment-pattern centre coordinates, index = version − 2. */
  const ALIGN = [
    [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54],
    [6, 32, 58], [6, 34, 62],
    [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74], [6, 30, 54, 78],
    [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
    [6, 28, 50, 72, 94], [6, 26, 50, 74, 98], [6, 30, 54, 78, 102],
    [6, 28, 54, 80, 106], [6, 32, 58, 84, 110], [6, 30, 58, 86, 114],
    [6, 34, 62, 90, 118],
    [6, 26, 50, 74, 98, 122], [6, 30, 54, 78, 102, 126], [6, 26, 52, 78, 104, 130],
    [6, 30, 56, 82, 108, 134], [6, 34, 60, 86, 112, 138], [6, 30, 58, 86, 114, 142],
    [6, 34, 62, 90, 118, 146],
    [6, 30, 54, 78, 102, 126, 150], [6, 24, 50, 76, 102, 128, 154],
    [6, 28, 54, 80, 106, 132, 158], [6, 32, 58, 84, 110, 136, 162],
    [6, 26, 54, 82, 110, 138, 166], [6, 30, 58, 86, 114, 142, 170],
  ];

  function dataCodewords(v) {
    let n = 0;
    for (const [, count, per] of RS_L[v - 1]) n += count * per;
    return n;
  }

  /* Max bytes encodable in byte mode at level L for version v. */
  function byteCapacity(v) {
    const countBits = v < 10 ? 8 : 16;
    return Math.floor((dataCodewords(v) * 8 - 4 - countBits) / 8);
  }

  /* ---------- Reed–Solomon ---------- */
  function rsGenPoly(n) {
    let poly = [1];
    for (let i = 0; i < n; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  const genCache = {};
  function rsEncode(data, ecLen) {
    if (!genCache[ecLen]) genCache[ecLen] = rsGenPoly(ecLen);
    const gen = genCache[ecLen];
    const res = data.concat(new Array(ecLen).fill(0));
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], coef);
      }
    }
    return res.slice(data.length);
  }

  /* ---------- bit buffer ---------- */
  function BitBuf() { this.bits = []; }
  BitBuf.prototype.put = function (val, len) {
    for (let i = len - 1; i >= 0; i--) this.bits.push((val >>> i) & 1);
  };
  BitBuf.prototype.len = function () { return this.bits.length; };

  /* ---------- matrix construction ---------- */
  function buildMatrix(version, codewords) {
    const size = version * 4 + 17;
    const m = Array.from({ length: size }, () => new Uint8Array(size));
    const fn = Array.from({ length: size }, () => new Uint8Array(size)); // function/reserved

    const setFn = (r, c, v) => {
      if (r >= 0 && r < size && c >= 0 && c < size) { m[r][c] = v; fn[r][c] = 1; }
    };

    // Finder patterns + separators (three corners)
    const finder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const d = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          setFn(r, c, d !== 2 && d <= 3 ? 1 : 0);
        }
      }
    };
    finder(0, 0);
    finder(0, size - 7);
    finder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const v = i % 2 === 0 ? 1 : 0;
      setFn(6, i, v);
      setFn(i, 6, v);
    }

    // Alignment patterns (skip the ones overlapping finders)
    if (version >= 2) {
      const pos = ALIGN[version - 2];
      for (const r of pos) {
        for (const c of pos) {
          const nearFinder =
            (r <= 8 && c <= 8) ||
            (r <= 8 && c >= size - 9) ||
            (r >= size - 9 && c <= 8);
          if (nearFinder) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const d = Math.max(Math.abs(dr), Math.abs(dc));
              setFn(r + dr, c + dc, d !== 1 ? 1 : 0);
            }
          }
        }
      }
    }

    // Reserve format-info areas + dark module (values filled in later)
    for (let i = 0; i < 9; i++) {
      if (i !== 6) { setFn(8, i, 0); setFn(i, 8, 0); }
    }
    for (let i = 0; i < 8; i++) {
      setFn(8, size - 1 - i, 0);
      setFn(size - 1 - i, 8, 0);
    }
    setFn(size - 8, 8, 1); // dark module

    // Version info areas (v ≥ 7)
    if (version >= 7) {
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 3; j++) {
          setFn(size - 11 + j, i, 0); // bottom-left block
          setFn(i, size - 11 + j, 0); // top-right block
        }
      }
    }

    // Data placement: two-column zigzag, right→left, skipping column 6
    let bi = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const upward = ((right + 1) & 2) === 0;
          const r = upward ? size - 1 - vert : vert;
          if (fn[r][c]) continue;
          let bit = 0;
          if (bi < totalBits) {
            bit = (codewords[bi >>> 3] >>> (7 - (bi & 7))) & 1;
            bi++;
          }
          m[r][c] = bit;
        }
      }
    }
    return { m, fn, size };
  }

  /* ---------- masks ---------- */
  const MASKS = [
    (r, c) => (r + c) % 2 === 0,
    (r, c) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (((r / 2) | 0) + ((c / 3) | 0)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  function applyMask(m, fn, size, maskIdx) {
    const f = MASKS[maskIdx];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!fn[r][c] && f(r, c)) m[r][c] ^= 1;
      }
    }
  }

  function formatBits(maskIdx) {
    const data = (0b01 << 3) | maskIdx; // EC level L = 01
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | (rem & 0x3FF)) ^ 0x5412;
  }

  function versionBits(version) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    return (version << 12) | (rem & 0xFFF);
  }

  const bit = (v, i) => (v >>> i) & 1;

  function drawFormat(m, size, maskIdx) {
    const bits = formatBits(maskIdx);
    for (let i = 0; i <= 5; i++) m[i][8] = bit(bits, i);
    m[7][8] = bit(bits, 6);
    m[8][8] = bit(bits, 7);
    m[8][7] = bit(bits, 8);
    for (let i = 9; i < 15; i++) m[8][14 - i] = bit(bits, i);
    for (let i = 0; i < 8; i++) m[8][size - 1 - i] = bit(bits, i);
    for (let i = 8; i < 15; i++) m[size - 15 + i][8] = bit(bits, i);
    m[size - 8][8] = 1; // dark module
  }

  function drawVersion(m, size, version) {
    if (version < 7) return;
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const b = bit(bits, i);
      const a = size - 11 + (i % 3);
      const row = (i / 3) | 0;
      m[row][a] = b;
      m[a][row] = b;
    }
  }

  /* ---------- penalty scoring (ISO 18004 §7.8.3) ---------- */
  function penalty(m, size) {
    let score = 0;
    // Rule 1: runs ≥ 5 in rows and columns
    const runScore = line => {
      let s = 0, run = 1;
      for (let i = 1; i < line.length; i++) {
        if (line[i] === line[i - 1]) run++;
        else { if (run >= 5) s += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) s += 3 + (run - 5);
      return s;
    };
    for (let r = 0; r < size; r++) score += runScore(Array.from(m[r]));
    for (let c = 0; c < size; c++) {
      const col = new Array(size);
      for (let r = 0; r < size; r++) col[r] = m[r][c];
      score += runScore(col);
    }
    // Rule 2: 2×2 same-colour blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = m[r][c];
        if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
      }
    }
    // Rule 3: finder-like patterns 1011101 0000 / 0000 1011101
    const P1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const P2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    const matchAt = (line, i, pat) => {
      for (let k = 0; k < pat.length; k++) if (line[i + k] !== pat[k]) return false;
      return true;
    };
    const scanLine = line => {
      let s = 0;
      for (let i = 0; i + 11 <= line.length; i++) {
        if (matchAt(line, i, P1) || matchAt(line, i, P2)) s += 40;
      }
      return s;
    };
    for (let r = 0; r < size; r++) score += scanLine(Array.from(m[r]));
    for (let c = 0; c < size; c++) {
      const col = new Array(size);
      for (let r = 0; r < size; r++) col[r] = m[r][c];
      score += scanLine(col);
    }
    // Rule 4: dark-module proportion
    let dark = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += m[r][c];
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  /* ---------- public: encode ---------- */
  function encode(text) {
    const bytes = new TextEncoder().encode(text);
    let version = 0;
    for (let v = 1; v <= 40; v++) {
      if (bytes.length <= byteCapacity(v)) { version = v; break; }
    }
    if (!version) throw new Error('Data too long for a QR code');

    const bb = new BitBuf();
    bb.put(0b0100, 4); // byte mode
    bb.put(bytes.length, version < 10 ? 8 : 16);
    for (const b of bytes) bb.put(b, 8);

    const capBits = dataCodewords(version) * 8;
    for (let i = 0; i < 4 && bb.len() < capBits; i++) bb.bits.push(0); // terminator
    while (bb.len() % 8 !== 0) bb.bits.push(0);

    const codewords = [];
    for (let i = 0; i < bb.bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bb.bits[i + j];
      codewords.push(byte);
    }
    const pad = [0xEC, 0x11];
    let pi = 0;
    while (codewords.length < dataCodewords(version)) codewords.push(pad[pi++ % 2]);

    // Split into RS blocks and encode
    const blocks = [];
    let off = 0;
    for (const [ecLen, count, dataLen] of RS_L[version - 1]) {
      for (let i = 0; i < count; i++) {
        const data = codewords.slice(off, off + dataLen);
        off += dataLen;
        blocks.push({ data, ec: rsEncode(data, ecLen) });
      }
    }
    // Interleave data codewords, then EC codewords
    const out = [];
    const maxData = Math.max.apply(null, blocks.map(b => b.data.length));
    for (let j = 0; j < maxData; j++) {
      for (const b of blocks) if (j < b.data.length) out.push(b.data[j]);
    }
    const ecLen = blocks[0].ec.length;
    for (let j = 0; j < ecLen; j++) {
      for (const b of blocks) out.push(b.ec[j]);
    }

    // Try all 8 masks, keep the lowest-penalty one
    let best = null;
    for (let mask = 0; mask < 8; mask++) {
      const { m, fn, size } = buildMatrix(version, out);
      applyMask(m, fn, size, mask);
      drawFormat(m, size, mask);
      drawVersion(m, size, version);
      const p = penalty(m, size);
      if (!best || p < best.p) best = { m, size, p, mask };
    }
    return { version, size: best.size, modules: best.m, mask: best.mask };
  }

  /* ---------- public: render to canvas ---------- */
  function render(canvas, text, opts) {
    opts = opts || {};
    const qr = encode(text);
    const quiet = opts.quiet != null ? opts.quiet : 4;
    const target = opts.maxPx || 440;
    const total = qr.size + quiet * 2;
    const scale = Math.max(2, Math.floor(target / total));
    canvas.width = canvas.height = total * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r][c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
        }
      }
    }
    return qr;
  }

  /* ---------- public: camera scanning ---------- */
  /* Uses the native BarcodeDetector API where available (Chromium);
     falls back to the bundled jsQR decoder elsewhere (e.g. iOS Safari,
     which ships neither). Scanning needs a camera, i.e. getUserMedia,
     which browsers only expose in secure contexts. */
  function canScan() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
           (typeof BarcodeDetector !== 'undefined' || typeof jsQR !== 'undefined');
  }

  async function openCamera(video) {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
    });
    video.srcObject = stream;
    await video.play();
    return stream;
  }

  function scanLoop(video, detector, onFound) {
    let raf = 0;
    let stopped = false;
    // jsQR fallback: draw each video frame to a canvas and decode it
    let canvas = null, ctx = null;
    if (!detector && typeof jsQR !== 'undefined') {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    const tick = async () => {
      if (stopped) return;
      try {
        if (detector) {
          const codes = await detector.detect(video);
          if (codes.length && codes[0].rawValue) { onFound(codes[0].rawValue); return; }
        } else if (ctx) {
          const w = video.videoWidth, h = video.videoHeight;
          if (w && h) {
            if (canvas.width !== w) canvas.width = w;
            if (canvas.height !== h) canvas.height = h;
            ctx.drawImage(video, 0, 0, w, h);
            const code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h);
            if (code && code.data) { onFound(code.data); return; }
          }
        }
      } catch (e) { /* transient decode errors — keep scanning */ }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { stopped = true; cancelAnimationFrame(raf); };
  }

  return { encode, render, canScan, openCamera, scanLoop, byteCapacity };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CGQR;