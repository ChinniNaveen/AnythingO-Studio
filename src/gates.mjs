// Automatic quality gates. A local vision model answers fixed questions about a still or video frames;
// the scoring here is plain arithmetic so it can be tested without a model.

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const FUTURE = /\b(following|next|later) shot\b|\bin the next\b|\bloses it\b/i;

/** Short, name-free descriptions the vision model can check ("Arjun" means nothing to it). */
export function describeFor(text, cast) {
  let out = clean(text);
  for (const person of cast) {
    const short = person.short || clean(person.description).split(',').slice(0, 3).join(',');
    out = out.replace(new RegExp(`\\b${person.name}('s)?\\b`, 'gi'), (_, s) => `the ${short}${s ? "'s" : ''}`);
  }
  return out;
}

/** Yes/no questions for gate 1, built from the shot plan: who is in frame and what they must hold or wear. */
export function stillChecks(plan, cast = []) {
  const checks = cast.filter((p) => p.count).map((p) => `There ${p.count > 1 ? `are ${p.count} people who look like` : 'is a person who looks like'}: ${p.short || p.description}.`);
  for (const line of clean(plan.continuity).split(/(?<=\.)\s+/)) {
    if (line && !FUTURE.test(line)) checks.push(describeFor(line, cast));
  }
  return checks;
}

const expectedPeople = (cast) => cast.reduce((sum, p) => sum + (p.count || 0), 0);

/**
 * Scores a vision answer for a still, 0-100.
 * answer: { people_count, answers: [bool per check], avoid_seen: [string], location_ok, quality 0-10 }
 */
export function scoreStill(answer, { checks = [], cast = [], avoid = [] } = {}) {
  const reasons = [];
  let score = 0;
  const want = expectedPeople(cast);
  const got = Number(answer?.people_count);
  const off = Number.isFinite(got) ? Math.abs(got - want) : 9;
  score += off === 0 ? 30 : off === 1 ? 12 : 0;
  if (off) reasons.push(`${Number.isFinite(got) ? got : '?'} people, expected ${want}`);
  const answers = Array.isArray(answer?.answers) ? answer.answers : [];
  if (checks.length) {
    const passed = checks.filter((_, i) => answers[i] === true).length;
    score += Math.round((40 * passed) / checks.length);
    checks.forEach((check, i) => { if (answers[i] !== true) reasons.push(`not seen: ${check}`); });
  } else score += 40;
  if (answer?.location_ok !== false) score += 10; else reasons.push('location does not match');
  const quality = Math.max(0, Math.min(10, Number(answer?.quality) || 0));
  score += quality * 2;
  if (quality < 5) reasons.push(`low image quality (${quality}/10)`);
  const seen = (Array.isArray(answer?.avoid_seen) ? answer.avoid_seen : []).map(clean).filter(Boolean)
    .filter((item) => avoid.some((a) => item.toLowerCase().includes(a.toLowerCase()) || a.toLowerCase().includes(item.toLowerCase())));
  score -= 15 * seen.length;
  if (seen.length) reasons.push(`shows: ${seen.join(', ')}`);
  // People the card does not list are the most visible continuity error: two or more extra is a hard fail.
  const extra = Number.isFinite(got) ? got - want : 0;
  if (extra >= 2) { score = Math.min(score, EXTRA_PEOPLE_CAP); reasons.push(`FAIL: ${extra} people more than the card lists`); }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

/** Score ceiling when a picture shows two or more people the card does not list (below any sensible min_score). */
export const EXTRA_PEOPLE_CAP = 35;

/**
 * Scores a rendered take from answers about its first, middle and last frames, 0-100.
 * frames: [{ people_count, distorted, quality, end_ok? }]
 */
export function scoreTake(frames, { cast = [], hasEnd = false } = {}) {
  const reasons = [];
  if (!frames.length) return { score: 0, reasons: ['no frames checked'] };
  const want = expectedPeople(cast);
  let score = 0;
  frames.forEach((frame, i) => {
    const label = ['start', 'middle', 'end'][i] ?? `frame ${i + 1}`;
    const got = Number(frame?.people_count);
    const off = Number.isFinite(got) ? Math.abs(got - want) : 9;
    score += (off === 0 ? 15 : off === 1 ? 6 : 0) / frames.length * 3;
    if (off) reasons.push(`${label}: ${Number.isFinite(got) ? got : '?'} people, expected ${want}`);
    if (frame?.distorted === true) { score -= 20; reasons.push(`${label}: melted or distorted bodies`); }
    score += (Math.max(0, Math.min(10, Number(frame?.quality) || 0)) * 3.5) / frames.length;
  });
  const last = frames.at(-1);
  if (hasEnd) {
    if (last?.end_ok === true) score += 20; else reasons.push('end pose not reached');
  } else score += 20;
  const extra = Math.max(...frames.map((frame) => (Number.isFinite(Number(frame?.people_count)) ? Number(frame.people_count) - want : 0)));
  if (extra >= 2) { score = Math.min(score, EXTRA_PEOPLE_CAP); reasons.push(`FAIL: ${extra} people more than the card lists`); }
  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons };
}

/** Picks the highest score; passes when it reaches minScore. */
export function pickBest(results, minScore = 60) {
  const ranked = results.map((r, i) => ({ ...r, index: i })).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  return { best: best ?? null, pass: !!best && best.score >= minScore, ranked };
}

/**
 * JSON schema for check 1 (Ollama structured output). Every statement gets its own named yes/no field:
 * small vision models confuse long lists, and echo a list of "things to avoid" back as if they were all visible.
 */
export function stillSchema(checks, avoid) {
  const properties = { people_count: { type: 'integer' }, location_ok: { type: 'boolean' }, quality: { type: 'integer' } };
  checks.forEach((_, i) => { properties[`check_${i + 1}`] = { type: 'boolean' }; });
  avoid.forEach((_, i) => { properties[`avoid_${i + 1}`] = { type: 'boolean' }; });
  return { type: 'object', properties, required: Object.keys(properties) };
}

/** Turns the per-field answer into the { answers, avoid_seen } shape scoreStill reads. */
export function readStillAnswer(raw, checks, avoid) {
  return { people_count: raw?.people_count, location_ok: raw?.location_ok, quality: raw?.quality,
    answers: checks.map((_, i) => raw?.[`check_${i + 1}`]),
    avoid_seen: avoid.filter((_, i) => raw?.[`avoid_${i + 1}`] === true) };
}
export const FRAME_SCHEMA = {
  type: 'object',
  properties: { people_count: { type: 'integer' }, distorted: { type: 'boolean' }, quality: { type: 'integer' }, end_ok: { type: 'boolean' } },
  required: ['people_count', 'distorted', 'quality', 'end_ok'],
};

export function stillQuestion({ checks, avoid, location }) {
  return `You check a film still. Look carefully at the image and answer each field in JSON. Answer false when you are not sure.
people_count: the number of human figures you can see, including small ones in the background.
${checks.map((c, i) => `check_${i + 1}: true if this is true in the image: ${c}`).join('\n')}
${avoid.map((a, i) => `avoid_${i + 1}: true ONLY if the image clearly contains ${a}; otherwise false.`).join('\n')}
location_ok: true if the place is: ${location || 'any place'}.
quality: 0 to 10. Low if faces, hands or bodies are deformed, blurred or melted, or if it looks like a drawing.`;
}

export function frameQuestion({ endState }) {
  return `You check frames from an AI video for errors. Answer in JSON.
people_count: how many people are visible.
distorted: true if any face, hand or body looks melted, merged, stretched or deformed.
quality: 0-10 overall image quality.
end_ok: true if the frame shows: ${endState || 'anything'}.`;
}
