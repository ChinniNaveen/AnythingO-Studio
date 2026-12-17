import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveVariantSheetPath,
  buildContinuityMatrix,
  effectiveCharacterForScene,
  analyzeContinuityIssues,
} from '../src/continuity-matrix.mjs';

const legacyFilm = {
  name: 'Rainy Night',
  cast: [
    { name: 'Ana', wardrobe: 'Blue denim jacket, white sneakers', image: '02-cast/ana.png' },
    { name: 'Dev', wardrobe: 'Charcoal wool coat', image: '02-cast/dev.png' },
  ],
  objects: [{ name: 'Brass lantern', look: 'Aged brass oil lantern with warm flame' }],
  scenes: [
    {
      scene: '1',
      title: 'Station Platform',
      setting: { time: 'Evening', weather: 'Clear', light: 'Warm station lamps', outfits: '' },
    },
    {
      scene: '2',
      title: 'Stormy Alley',
      setting: {
        time: 'Night',
        weather: 'Heavy rain',
        light: 'Cool streetlamp',
        outfits: 'Ana: wet grey hoodie, torn sleeve',
      },
      continuity: {
        cast: {
          Ana: { physicalState: 'scraped left hand', carriedProps: 'Brass lantern' },
        },
        props: {
          'Brass lantern': 'lit, warm flame',
        },
      },
    },
    {
      scene: '3',
      title: 'Rooftop Shelter',
      setting: { time: 'Late night', weather: 'Drizzle', light: 'Moonlight', outfits: '' },
    },
  ],
  shots: [
    {
      id: 's1',
      number: '1.1',
      scene: '1',
      title: 'Ana waits',
      characters: 'Ana',
      propsStart: 'Brass lantern dark',
      propsEnd: 'Brass lantern lit',
    },
    {
      id: 's2',
      number: '2.1',
      scene: '2',
      title: 'Ana enters alley',
      characters: 'Ana, Dev',
      propsStart: 'Brass lantern lit',
      propsEnd: 'Brass lantern glowing',
      mustKeep: 'Brass lantern',
    },
    {
      id: 's3',
      number: '2.2',
      scene: '2',
      title: 'Close on Ana',
      characters: 'Ana',
      propsStart: 'Brass lantern dark',
      propsEnd: 'Brass lantern dark',
    },
  ],
};

test('resolveVariantSheetPath builds safe relative paths inside film folder', () => {
  assert.equal(resolveVariantSheetPath('Ana', '3'), '02-cast/ana-scene-3.png');
  assert.equal(resolveVariantSheetPath('Guard (Tall)', '12B'), '02-cast/guard-tall-scene-12b.png');
  assert.ok(!resolveVariantSheetPath('../evil', '../../9').includes('..'));
});

test('buildContinuityMatrix cascades bible wardrobe, legacy setting.outfits, and scene overrides forward', () => {
  const matrix = buildContinuityMatrix(legacyFilm);
  assert.equal(matrix.scenes.length, 3);
  assert.equal(matrix.cast.length, 2);

  const anaSc1 = effectiveCharacterForScene(matrix, '1', 'Ana');
  assert.equal(anaSc1.outfit, 'Blue denim jacket, white sneakers');
  assert.equal(anaSc1.source, 'bible');
  assert.equal(anaSc1.activeSheet, '02-cast/ana.png');

  const anaSc2 = effectiveCharacterForScene(matrix, '2', 'Ana');
  assert.equal(anaSc2.outfit, 'wet grey hoodie, torn sleeve');
  assert.equal(anaSc2.physicalState, 'scraped left hand');
  assert.equal(anaSc2.carriedProps, 'Brass lantern');
  assert.equal(anaSc2.source, 'override');

  // Scene 3 has no override -> inherits Scene 2's wet hoodie + scraped left hand!
  const anaSc3 = effectiveCharacterForScene(matrix, '3', 'Ana');
  assert.equal(anaSc3.outfit, 'wet grey hoodie, torn sleeve');
  assert.equal(anaSc3.physicalState, 'scraped left hand');
  assert.equal(anaSc3.source, 'inherited');
  assert.equal(anaSc3.inheritedFrom, '2');

  // Dev never changed -> inherits from bible across all scenes
  const devSc3 = effectiveCharacterForScene(matrix, '3', 'Dev');
  assert.equal(devSc3.outfit, 'Charcoal wool coat');
  assert.equal(devSc3.source, 'bible');
});

test('analyzeContinuityIssues flags variant-sheet gaps, toneShift jumps, SSIM drift, and prop carry-over mismatches with remake actions', () => {
  const analysis = analyzeContinuityIssues(legacyFilm, {
    ssimByShot: { s2: 0.68 },
    toneShiftsByShot: { s3: [42, -10, 8] },
  });

  const kinds = analysis.issues.map((i) => i.kind);
  assert.ok(kinds.includes('missing-variant-sheet'), 'should flag missing scene-2 variant sheet for Ana');
  assert.ok(kinds.includes('drift-critical'), 'should flag low SSIM drift on shot s2');
  assert.ok(kinds.includes('tone-critical'), 'should flag large toneShift on shot s3');
  assert.ok(kinds.includes('prop-mismatch'), 'should flag Brass lantern lit -> dark mismatch between 2.1 and 2.2');

  assert.ok(analysis.remakeActions.some((a) => a.shotId === 's2' && a.action === 'remake'));
  assert.ok(analysis.remakeActions.some((a) => a.shotId === 's3' && a.action === 'tone-lock'));
  assert.ok(analysis.summary.total === analysis.issues.length);
  assert.ok(analysis.summary.critical >= 2);

  // Having only the default bible sheet in existingSheets must NOT suppress missing-variant-sheet for scene 2.
  const onlyBibleSheet = analyzeContinuityIssues(legacyFilm, { existingSheets: ['02-cast/ana.png'] });
  assert.ok(
    onlyBibleSheet.issues.some((i) => i.kind === 'missing-variant-sheet' && i.sceneId === '2' && i.character === 'Ana'),
    'default bible sheet must not hide missing scene-2 variant sheet',
  );

  // Once the actual scene-2 variant sheet exists on disk, missing-variant-sheet clears.
  const withVariantSheet = analyzeContinuityIssues(legacyFilm, { existingSheets: ['02-cast/ana.png', '02-cast/ana-scene-2.png'] });
  assert.ok(
    !withVariantSheet.issues.some((i) => i.kind === 'missing-variant-sheet' && i.sceneId === '2' && i.character === 'Ana'),
    'present scene-2 variant sheet should satisfy the variant check',
  );

  // Direct 2-arg SSIM map call form `analyzeContinuityIssues(film, { '2.1': 0.72 })` also works.
  const directMap = analyzeContinuityIssues(legacyFilm, { '2.1': 0.72 });
  assert.ok(directMap.issues.some((i) => i.kind === 'drift-critical' && i.shotId === 's2'));
});
