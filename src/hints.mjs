// Grey hints shown inside empty boxes (placeholders), so a box never has to be cleared before typing.
const STEP_HINTS = {
  image: 'Describe the picture: who, where, light and mood. e.g. a boy on a rainy rooftop at night, neon glow',
  video: 'Describe the movement: what happens and how the camera moves. e.g. she turns to the window, slow push-in',
  upscale: 'Anything to keep or fix while sharpening. e.g. keep faces natural',
  audio: 'What should be heard: the words, voice or sound. e.g. soft rain and distant thunder',
  script: 'What to write. e.g. a 30 second scene where a girl finds an old letter',
  input: 'Your idea in a sentence or two',
  screen: 'The question to ask before the run',
  review: 'What to check before approving',
  output: 'Where or how to save the result',
  game: 'Describe the game: goal, player, look',
  custom: 'What this step does, in plain words',
  agent: 'The goal this AI agent works toward',
};

export function stepHint(stepType) { return STEP_HINTS[stepType] || 'What should this step do?'; }

const FIELD_HINTS = [
  [/picture|image|photo/i, 'Choose or drop a picture'],
  [/prompt|describe|description|idea|change|what/i, 'Describe what you want to see: who, where, light, mood'],
  [/name|title/i, 'A short name'],
  [/size|resolution/i, 'e.g. 1280x720'],
  [/seconds|length|duration/i, 'e.g. 5'],
];

/** The hint for a question field: its own `hint` if set, else one from its name or label. */
export function fieldHint(field) {
  if (field?.hint) return field.hint;
  if (field?.type === 'number') return 'A number';
  const text = `${field?.name || ''} ${field?.label || ''}`;
  return FIELD_HINTS.find(([re]) => re.test(text))?.[1] || (field?.type === 'number' ? 'A number' : 'Type here');
}
