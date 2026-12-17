// The re-make list: every shot that should be made again, each with its reason, and one button for all of them.
// A shot gets here when its frames fail the picture check too often, when its video still fails its check after the
// re-makes, or when Claude Code puts it there with a reason. Shots marked Redo have their own filter.
import { isEditOnly } from './edit-only.mjs';

const isTextCard = (shot) => isEditOnly(shot);

/** [{ id, number, what: 'frames' | 'video', frame, why, from }] in film order. */
export function remakeItems(board) {
  const items = [];
  for (const shot of board.shots || []) {
    if (isTextCard(shot)) continue;
    // Redo marks stay under the Redo filter: in older films the note holds the card's old prompt, not a reason.
    if (shot.remake) items.push({ id: shot.id, number: shot.number, what: shot.remake.what, frame: shot.remake.frame || 1, why: shot.remake.why || 'Marked to make again.', from: shot.remake.from || '' });
  }
  return items;
}

const framesOf = (shot) => [shot.start, ...(shot.between || []), shot.end].filter(Boolean);

/**
 * The changes to the film's details that set one item up to be made again. Frames: the bad frame and every frame after
 * it come off (they were drawn from it), its check count starts again, and the old video waits to be replaced. Video:
 * the shot stays on the list for its video, which the run then makes again and takes off the list.
 */
export function remakeChanges(item, shot) {
  const changes = [];
  if (item.what === 'frames') {
    const count = framesOf(shot).length;
    // A Redo mark on a shot with frames re-makes them all. A failed check re-makes from the bad frame on.
    const from = item.from === 'mark' ? 1 : Math.max(1, Math.min(item.frame || 1, count || 1));
    for (let n = count; n >= from; n -= 1) changes.push({ shotFrame: { id: shot.id, kind: `frame${n}`, file: '' } });
    changes.push({ frameCheck: { id: shot.id, reset: true } });
    if (shot.frameWarning) changes.push({ frameWarning: { id: shot.id, why: '' } }); // #257: a re-make may draw the end frame again
    changes.push(shot.picked ? { remake: { id: shot.id, what: 'video', why: 'New frames, so a new video.', from: 'remake' } } : { remake: { id: shot.id, clear: true } });
  } else if (!shot.remake) changes.push({ remake: { id: shot.id, what: 'video', why: item.why, from: item.from || 'mark' } });
  return changes;
}
