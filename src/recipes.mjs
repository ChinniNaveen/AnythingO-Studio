// Starter recipes: a kind of film with rules the writer must follow, and stops a person must pass before the slow part.
// The rules go to the writer as they are. The stops are checked by the Storyboard's buttons and by the plugin, and only a
// person can pass one, from the Storyboard. The plugin has no tool for it, on purpose.
export const STOPS = {
  shotList: { label: 'Shot list', ask: 'Read the shot list, then approve it. Frames are made after this.' },
  stills: { label: 'Stills', ask: 'Look at every frame, then approve them. Videos and the overnight run start after this.' },
};

export const RECIPES = [
  { id: 'short-drama', name: 'Short drama', minutes: 3, style: 'Photoreal live-action film, natural colour', hint: 'Two people, one place, one thing that changes between them.',
    rules: ['Keep it to two or three people and one or two places.', 'Do not invent a person, place or object the idea does not need.', 'Every scene changes something between the people in it.'], stops: ['shotList', 'stills'] },
  { id: 'product-ad', name: 'Product ad', minutes: 1, style: 'Photoreal live-action film, natural colour', hint: 'Say what the product is, who it is for, and the one thing to remember.',
    rules: ['Do not invent logos, brand names, slogans, prices or any text on screen.', 'Do not claim anything about the product that the idea does not say.', 'Show the product clearly in the first and last shots.'], stops: ['shotList', 'stills'] },
  // The public demo: story in, film out. finish: the overnight run also makes the music, the film and a vertical cut.
  { id: 'showcase', name: 'Showcase short', minutes: 1, style: 'Photoreal live-action film, natural colour, moody light', hint: 'A short original story of 60 to 90 seconds: one or two people, two places, quiet acting, a few lines, one turn and a final image.', finish: true,
    rules: ['The film runs 60 to 90 seconds: about 12 to 18 shots of 5 seconds.', 'One or two people and exactly two places. Do not invent anyone or anything else the idea does not need.', 'Quiet acting only: looking, turning, small hand movements, walking slowly. No running, fighting, falling, crowds or fast camera moves.', 'A little dialogue: at most six short lines in the whole film.', 'One emotional turn, and a clear final image to end on.', 'Keep the people near the centre of the frame, because a vertical cut is made for Shorts.'], stops: ['shotList', 'stills'] },
  { id: 'shorts-loop', name: 'Shorts loop', minutes: 1, style: 'Photoreal live-action film, natural colour', hint: 'One small action that can repeat. Frames are 16:9 for now, so crop them for Shorts in the edit.',
    rules: ['One person or thing, one place, one small action.', 'The last shot ends in the same position as the first shot begins, so the clip can loop.', 'Keep the subject in the centre of the frame, because it will be cropped to vertical.'], stops: ['stills'] },
];

export const recipeOf = (id) => RECIPES.find((r) => r.id === id) || null;

/** The writer's instructions with the recipe's rules added. */
export function addRules(messages, id) {
  const recipe = recipeOf(id);
  if (!recipe) return messages;
  const rules = `\nThis film is a ${recipe.name.toLowerCase()}. These rules come before any other:\n${recipe.rules.map((rule) => `- ${rule}`).join('\n')}`;
  return messages.map((message, i) => (i === 0 ? { ...message, content: `${message.content}${rules}` } : message));
}

/** Stops the film hasn't passed yet. */
export function stopsLeft(board) {
  const recipe = recipeOf(board?.recipe);
  return (recipe?.stops || []).filter((stop) => !board.approvals?.[stop]);
}

/** What holds up a job: 'frames', 'videos' or 'overnight'. Empty means carry on. */
export function stopBefore(board, job) {
  const left = stopsLeft(board);
  const needed = job === 'frames' ? left.filter((stop) => stop === 'shotList') : left;
  return needed[0] ? `${STOPS[needed[0]].label} needs your approval first. ${STOPS[needed[0]].ask}` : '';
}
