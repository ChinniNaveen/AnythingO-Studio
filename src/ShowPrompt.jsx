// #287: Show prompt on a shot's card. The exact words and pictures the video model gets, built by the same functions as the
// run (src/prompt-builder.mjs), so what is shown is what is sent. Missing details that make a bad clip are said above it.
import { h3PromptFor, shotPromptWarnings } from './prompt-builder.mjs';
import { MAX_LOCAL_PICTURES } from './local-reference-video.mjs';
import { placePicture, sheetPrompt, sheetRefs } from './shot-model.mjs';
import { shotPrompts, withoutSound } from './shot-prompt.mjs';

const name = (file) => String(file || '').split(/[\\/]/).pop();

/** What the card shows: { model, pictures: [{ file, role }], text, warnings }. Pure, for the card and the tests. */
export function promptPreview(shot, board = {}, pick = {}) {
  const scene = (board.scenes || []).find((s) => String(s.scene) === String(shot.scene)) || {};
  const setting = scene.setting || {};
  const cast = board.cast || [];
  const warnings = shotPromptWarnings(shot, { setting, cast });
  if (pick.model === 'h3') {
    const { pictures, roles } = sheetRefs(shot, { cast, plate: pick.fromPicture ? shot.start : placePicture(shot, scene), fromPicture: !!pick.fromPicture, outfits: setting.outfits });
    let text = '';
    try { text = sheetPrompt({ prompt: h3PromptFor(shot, board, scene, { fromPicture: !!pick.fromPicture }), roles }); } catch (e) { text = e.message; }
    return { model: 'MiniMax H3', pictures: pictures.map((file, i) => ({ file, role: roles[i] })), text, warnings };
  }
  // Wan makes no sound, so only the picture words go to it, and only the warnings about what it can show.
  const text = withoutSound(shotPrompts(shot, { look: scene.sceneLook || '', setting, cast, objects: board.objects || [] }).video);
  return { model: 'Wan 2.2', pictures: [shot.start, shot.end].filter(Boolean).map((file, i) => ({ file, role: i ? 'the end frame' : 'the start frame' })), text, warnings: warnings.filter((w) => w.key !== 'sound') };
}

export default function ShowPrompt({ shot, board, pick }) {
  const { model, pictures, text, warnings } = promptPreview(shot, board, pick);
  return <div className="show-prompt">
    {warnings.length > 0 && <ul className="prompt-warnings" aria-label="Missing details">{warnings.map((w) => <li key={w.key}>{w.words}</li>)}</ul>}
    <details>
      <summary>Show prompt</summary>
      <p className="hint">What {model} is told for this shot{model === 'MiniMax H3' ? `, with ${pictures.length} of ${MAX_LOCAL_PICTURES} pictures` : ''}. The same words are saved with every clip.</p>
      {pictures.length > 0 && <ol className="show-prompt-pictures">{pictures.map((p, i) => <li key={`${p.file}-${i}`}><b>Picture {i + 1}</b> {name(p.file)}<small>{p.role}</small></li>)}</ol>}
      <pre className="show-prompt-text" tabIndex={0}>{text}</pre>
    </details>
  </div>;
}
