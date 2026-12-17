// The choices under Made with > Pictures and Videos: what this PC makes, Auto, and the paid makers with their price.
// One list for the page and for the option tests (tests/film-options.test.mjs), so a new choice is tested by itself.
// The lists are made each time they are read, so a price from a newer plugin list shows without a restart (#233).
import { makerProfile, priceText } from './model-profiles.mjs';

const makerOption = (kind, value, words, provider) => ({ value, provider, label: `${words} (${priceText(makerProfile(kind, value))})` });
export const MAKERS = {
  get image() {
    return [
      { value: 'local-qwen-2512', label: 'This PC: Qwen-Image 2512 (free, Apache-2.0, commercial-safe)' },
      { value: 'local-qwen', label: 'This PC: Qwen-Image 2.1 (free, personal use / R&D only — non-commercial)' },
      { value: 'auto', label: 'Auto: picks for each step, free first' },
      makerOption('image', 'fal-nano-banana-21', 'Nano Banana 2.1 on fal', 'fal'),
      makerOption('image', 'fal-nano-banana-pro', 'Nano Banana Pro on fal', 'fal'),
      makerOption('image', 'openai-image', 'OpenAI images', 'openai'),
    ];
  },
  get video() { return [{ value: 'local-wan', label: 'This PC: Wan 2.2 (free)' }, { value: 'auto', label: 'Auto: picks for each step, free first' }, makerOption('video', 'fal-wan3', 'Wan 3.0 on fal, start frame only', 'fal'), makerOption('video', 'seedance', 'Seedance on BytePlus', 'seedance'), makerOption('video', 'replicate', 'Replicate', 'replicate')]; },
};
