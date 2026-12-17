// #244: how wide a line of text is in a font, read from the font file itself, so a box can be drawn round a block of
// words and one word can be coloured in place. Only the advance widths are read (cmap, hmtx, hhea, head): the same
// numbers ffmpeg's drawtext adds up for text_w, each rounded to a whole pixel as FreeType does at a pixel size. Kerning
// is not read, so a width can be a pixel or two off; that moves a box a little, never the letters against each other.
// TrueType and OpenType files and the first font of a .ttc collection. A file that can't be read is measured by an
// estimate (an average letter is a little over half its height wide), so nothing stops.
import { readFileSync } from 'node:fs';

/** The tables of one font in the file: { tag: offset }. */
function tables(buf) {
  let base = 0;
  if (buf.toString('latin1', 0, 4) === 'ttcf') base = buf.readUInt32BE(12); // a collection: its first font
  const count = buf.readUInt16BE(base + 4); const out = {};
  for (let i = 0; i < count; i += 1) { const at = base + 12 + i * 16; out[buf.toString('latin1', at, at + 4)] = buf.readUInt32BE(at + 8); }
  return out;
}

/** The character-to-glyph map: format 12 (all of Unicode) if there is one, else format 4 (the first 65536). */
function glyphMap(buf, cmap) {
  const count = buf.readUInt16BE(cmap + 2); const subs = [];
  for (let i = 0; i < count; i += 1) {
    const at = cmap + 4 + i * 8; const platform = buf.readUInt16BE(at); const encoding = buf.readUInt16BE(at + 2); const start = cmap + buf.readUInt32BE(at + 4);
    if (platform === 3 || platform === 0) subs.push({ format: buf.readUInt16BE(start), start, rank: platform === 3 && encoding === 10 ? 0 : platform === 0 ? 1 : 2 });
  }
  const pick = subs.filter((s) => s.format === 12).sort((a, b) => a.rank - b.rank)[0] || subs.filter((s) => s.format === 4).sort((a, b) => a.rank - b.rank)[0];
  if (!pick) return () => 0;
  if (pick.format === 12) {
    const groups = buf.readUInt32BE(pick.start + 12);
    return (c) => {
      for (let i = 0; i < groups; i += 1) { const at = pick.start + 16 + i * 12; const lo = buf.readUInt32BE(at); const hi = buf.readUInt32BE(at + 4); if (c >= lo && c <= hi) return buf.readUInt32BE(at + 8) + (c - lo); }
      return 0;
    };
  }
  const s = pick.start; const segs = buf.readUInt16BE(s + 6) / 2;
  const ends = s + 14; const starts = ends + segs * 2 + 2; const deltas = starts + segs * 2; const ranges = deltas + segs * 2;
  return (c) => {
    if (c > 0xFFFF) return 0;
    for (let i = 0; i < segs; i += 1) {
      if (c > buf.readUInt16BE(ends + i * 2)) continue;
      const start = buf.readUInt16BE(starts + i * 2); if (c < start) return 0;
      const delta = buf.readInt16BE(deltas + i * 2); const range = buf.readUInt16BE(ranges + i * 2);
      if (!range) return (c + delta) & 0xFFFF;
      const g = buf.readUInt16BE(ranges + i * 2 + range + (c - start) * 2);
      return g ? (g + delta) & 0xFFFF : 0;
    }
    return 0;
  };
}

/** One font file read: { advance(codePoint) in font units, unitsPerEm }. Throws if it is not a font. */
export function readFontWidths(buf) {
  const t = tables(buf);
  if (!t.cmap || !t.hmtx || !t.hhea || !t.head) throw new Error('not a TrueType or OpenType font');
  const unitsPerEm = buf.readUInt16BE(t.head + 18); const metrics = buf.readUInt16BE(t.hhea + 34);
  const glyph = glyphMap(buf, t.cmap); const cache = new Map();
  const advance = (c) => {
    if (cache.has(c)) return cache.get(c);
    const g = glyph(c); const n = Math.min(g, metrics - 1);
    const width = buf.readUInt16BE(t.hmtx + n * 4);
    cache.set(c, width); return width;
  };
  return { advance, unitsPerEm };
}

/** A rough width when the font can't be read: the same rule wrapText uses. */
export const estimateWidth = (text, size) => Math.round([...String(text)].length * size * 0.55);

/**
 * measure(fontFile, text, size) -> the line's width in pixels at that pixel size. Fonts are read once and kept.
 * read(file) -> the file's bytes (readFileSync unless given, for tests).
 */
export function textMeasurer({ read = readFileSync } = {}) {
  const fonts = new Map();
  const font = (file) => {
    if (!fonts.has(file)) { let found = null; try { found = readFontWidths(read(file)); } catch { found = null; } fonts.set(file, found); }
    return fonts.get(file);
  };
  return (file, text, size) => {
    const f = font(file);
    if (!f) return estimateWidth(text, size);
    try {
      let width = 0;
      for (const ch of String(text)) width += Math.round((f.advance(ch.codePointAt(0)) * size) / f.unitsPerEm);
      return width;
    } catch { return estimateWidth(text, size); } // a damaged table: an estimate, never a stopped export
  };
}
