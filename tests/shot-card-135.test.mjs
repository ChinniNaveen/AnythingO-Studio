import test from 'node:test';
import assert from 'node:assert/strict';
import { planShot } from '../src/shot-card.mjs';

const bible = { characters: {
  sky: { name: 'Sky', description: 'a little girl about 8 with a braid and a red scarf, holding a brass lantern' },
  boy: { name: 'Boy', description: 'a boy about 9 in a yellow jumper, with his parents, a tall father in a grey coat and a mother in a shawl' },
} };

test('an only-a-hand shot describes the hand, not the whole person (#135)', () => {
  const plan = planShot({ shot: '1.3 — night-light dies', characters: "Sky's hand", camera: 'Close on the quilt' }, bible);
  assert.match(plan.stillPrompt, /Only Sky's hand is in the frame, no face and no body\./);
  assert.doesNotMatch(plan.stillPrompt, /braid|Exactly 1 person/);
  assert.match(planShot({ shot: '1.3 x', characters: 'Sky (hand)' }, bible).stillPrompt, /Only Sky's hand/);
});

test('a character described with their family is drawn alone unless the card names the family (#135)', () => {
  const alone = planShot({ shot: '3.5 — boy at the window', characters: 'Boy', camera: 'Medium' }, bible).stillPrompt;
  assert.match(alone, /Exactly 1 person in the frame\. Boy: a boy about 9 in a yellow jumper/);
  assert.doesNotMatch(alone, /parents|father|mother/);
  const family = planShot({ shot: '5.1 — family', characters: 'Boy and his parents', camera: 'Medium' }, bible).stillPrompt;
  assert.match(family, /parents/);
});

test('AVOID items that say what must stay become a Keep sentence, not "No ..." (#135)', () => {
  const plan = planShot({ shot: '2.4 x', characters: 'Sky', avoid: 'braid, red scarf and lantern stay exactly as in the first frame; changed braid, extra arms, same person twice' }, bible);
  assert.match(plan.stillPrompt, /Keep: braid, red scarf and lantern stay exactly as in the first frame\./);
  assert.doesNotMatch(plan.stillPrompt, /No braid|no red scarf|no lantern stay/);
  assert.match(plan.stillPrompt, /No changed braid, no extra arms, no same person twice\./);
});
