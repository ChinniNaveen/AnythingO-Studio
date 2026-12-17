// Clean-room Apache-2.0 port adapted from alexturkey/voxcpm2-turkce-ses-tasarimi.
// Zero external dependencies (pure ESM, safe in both Node and browser environments).
// Probes VoxCPM2 BaseLM layer-21 attention over text tokens + 100 Hz highpass + 10 ms 9-cue spectral/energy refinement.

export const VOXCPM2_PROBE_LAYER = 21;
export const VOXCPM2_PATCH_SIZE = 4;
export const VOXCPM2_STEP_HZ = 6.25;
export const VOXCPM2_FRAME_HOP_SEC = 0.01;
export const VOXCPM2_ENERGY_WIN_SEC = 0.02;

const DEFAULT_SAMPLE_RATE = 48000;
const DEFAULT_CHUNK_SAMPLES = 1920;
const DEFAULT_HIGHPASS_HZ = 100;
const DEFAULT_TRIM_MARGIN_DB = -15;
const CJK_KANA_RUN_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const clampUnitSample = (v) => (Number.isFinite(v) ? clamp(v, -1, 1) : 0);

/** Create a DataView over any ArrayBuffer, TypedArray, Buffer, or DataView without Node-only imports. */
function toDataView(bytes) {
  if (!bytes) return null;
  if (bytes instanceof DataView) return bytes;
  if (bytes instanceof ArrayBuffer) return new DataView(bytes);
  if (ArrayBuffer.isView(bytes)) return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return null;
}

function readAscii(view, offset, length) {
  if (offset + length > view.byteLength) return '';
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

/**
 * Pure-JS WAV PCM decoder supporting PCM (16/24/32-bit) and IEEE float (32/64-bit),
 * multi-channel mono downmix, and finite sample clamping.
 */
export function decodeWavPcm(wavBuffer) {
  const empty = { samples: new Float32Array(0), sampleRate: 0, channels: 0, durationSec: 0 };
  const view = toDataView(wavBuffer);
  if (!view || view.byteLength < 44) return empty;
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') return empty;

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataBytes = 0;

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    const avail = Math.min(chunkSize, Math.max(0, view.byteLength - payload));

    if (chunkId === 'fmt ' && avail >= 16) {
      audioFormat = view.getUint16(payload, true);
      channels = view.getUint16(payload + 2, true);
      sampleRate = view.getUint32(payload + 4, true);
      bitsPerSample = view.getUint16(payload + 14, true);
      if (audioFormat === 0xfffe && avail >= 40) {
        audioFormat = view.getUint16(payload + 24, true);
      }
    } else if (chunkId === 'data') {
      dataOffset = payload;
      dataBytes = avail;
      break;
    }

    const padded = chunkSize + (chunkSize & 1);
    const next = payload + padded;
    if (next <= offset) break;
    offset = next;
  }

  if (dataOffset < 0 || dataBytes <= 0 || channels <= 0 || sampleRate <= 0) return empty;
  const bytesPerSample = Math.floor(bitsPerSample / 8);
  const frameStride = bytesPerSample * channels;
  if (bytesPerSample <= 0 || frameStride <= 0) return empty;
  const numFrames = Math.floor(dataBytes / frameStride);
  if (numFrames <= 0) return empty;

  const samples = new Float32Array(numFrames);
  const readSample = (pos) => {
    if (audioFormat === 1) {
      if (bitsPerSample === 16) return view.getInt16(pos, true) / 32768;
      if (bitsPerSample === 24) {
        const b0 = view.getUint8(pos);
        const b1 = view.getUint8(pos + 1);
        const b2 = view.getInt8(pos + 2);
        return ((b2 << 16) | (b1 << 8) | b0) / 8388608;
      }
      if (bitsPerSample === 32) return view.getInt32(pos, true) / 2147483648;
      return 0;
    }
    if (audioFormat === 3) {
      if (bitsPerSample === 32) return view.getFloat32(pos, true);
      if (bitsPerSample === 64) return view.getFloat64(pos, true);
    }
    return 0;
  };

  if (audioFormat !== 1 && audioFormat !== 3) return empty;
  if (audioFormat === 1 && ![16, 24, 32].includes(bitsPerSample)) return empty;
  if (audioFormat === 3 && ![32, 64].includes(bitsPerSample)) return empty;

  for (let f = 0; f < numFrames; f += 1) {
    let sum = 0;
    const base = dataOffset + f * frameStride;
    for (let c = 0; c < channels; c += 1) {
      sum += clampUnitSample(readSample(base + c * bytesPerSample));
    }
    samples[f] = clampUnitSample(sum / channels);
  }

  return {
    samples,
    sampleRate,
    channels,
    durationSec: numFrames / sampleRate,
  };
}

/** Split text into word units with exact character offsets, handling CJK character units when spaceless. */
function splitTextWordSpans(text) {
  const str = String(text ?? '');
  const out = [];
  const wordRe = /\S+/g;
  let m;
  while ((m = wordRe.exec(str)) !== null) {
    const token = m[0];
    const start = m.index;
    const end = start + token.length;
    if (token.length > 1 && !/\s/.test(str.trim()) && CJK_KANA_RUN_RE.test(token)) {
      let i = 0;
      while (i < token.length) {
        const ch = token[i];
        if (CJK_KANA_RUN_RE.test(ch)) {
          let j = i + 1;
          while (j < token.length && !CJK_KANA_RUN_RE.test(token[j]) && /[^\p{L}\p{N}]/u.test(token[j])) {
            j += 1;
          }
          out.push({ word: token.slice(i, j), charStart: start + i, charEnd: start + j });
          i = j;
        } else {
          let j = i + 1;
          while (j < token.length && !CJK_KANA_RUN_RE.test(token[j])) j += 1;
          out.push({ word: token.slice(i, j), charStart: start + i, charEnd: start + j });
          i = j;
        }
      }
    } else {
      out.push({ word: token, charStart: start, charEnd: end });
    }
  }
  return out;
}

/** Normalize raw tokenizer offset entries ([start, end], { start, end }, or token piece strings) relative to `text`. */
function resolveSpokenTokenRanges(text, tokenizerOffsets, prefixCount) {
  const spoken = String(text ?? '');
  const rawSlice = tokenizerOffsets.slice(prefixCount);
  if (!rawSlice.length) return [];

  const allStrings = rawSlice.every((entry) => typeof entry === 'string');
  if (allStrings) {
    const ranges = [];
    let cursor = 0;
    for (let i = 0; i < rawSlice.length; i += 1) {
      const piece = rawSlice[i];
      const hasSpacePrefix = piece.startsWith('\u2581') || piece.startsWith('Ġ');
      const clean = piece.replace(/^[\u2581Ġ]+/, '').replace(/\u2581/g, ' ');
      if (hasSpacePrefix) {
        while (cursor < spoken.length && /\s/.test(spoken[cursor])) cursor += 1;
      }
      if (!clean) {
        ranges.push([cursor, cursor]);
        continue;
      }
      const idx = spoken.indexOf(clean, cursor);
      if (idx >= 0 && idx - cursor <= 8) {
        ranges.push([idx, idx + clean.length]);
        cursor = idx + clean.length;
      } else {
        ranges.push([cursor, cursor]);
      }
    }
    return ranges;
  }

  const readPair = (entry) => {
    if (Array.isArray(entry) && entry.length >= 2) {
      const a = Number(entry[0]);
      const b = Number(entry[1]);
      return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : [0, 0];
    }
    if (entry && typeof entry === 'object') {
      if (Array.isArray(entry.offset)) return readPair(entry.offset);
      const a = Number(entry.start ?? entry.begin ?? 0);
      const b = Number(entry.end ?? entry.stop ?? 0);
      return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : [0, 0];
    }
    return [0, 0];
  };

  const rawPairs = rawSlice.map(readPair);
  let charShift = 0;
  if (prefixCount > 0) {
    const maxEnd = rawPairs.reduce((mx, [, e]) => (e > mx ? e : mx), 0);
    if (maxEnd > spoken.length) {
      const prevPair = readPair(tokenizerOffsets[prefixCount - 1]);
      const firstPos = rawPairs.find(([s, e]) => e > s)?.[0] ?? 0;
      const candidateShift = prevPair[1] > 0 ? prevPair[1] : firstPos;
      if (candidateShift > 0 && maxEnd - candidateShift <= spoken.length + 2) {
        charShift = candidateShift;
      }
    }
  }

  return rawPairs.map(([s, e]) => {
    const a = Math.max(0, s - charShift);
    const b = Math.max(a, e - charShift);
    return [Math.min(a, spoken.length), Math.min(b, spoken.length)];
  });
}

/**
 * Map spoken words in `text` to token key indices in `tokenizerOffsets`,
 * skipping leading `(design)` prompt prefix tokens (`prefixTokenCount`).
 */
export function buildWordTokenSpans(text, tokenizerOffsets, { prefixTokenCount = 0 } = {}) {
  const words = splitTextWordSpans(text);
  const prefix = Math.max(0, Math.trunc(Number(prefixTokenCount) || 0));
  if (!words.length || !Array.isArray(tokenizerOffsets) || tokenizerOffsets.length <= prefix) return [];

  const tokenRanges = resolveSpokenTokenRanges(text, tokenizerOffsets, prefix);
  if (!tokenRanges.length) return [];

  const spans = words.map((w, index) => {
    const tokenIndices = [];
    for (let i = 0; i < tokenRanges.length; i += 1) {
      const [ts, te] = tokenRanges[i];
      if (te <= ts) continue;
      if (Math.min(te, w.charEnd) > Math.max(ts, w.charStart)) {
        tokenIndices.push(prefix + i);
      }
    }
    return {
      word: w.word,
      index,
      charStart: w.charStart,
      charEnd: w.charEnd,
      tokenIndices,
      tokenStart: tokenIndices.length ? tokenIndices[0] : -1,
      tokenEnd: tokenIndices.length ? tokenIndices[tokenIndices.length - 1] + 1 : -1,
    };
  });

  // Ensure any word whose subword offset fell in a gap gets the nearest valid spoken token index.
  const validTokenIndices = [];
  for (let i = 0; i < tokenRanges.length; i += 1) {
    if (tokenRanges[i][1] > tokenRanges[i][0]) validTokenIndices.push({ key: prefix + i, mid: (tokenRanges[i][0] + tokenRanges[i][1]) * 0.5 });
  }
  if (validTokenIndices.length) {
    for (const span of spans) {
      if (span.tokenIndices.length) continue;
      const wordMid = (span.charStart + span.charEnd) * 0.5;
      let best = validTokenIndices[0];
      let bestDist = Infinity;
      for (const cand of validTokenIndices) {
        const dist = Math.abs(cand.mid - wordMid);
        if (dist < bestDist) {
          bestDist = dist;
          best = cand;
        }
      }
      span.tokenIndices.push(best.key);
      span.tokenStart = best.key;
      span.tokenEnd = best.key + 1;
    }
  }

  return spans;
}

/** Reduce a patch's attention tensor ([H, Q, K], [Q, K], or [K]) into a single 1D non-negative key weight vector. */
function reducePatchAttentionToKeys(patch) {
  const raw = patch && !Array.isArray(patch) && !ArrayBuffer.isView(patch)
    ? (patch.attn ?? patch.weights ?? patch.attention ?? null)
    : patch;
  if (!raw || typeof raw.length !== 'number' || raw.length === 0) return new Float64Array(0);

  const first = raw[0];
  if (typeof first === 'number') {
    const vec = new Float64Array(raw.length);
    for (let k = 0; k < raw.length; k += 1) {
      const v = Number(raw[k]);
      vec[k] = Number.isFinite(v) && v > 0 ? v : 0;
    }
    return vec;
  }

  // Gather all leaf numeric rows (handles both [H][Q][K] and [Q][K]).
  const rows = [];
  const collectRows = (node) => {
    if (!node || typeof node.length !== 'number' || node.length === 0) return;
    if (typeof node[0] === 'number') {
      rows.push(node);
    } else {
      for (let i = 0; i < node.length; i += 1) collectRows(node[i]);
    }
  };
  collectRows(raw);
  if (!rows.length) return new Float64Array(0);

  const keyLen = rows.reduce((mx, r) => Math.max(mx, r.length || 0), 0);
  if (keyLen <= 0) return new Float64Array(0);
  const vec = new Float64Array(keyLen);
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r];
    for (let k = 0; k < row.length; k += 1) {
      const v = Number(row[k]);
      if (Number.isFinite(v) && v > 0) vec[k] += v;
    }
  }
  const inv = 1 / rows.length;
  for (let k = 0; k < keyLen; k += 1) vec[k] *= inv;
  return vec;
}

/**
 * Reduce BaseLM layer-21 attention matrices across heads and queries inside each patch and run
 * monotonic Viterbi dynamic programming to align spoken words to patch time spans.
 */
export function extractLayer21WordScores({
  patches = [],
  tokenizerOffsets = [],
  text = '',
  prefixTokenCount = 0,
  framesPerPatch = VOXCPM2_PATCH_SIZE,
  sampleRate = DEFAULT_SAMPLE_RATE,
  chunkSamples = DEFAULT_CHUNK_SAMPLES,
} = {}) {
  const sr = Math.max(1, Number(sampleRate) || DEFAULT_SAMPLE_RATE);
  const fpp = Math.max(1, Number(framesPerPatch) || VOXCPM2_PATCH_SIZE);
  const chunk = Math.max(1, Number(chunkSamples) || DEFAULT_CHUNK_SAMPLES);
  const patchDurationSec = (fpp * chunk) / sr;

  const rawWords = splitTextWordSpans(text);
  if (!rawWords.length || !Array.isArray(patches) || !patches.length) {
    return { words: [], scores: [], patchDurationSec, durationSec: 0 };
  }

  let spans = buildWordTokenSpans(text, tokenizerOffsets, { prefixTokenCount });
  if (!spans.length) {
    // Graceful fallback when offsets are absent: map words sequentially across spoken key positions.
    const prefix = Math.max(0, Math.trunc(Number(prefixTokenCount) || 0));
    spans = rawWords.map((w, index) => ({
      ...w,
      index,
      tokenIndices: [prefix + index],
      tokenStart: prefix + index,
      tokenEnd: prefix + index + 1,
    }));
  }

  const numPatches = patches.length;
  const numWords = spans.length;
  const totalDur = round3(numPatches * patchDurationSec);
  const scores = [];

  for (let p = 0; p < numPatches; p += 1) {
    const keyVec = reducePatchAttentionToKeys(patches[p]);
    const row = new Float64Array(numWords);
    let sum = 0;
    for (let w = 0; w < numWords; w += 1) {
      let mass = 0;
      for (const k of spans[w].tokenIndices) {
        if (k >= 0 && k < keyVec.length) mass += keyVec[k];
      }
      row[w] = mass;
      sum += mass;
    }
    const normRow = Array.from(row, (v) => (sum > 0 ? v / sum : 1 / numWords));
    scores.push(normRow);
  }

  if (numWords === 1) {
    const meanConf = scores.reduce((acc, r) => acc + r[0], 0) / numPatches;
    return {
      words: [{
        word: spans[0].word,
        start: 0,
        end: totalDur,
        confidence: round3(clamp(meanConf, 0, 1)),
        index: 0,
        patchStart: 0,
        patchEnd: numPatches,
      }],
      scores,
      patchDurationSec,
      durationSec: totalDur,
    };
  }

  if (numPatches < numWords) {
    // Degenerate short trace: distribute monotonically by character length across available duration.
    const weights = spans.map((s) => Math.max(1, s.word.length));
    const totalW = weights.reduce((a, b) => a + b, 0) || numWords;
    const words = [];
    let cursor = 0;
    for (let w = 0; w < numWords; w += 1) {
      const start = round3(cursor);
      cursor = w === numWords - 1 ? totalDur : cursor + (weights[w] / totalW) * totalDur;
      const end = round3(Math.max(start, Math.min(totalDur, cursor)));
      const pIdx = Math.min(numPatches - 1, Math.floor((w / numWords) * numPatches));
      words.push({
        word: spans[w].word,
        start,
        end,
        confidence: round3(clamp(scores[pIdx]?.[w] ?? (1 / numWords), 0, 1)),
        index: w,
        patchStart: pIdx,
        patchEnd: pIdx + 1,
      });
    }
    return { words, scores, patchDurationSec, durationSec: totalDur };
  }

  // Monotonic Viterbi DP enforcing every word w in 0..numWords-1 receives >= 1 contiguous patch.
  const dp = Array.from({ length: numPatches }, () => new Float64Array(numWords).fill(-Infinity));
  const back = Array.from({ length: numPatches }, () => new Int32Array(numWords).fill(-1));
  dp[0][0] = Math.log(scores[0][0] + 1e-6);

  for (let p = 1; p < numPatches; p += 1) {
    const maxReachable = Math.min(numWords - 1, p);
    for (let w = 0; w <= maxReachable; w += 1) {
      const emit = Math.log(scores[p][w] + 1e-6);
      const stay = dp[p - 1][w];
      const advance = w > 0 ? dp[p - 1][w - 1] : -Infinity;
      if (stay >= advance) {
        dp[p][w] = stay + emit;
        back[p][w] = w;
      } else {
        dp[p][w] = advance + emit;
        back[p][w] = w - 1;
      }
    }
  }

  const path = new Int32Array(numPatches);
  let curWord = numWords - 1;
  for (let p = numPatches - 1; p >= 0; p -= 1) {
    path[p] = curWord;
    if (p > 0) curWord = Math.max(0, back[p][curWord]);
  }

  const patchStart = new Int32Array(numWords).fill(numPatches);
  const patchEnd = new Int32Array(numWords).fill(0);
  const confSum = new Float64Array(numWords);
  const confCount = new Int32Array(numWords);
  for (let p = 0; p < numPatches; p += 1) {
    const w = path[p];
    if (p < patchStart[w]) patchStart[w] = p;
    if (p + 1 > patchEnd[w]) patchEnd[w] = p + 1;
    confSum[w] += scores[p][w];
    confCount[w] += 1;
  }

  const words = [];
  let prevEnd = 0;
  for (let w = 0; w < numWords; w += 1) {
    const p0 = patchStart[w] < numPatches ? patchStart[w] : Math.min(numPatches - 1, w);
    const p1 = Math.max(p0 + 1, patchEnd[w]);
    const start = w === 0 ? 0 : prevEnd;
    const end = w === numWords - 1 ? totalDur : round3(Math.max(start, Math.min(totalDur, p1 * patchDurationSec)));
    prevEnd = end;
    const rawConf = confCount[w] > 0 ? confSum[w] / confCount[w] : 0;
    words.push({
      word: spans[w].word,
      start,
      end,
      confidence: round3(clamp(rawConf, 0, 1)),
      index: w,
      patchStart: p0,
      patchEnd: p1,
    });
  }

  return { words, scores, patchDurationSec, durationSec: totalDur };
}

/**
 * 1st-order Butterworth highpass filter (bilinear transform) removing sub-100 Hz rumble and DC offset.
 */
export function firstOrderHighpass(samples, sampleRate, cutoffHz = DEFAULT_HIGHPASS_HZ) {
  if (!samples || typeof samples.length !== 'number' || samples.length === 0) return new Float32Array(0);
  const len = samples.length;
  const sr = Number(sampleRate);
  const fc = Number(cutoffHz);
  const out = new Float32Array(len);
  if (!(sr > 0) || !(fc > 0) || fc >= sr * 0.5) {
    for (let i = 0; i < len; i += 1) out[i] = clampUnitSample(Number(samples[i]));
    return out;
  }

  const k = Math.tan((Math.PI * fc) / sr);
  const inv = 1 / (1 + k);
  const a1 = (1 - k) * inv;
  let prevX = Number.isFinite(Number(samples[0])) ? Number(samples[0]) : 0;
  let prevY = 0;
  out[0] = 0;

  for (let i = 1; i < len; i += 1) {
    const x = Number.isFinite(Number(samples[i])) ? Number(samples[i]) : 0;
    const y = (x - prevX) * inv + a1 * prevY;
    out[i] = Number.isFinite(y) ? y : 0;
    prevX = x;
    prevY = out[i];
  }
  return out;
}

/** In-place radix-2 Cooley-Tukey real/imag FFT for spectral mel features (power-of-two `n`). */
function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    const wCos = Math.cos(step);
    const wSin = Math.sin(step);
    for (let i = 0; i < n; i += size) {
      let curCos = 1;
      let curSin = 0;
      for (let j = 0; j < half; j += 1) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const oIdx = i + j + half;
        const vRe = re[oIdx] * curCos - im[oIdx] * curSin;
        const vIm = re[oIdx] * curSin + im[oIdx] * curCos;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[oIdx] = uRe - vRe;
        im[oIdx] = uIm - vIm;
        const nextCos = curCos * wCos - curSin * wSin;
        curSin = curCos * wSin + curSin * wCos;
        curCos = nextCos;
      }
    }
  }
}

/** Build sparse triangular mel filterbank weights over FFT magnitude-squared bins. */
function buildMelFilterbank(fftSize, sampleRate, numBands = 24) {
  const hzToMel = (hz) => 2595 * Math.log10(1 + hz / 700);
  const melToHz = (mel) => 700 * (10 ** (mel / 2595) - 1);
  const loMel = hzToMel(80);
  const hiMel = hzToMel(Math.min(8000, sampleRate * 0.49));
  const bins = new Int32Array(numBands + 2);
  const half = fftSize >> 1;
  for (let b = 0; b < numBands + 2; b += 1) {
    const hz = melToHz(loMel + ((hiMel - loMel) * b) / (numBands + 1));
    bins[b] = clamp(Math.floor(((fftSize + 1) * hz) / sampleRate), 0, half);
  }
  const filters = [];
  for (let b = 1; b <= numBands; b += 1) {
    const left = bins[b - 1];
    const center = bins[b];
    const right = bins[b + 1];
    const weights = [];
    for (let k = left; k < center; k += 1) {
      if (center > left) weights.push([k, (k - left) / (center - left)]);
    }
    for (let k = center; k <= right; k += 1) {
      if (right > center) weights.push([k, (right - k) / (right - center)]);
    }
    filters.push(weights);
  }
  return filters;
}

/** Compute 20 ms Hamming-windowed RMS dB & 24-band log-mel features at 10 ms hops. */
function extractFrameFeatures(hpSamples, sampleRate) {
  const hopSamples = Math.max(1, Math.round(sampleRate * VOXCPM2_FRAME_HOP_SEC));
  const winSamples = Math.max(2, Math.round(sampleRate * VOXCPM2_ENERGY_WIN_SEC));
  const numFrames = hpSamples.length >= winSamples
    ? Math.floor((hpSamples.length - winSamples) / hopSamples) + 1
    : 1;

  let fftSize = 64;
  while (fftSize < winSamples) fftSize <<= 1;

  const hamming = new Float64Array(winSamples);
  let winPowerSum = 0;
  for (let i = 0; i < winSamples; i += 1) {
    hamming[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (winSamples - 1));
    winPowerSum += hamming[i] * hamming[i];
  }
  const melFilters = buildMelFilterbank(fftSize, sampleRate, 24);
  const frameDb = new Float64Array(numFrames);
  const logMel = Array.from({ length: numFrames }, () => new Float64Array(melFilters.length));
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const power = new Float64Array((fftSize >> 1) + 1);

  for (let f = 0; f < numFrames; f += 1) {
    const start = f * hopSamples;
    re.fill(0);
    im.fill(0);
    let weightedSq = 0;
    for (let i = 0; i < winSamples; i += 1) {
      const s = start + i < hpSamples.length ? hpSamples[start + i] : 0;
      const ws = s * hamming[i];
      re[i] = ws;
      weightedSq += ws * ws;
    }
    frameDb[f] = 10 * Math.log10(weightedSq / Math.max(1e-12, winPowerSum) + 1e-12);

    fftRadix2(re, im);
    const half = fftSize >> 1;
    for (let k = 0; k <= half; k += 1) {
      power[k] = re[k] * re[k] + im[k] * im[k];
    }
    const melOut = logMel[f];
    for (let b = 0; b < melFilters.length; b += 1) {
      let e = 0;
      for (const [k, w] of melFilters[b]) e += power[k] * w;
      melOut[b] = Math.log(e + 1e-10);
    }
  }

  return { frameDb, logMel, hopSamples, winSamples, numFrames };
}

/**
 * 9-cue spectral/energy boundary score adapted clean-room from kelime_zamani.py:
 * combines valley depth (`ic_seviye`, `k_bdurak`), 2nd-derivative curvature (`d2`), energy step/slope
 * (`abs_d`, `egim`, `dik`, `k_bic`), log-mel timbre shift (`tini`), and DP proximity (`sure`).
 */
function scoreBoundaryFrame(f, tNom, frameDb, logMel, peakDb) {
  const n = frameDb.length;
  const at = (idx) => frameDb[clamp(idx, 0, n - 1)];
  const e0 = at(f);
  const ePrev = at(f - 1);
  const eNext = at(f + 1);

  // Local energy cues
  const d2 = ePrev - 2 * e0 + eNext; // positive at sharp local minimum
  const absD = Math.abs(eNext - ePrev);
  const leftMean = (at(f - 1) + at(f - 2) + at(f - 3) + at(f - 4)) * 0.25;
  const rightMean = (at(f + 1) + at(f + 2) + at(f + 3) + at(f + 4)) * 0.25;
  const egim = rightMean - leftMean; // onset rise after boundary
  const dik = Math.max(0, eNext - e0) + Math.max(0, ePrev - e0);
  const icSeviye = Math.max(0, peakDb - e0) / 40;
  const kBic = Math.max(0, (leftMean + rightMean) * 0.5 - e0) / 20;
  const kBdurak = e0 < peakDb - 20 ? 1 : 0;

  // Log-mel timbre flux across frame f
  const mPrev = logMel[clamp(f - 1, 0, n - 1)];
  const mNext = logMel[clamp(f + 1, 0, n - 1)];
  let fluxSq = 0;
  for (let b = 0; b < mPrev.length; b += 1) {
    const diff = mNext[b] - mPrev[b];
    fluxSq += diff * diff;
  }
  const tini = Math.sqrt(fluxSq / Math.max(1, mPrev.length));

  // Proximity penalty relative to +/-160 ms DP search window
  const dt = (f * VOXCPM2_FRAME_HOP_SEC - tNom) / 0.16;
  const sure = dt * dt;

  return (
    1.10 * clamp(d2 / 12, -1, 2) +
    0.45 * clamp(absD / 15, 0, 2) +
    0.35 * clamp(egim / 15, -1, 2) +
    0.95 * clamp(tini / 3, 0, 2) +
    1.60 * clamp(icSeviye, 0, 1.5) +
    1.30 * clamp(kBic, 0, 1.5) +
    1.10 * kBdurak +
    0.75 * clamp(dik / 15, 0, 2) -
    1.25 * sure
  );
}

/**
 * Refine rough DP word boundaries using 100 Hz high-passed 20 ms energy & 9-cue spectral/energy scoring
 * at 10 ms hops, and determine `-15 dB` core speech trim bounds `{ trimStartSec, trimEndSec }`.
 */
export function refineWordBoundariesWithAudio({
  words = [],
  samples = null,
  sampleRate = DEFAULT_SAMPLE_RATE,
  durationSec = 0,
  trimMarginDb = DEFAULT_TRIM_MARGIN_DB,
} = {}) {
  const cloned = Array.isArray(words)
    ? words.map((w) => ({
        word: String(w?.word ?? ''),
        start: Math.max(0, round3(Number(w?.start) || 0)),
        end: Math.max(0, round3(Number(w?.end) || 0)),
        ...(Number.isFinite(Number(w?.confidence)) ? { confidence: round3(clamp(Number(w.confidence), 0, 1)) } : {}),
      }))
    : [];

  const sr = Number(sampleRate) || 0;
  const sampleDur = samples?.length && sr > 0 ? samples.length / sr : 0;
  const totalDur = round3(Number(durationSec) > 0 ? Number(durationSec) : (sampleDur || (cloned.at(-1)?.end ?? 0)));

  if (!samples || !samples.length || !(sr > 0) || !(totalDur > 0)) {
    return {
      words: cloned,
      trimStartSec: 0,
      trimEndSec: totalDur,
    };
  }

  const hp = firstOrderHighpass(samples, sr, DEFAULT_HIGHPASS_HZ);
  const { frameDb, logMel, numFrames } = extractFrameFeatures(hp, sr);

  let peakDb = -Infinity;
  for (let f = 0; f < numFrames; f += 1) {
    if (frameDb[f] > peakDb) peakDb = frameDb[f];
  }

  let trimStartSec = 0;
  let trimEndSec = totalDur;
  if (Number.isFinite(peakDb) && peakDb > -90) {
    const margin = -Math.abs(Number.isFinite(Number(trimMarginDb)) ? Number(trimMarginDb) : DEFAULT_TRIM_MARGIN_DB);
    const coreThresh = peakDb + margin;
    let firstCore = -1;
    let lastCore = -1;
    for (let f = 0; f < numFrames; f += 1) {
      if (frameDb[f] >= coreThresh) {
        if (firstCore < 0) firstCore = f;
        lastCore = f;
      }
    }
    if (firstCore >= 0 && lastCore >= firstCore) {
      trimStartSec = round3(clamp(firstCore * VOXCPM2_FRAME_HOP_SEC, 0, totalDur));
      trimEndSec = round3(clamp((lastCore + 1) * VOXCPM2_FRAME_HOP_SEC + VOXCPM2_ENERGY_WIN_SEC * 0.5, trimStartSec, totalDur));
    }
  }

  if (cloned.length > 1) {
    const searchRadiusFrames = 16; // +/- 160 ms
    for (let b = 1; b < cloned.length; b += 1) {
      const prev = cloned[b - 1];
      const next = cloned[b];
      const minWordSec = Math.min(0.03, Math.max(0.002, (next.end - prev.start) * 0.2));
      const loSec = prev.start + minWordSec;
      const hiSec = next.end - minWordSec;
      if (!(hiSec > loSec)) continue;

      const tNom = clamp(prev.end, loSec, hiSec);
      const nomFrame = Math.round(tNom / VOXCPM2_FRAME_HOP_SEC);
      const fLo = Math.max(0, Math.ceil(loSec / VOXCPM2_FRAME_HOP_SEC), nomFrame - searchRadiusFrames);
      const fHi = Math.min(numFrames - 1, Math.floor(hiSec / VOXCPM2_FRAME_HOP_SEC), nomFrame + searchRadiusFrames);

      let bestTime = tNom;
      if (fHi >= fLo) {
        let bestFrame = nomFrame;
        let bestScore = -Infinity;
        for (let f = fLo; f <= fHi; f += 1) {
          const score = scoreBoundaryFrame(f, tNom, frameDb, logMel, peakDb);
          if (score > bestScore) {
            bestScore = score;
            bestFrame = f;
          }
        }
        bestTime = clamp(bestFrame * VOXCPM2_FRAME_HOP_SEC, loSec, hiSec);
      }

      const snapped = round3(bestTime);
      prev.end = snapped;
      next.start = snapped;
    }
  }

  // Pull outer silent pads cleanly toward core speech edges while preserving monotonic non-empty spans.
  if (cloned.length && trimEndSec > trimStartSec) {
    if (cloned[0].start < trimStartSec && trimStartSec < cloned[0].end - 0.02) {
      cloned[0].start = round3(trimStartSec);
    }
    const last = cloned[cloned.length - 1];
    if (last.end > trimEndSec && trimEndSec > last.start + 0.02) {
      last.end = round3(trimEndSec);
    }
  }

  let cursor = 0;
  for (let i = 0; i < cloned.length; i += 1) {
    cloned[i].start = round3(clamp(cloned[i].start, cursor, totalDur));
    cloned[i].end = round3(clamp(cloned[i].end, cloned[i].start, totalDur));
    cursor = cloned[i].end;
  }

  return {
    words: cloned,
    trimStartSec,
    trimEndSec,
  };
}

/**
 * Full VoxCPM2 BaseLM layer-21 word-timing pipeline: combines trace attention alignment
 * with optional WAV/PCM audio refinement into normalized monotonic word timings.
 */
export function alignVoxcpm2Words({
  trace = null,
  text = '',
  samples = null,
  sampleRate = 0,
  wavBuffer = null,
  durationSec = 0,
} = {}) {
  let pcmSamples = samples;
  let pcmRate = Number(sampleRate) || 0;
  let wavDur = 0;

  if ((!pcmSamples || !pcmSamples.length) && wavBuffer) {
    const decoded = decodeWavPcm(wavBuffer);
    if (decoded.samples.length && decoded.sampleRate > 0) {
      pcmSamples = decoded.samples;
      pcmRate = decoded.sampleRate;
      wavDur = decoded.durationSec;
    }
  }

  const resolvedRate = pcmRate || Number(trace?.sampleRate) || DEFAULT_SAMPLE_RATE;
  const resolvedText = String(text || trace?.text || '').trim();
  const hasTrace = Array.isArray(trace?.patches) && trace.patches.length > 0;

  let baseWords = [];
  let traceDur = 0;
  if (hasTrace) {
    const scored = extractLayer21WordScores({
      patches: trace.patches,
      tokenizerOffsets: trace.tokenizerOffsets || [],
      text: resolvedText,
      prefixTokenCount: trace.prefixTokenCount || 0,
      framesPerPatch: trace.framesPerPatch || VOXCPM2_PATCH_SIZE,
      sampleRate: trace.sampleRate || resolvedRate,
      chunkSamples: trace.chunkSamples || DEFAULT_CHUNK_SAMPLES,
    });
    baseWords = scored.words;
    traceDur = scored.durationSec;
  }

  const effectiveDur = Number(durationSec) > 0
    ? Number(durationSec)
    : (wavDur > 0 ? wavDur : (pcmSamples?.length && resolvedRate > 0 ? pcmSamples.length / resolvedRate : traceDur));

  if (!baseWords.length && resolvedText && effectiveDur > 0) {
    const spans = splitTextWordSpans(resolvedText);
    const weights = spans.map((s) => Math.max(1, s.word.length));
    const totalW = weights.reduce((a, b) => a + b, 0) || spans.length || 1;
    let cur = 0;
    baseWords = spans.map((s, idx) => {
      const start = round3(cur);
      cur = idx === spans.length - 1 ? effectiveDur : cur + (weights[idx] / totalW) * effectiveDur;
      const end = round3(Math.max(start, Math.min(effectiveDur, cur)));
      return { word: s.word, start, end, confidence: 0.5 };
    });
  } else if (baseWords.length && effectiveDur > 0 && traceDur > 0 && Math.abs(effectiveDur - traceDur) > 0.01) {
    const ratio = effectiveDur / traceDur;
    let prev = 0;
    baseWords = baseWords.map((w, idx) => {
      const start = idx === 0 ? 0 : round3(Math.max(prev, Math.min(effectiveDur, w.start * ratio)));
      const end = idx === baseWords.length - 1
        ? round3(effectiveDur)
        : round3(Math.max(start, Math.min(effectiveDur, w.end * ratio)));
      prev = end;
      return { ...w, start, end };
    });
  }

  const refined = refineWordBoundariesWithAudio({
    words: baseWords,
    samples: pcmSamples,
    sampleRate: resolvedRate,
    durationSec: effectiveDur,
  });

  const normalizedWords = refined.words.map((w) => ({
    word: w.word,
    start: round3(w.start),
    end: round3(w.end),
    confidence: Number.isFinite(Number(w.confidence)) ? round3(clamp(Number(w.confidence), 0, 1)) : 0.5,
  }));

  return {
    words: normalizedWords,
    trimStartSec: round3(refined.trimStartSec),
    trimEndSec: round3(refined.trimEndSec),
    source: hasTrace ? 'voxcpm2-layer21' : 'energy-snap',
    durationSec: round3(effectiveDur),
  };
}
