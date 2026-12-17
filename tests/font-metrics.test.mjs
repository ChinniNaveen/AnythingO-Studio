// #244: line widths read from the font file, for the caption box and the lit word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateWidth, textMeasurer } from '../electron/font-metrics.mjs';
import { fontFinder } from '../electron/cut-render.mjs';

test('a line is measured from the font file: wider words are wider, sizes scale, and a missing font is estimated', async () => {
  let font = null;
  try { font = (await fontFinder())('Arial'); } catch { font = null; }
  const measure = textMeasurer();
  if (font) {
    const [i, m] = [measure(font, 'iiii', 40), measure(font, 'MMMM', 40)];
    assert.ok(m > i * 2, `M is much wider than i (${m} and ${i})`);
    assert.ok(Math.abs(measure(font, 'Hello world', 80) - 2 * measure(font, 'Hello world', 40)) <= 11, 'twice the size is about twice as wide');
    assert.ok(measure(font, 'Hello world', 40) > 150 && measure(font, 'Hello world', 40) < 300);
  }
  assert.equal(measure('/no/such/font.ttf', 'abcd', 20), estimateWidth('abcd', 20));
  const read = () => Buffer.from('not a font at all, just words');
  assert.equal(textMeasurer({ read })('x.ttf', 'abcd', 20), 44); // 4 letters at 0.55 of 20 px
});
