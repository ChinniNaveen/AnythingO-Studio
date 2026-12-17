// Ready-made flows in the Templates gallery, for every user. Most run offline using Demo steps. A user's own film flows
// live in their project, not here (The Last Light's moved out in 0.6.96).
import starter from '../examples/starter.flow.json';
import story from '../examples/story-to-pictures.flow.json';
import choose from '../examples/ask-and-choose.flow.json';
import film from '../examples/ai-film-production.flow.json';
import filmmaker from '../examples/filmmaker-standard.flow.json';
import video from '../examples/script-to-video.flow.json';
import filmScene from '../examples/film-scene.flow.json';
import agentLogline from '../examples/ai-agent-logline.flow.json';
import picture from '../examples/local-picture.flow.json';
import speech from '../examples/text-to-speech.flow.json';
import askAi from '../examples/ask-local-ai.flow.json';
import ideaShots from '../examples/idea-to-shots.flow.json';
import game from '../examples/idea-to-game.flow.json';
import short from '../examples/idea-to-short.flow.json';
import { matchesQuery } from './search.mjs';

// Gallery sections, in display order.
export const EXAMPLE_GROUPS = ['Make a film', 'Shorts & social', 'Voice & sound', 'Pictures', 'Text & AI', 'AI agents', 'Games', 'Learn the basics'];

export const EXAMPLES = [
  { key: 'film-scene', group: 'Make a film', icon: '🎬', label: 'Film scene — shot cards to rough cut (automatic checks)',
    blurb: 'Stills, video takes and a rough cut for one scene, checked automatically against your shot cards.', flow: filmScene },
  { key: 'filmmaker', group: 'Make a film', icon: '🗂️', label: 'Filmmaker — production & languages',
    blurb: 'Plan story, shots, sound and language versions in one guided checklist.', flow: filmmaker },
  { key: 'film', group: 'Make a film', icon: '🧭', label: 'AI film production (guided)',
    blurb: 'A guided walk-through of the full AI film process.', flow: film },
  { key: 'idea-to-shots', group: 'Make a film', icon: '📝', label: 'Idea to shots',
    blurb: 'Type a story idea. A free AI on your PC writes a plan, character and place prompts, then a shot list with picture and video prompts.', flow: ideaShots },
  { key: 'idea-to-short', group: 'Shorts & social', icon: '⚡', label: 'Idea to YouTube Short (drawn in code)',
    blurb: 'Type an idea. Claude (or another writer) makes a 30 s Short drawn in code with its own sound, rendered on this PC with no graphics card.', flow: short },
  { key: 'agent-logline', group: 'AI agents', icon: '🤖', label: 'AI agent — logline writer (local)',
    blurb: 'An agent asks your mood, looks up the character with a tool step, then writes a logline. Runs free on this PC with Ollama.', flow: agentLogline },
  { key: 'speech', group: 'Voice & sound', icon: '🗣️', label: 'Text to speech',
    blurb: 'Type a line and hear it spoken. Pick Sarvam for real English or Indian-language voices.', flow: speech },
  { key: 'picture', group: 'Pictures', icon: '🖼️', label: 'Prompt to picture',
    blurb: 'Describe a picture, make it, approve it. Pick ComfyUI, Replicate or OpenAI for real images.', flow: picture },
  { key: 'ask-ai', group: 'Text & AI', icon: '✍️', label: 'Ask a local AI',
    blurb: 'Summarise or rewrite text with the free AI on this PC (Ollama), or GPT, Claude or Gemini.', flow: askAi },
  { key: 'game', group: 'Games', icon: '🎮', label: 'Idea to mini game',
    blurb: 'Describe a tiny game and play it in the preview. Runs offline.', flow: game },
  { key: 'starter', group: 'Learn the basics', icon: '💡', label: 'Idea to approved brief',
    blurb: 'The smallest useful flow: an idea, a brief and your approval. Runs offline.', flow: starter },
  { key: 'choose', group: 'Learn the basics', icon: '🔀', label: 'Ask and choose (Screen + Decision)',
    blurb: 'Ask a question on a screen and take a different path for each answer.', flow: choose },
  { key: 'story', group: 'Learn the basics', icon: '🔁', label: 'Story to pictures (Loop)',
    blurb: 'Repeat the same steps for every item in a list.', flow: story },
];

// The Quick start menu: one starter per kind of work, simplest first.
export const QUICK_STARTS = [
  { key: 'film-scene', hint: 'Shot cards to a rough cut', kind: 'Film & video', icon: '🎬' },
  { key: 'speech', hint: 'Type a line, hear it', kind: 'Voice & sound', icon: '🗣️' },
  { key: 'picture', hint: 'Describe it, make it', kind: 'Pictures', icon: '🖼️' },
  { key: 'ask-ai', hint: 'Summarise or rewrite text', kind: 'Text & AI', icon: '✍️' },
  { key: 'agent-logline', hint: 'Give it a goal and tools', kind: 'AI agent', icon: '🤖' },
  { key: 'choose', hint: 'Ask, then take a path', kind: 'Questions & decisions', icon: '🔀' },
  { key: 'story', hint: 'Same steps for each item', kind: 'Repeat for a list', icon: '🔁' },
  { key: 'game', hint: 'Play a tiny game', kind: 'Games', icon: '🎮' },
  { key: 'starter', hint: 'Idea to approved brief', kind: 'The basics', icon: '💡' },
].map((quick) => ({ ...quick, example: EXAMPLES.find((example) => example.key === quick.key) }));

/** Templates whose label, description or section contains every word of the query. */
export function searchExamples(query, examples = EXAMPLES) {
  return examples.filter((example) => matchesQuery(`${example.label} ${example.blurb} ${example.group}`, query));
}
