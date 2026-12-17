// Checks a shot plan in code, before anything is drawn. Small models and people both write shots that a picture model
// gets wrong in the same few ways. Two are fixed by themselves when the prompts are written (see readyShot in
// shot-prompt.mjs); a direction that fights the action can't be guessed, so it's only reported.
import { OVER_SHOULDER, absentThings, characterEntries, framingFor, visibleIn } from './shot-prompt.mjs';
import { isEditOnly } from './edit-only.mjs';
import { dialogueFitWarning, distanceStopWarning } from './dialogue-timing.mjs';
import { auditBoardDirecting } from './directing-rules.mjs';

const text = (...bits) => bits.map((bit) => String(bit || '')).join(' ');
const BEHIND = /\b(from behind|back view|rear view|behind (?:him|her|them)|his back to (?:the )?camera|her back to (?:the )?camera|their backs? to (?:the )?camera)\b/i;
// B13 (Sky night run): "from behind and to the side, three-quarter" shows the face's side, so it is not a camera behind them.
const SIDE_ON = /\b(three[- ]quarters?|to the side|side[- ]on|side view|profile)\b/i;
// B4: methods Studio has no ready maker for. A card that asks for one is made with the usual video maker instead.
const UNREADY = [[/\bffgo\b/i, 'FFGO']];
const NEEDS_FACE = /\b(smiles?|smiling|frowns?|tears?|crying|cries|eyes (?:meet|widen|narrow|fill|lower)|looks? (?:at|into) (?:the )?(?:camera|lens)|faces? (?:the )?camera|towards? (?:the )?camera|walks? to(?:wards?)? camera|expression|lips (?:part|tremble))\b/i;
const MOVES = (side) => new RegExp(`\\b(?:(?:walks?|runs?|moves?|steps?|crawls?|drives?|rolls?|drifts?|slides?|turns?|heads?|crosses?|goes|rides?)\\b[^.;]{0,30}\\b(?:to(?:wards?)?|toward) (?:the |frame |screen )?${side}|from (?:the )?(?:${side === 'left' ? 'right' : 'left'}) to (?:the )?${side}|${side === 'left' ? 'right' : 'left'} to ${side})\\b`, 'i');
const ENDS = (side) => new RegExp(`\\b(?:on|at|in|near) the (?:far )?${side}(?: side| edge| of (?:the )?frame)?\\b|\\bframe ${side}\\b`, 'i');
const PANS = (side) => new RegExp(`\\b(?:pans?|tracks?|trucks?|dolly|dollies|slides?) (?:slowly )?(?:to the )?${side}\\b`, 'i');

/**
 * What's wrong with a shot's plan, as [{ kind, why, fixed }]. kind: 'shoulder' (an over-the-shoulder shot with only one
 * person), 'direction' (the camera or the end position fights the action), 'absent' ("no X" wording), 'method' (it asks
 * for a method Studio does not have ready, such as FFGO). fixed means the
 * prompts already work around it, so nobody has to do anything.
 */
export function planProblems(shot, cast = []) {
  const problems = [];
  const people = visibleIn(shot, cast);
  const entries = characterEntries(shot);
  if (OVER_SHOULDER.test(shot.camera || '') && framingFor(shot, cast) !== shot.camera) {
    const who = people[0]?.name || entries[0] || 'one person';
    problems.push({ kind: 'shoulder', fixed: true, why: `Over-the-shoulder needs two people, and only ${who} is in this shot, so the model would invent a second one. It is framed as a medium close-up instead.` });
  }
  const action = text(shot.action, shot.videoPrompt);
  if (BEHIND.test(shot.camera || '') && !SIDE_ON.test(shot.camera || '') && NEEDS_FACE.test(text(action, shot.firstFrame, shot.lastFrame))) {
    problems.push({ kind: 'direction', fixed: false, why: 'The camera is behind them, but the action needs their face. Move the camera in front, or take the face out of the action.' });
  }
  for (const [side, other] of [['left', 'right'], ['right', 'left']]) {
    if (MOVES(side).test(action) && ENDS(other).test(shot.lastFrame || '') && !ENDS(side).test(shot.lastFrame || '')) {
      problems.push({ kind: 'direction', fixed: false, why: `The action moves to the ${side}, but the last frame ends on the ${other}. Make them agree.` });
    }
    if (MOVES(side).test(action) && PANS(other).test(shot.cameraMove || '')) {
      problems.push({ kind: 'direction', fixed: false, why: `They move to the ${side} while the camera moves ${other}, so they leave the frame. Move the camera with them, or keep it still.` });
    }
  }
  const asked = text(shot.action, shot.videoPrompt, shot.stillPrompt, shot.brief, shot.camera, shot.cameraMove);
  for (const [pattern, method] of UNREADY) {
    if (pattern.test(asked)) problems.push({ kind: 'method', fixed: false, why: `This shot asks for ${method}, which Studio does not have ready yet. It will be made with the usual video maker. Take ${method} out of the plan, or make this shot outside Studio.` });
  }
  const absent = [...new Set(['action', 'firstFrame', 'lastFrame', 'stillPrompt', 'videoPrompt'].flatMap((key) => absentThings(shot[key])))];
  if (absent.length) {
    problems.push({ kind: 'absent', fixed: true, why: `The plan says "no ${absent.slice(0, 3).join('", "no ')}". Picture models draw what they read, so these words are left out of the prompts, and the frame check looks for them instead.` });
  }
  const dlg = dialogueFitWarning(shot, Number(shot.duration) || 5);
  if (dlg) problems.push({ kind: 'dialogue', fixed: false, why: dlg.words });
  const dist = distanceStopWarning(action);
  if (dist) problems.push({ kind: 'distance', fixed: false, why: dist.words });
  return problems;
}

/** Every shot with a problem, for the re-make list and for Claude Code: [{ id, number, problems }]. */
export function filmPlanProblems(board) {
  return (board.shots || []).filter((s) => !isEditOnly(s)).map((shot) => ({ id: shot.id, number: shot.number, problems: planProblems(shot, board.cast) })).filter((row) => row.problems.length);
}

/**
 * Pre-flight summary across all non-edit-only shots on a board:
 * separates deterministic blockers (`errors`, severity: 'error') from non-blocking craft notes (`warnings`, severity: 'warn').
 */
export function filmPlanSummary(board = {}) {
  const shots = Array.isArray(board?.shots) ? board.shots : [];
  const cast = Array.isArray(board?.cast) ? board.cast : [];
  const castNames = new Set(cast.map((c) => String(c?.name || '').trim().toLowerCase()).filter(Boolean));
  const checkSpeakers = cast.length > 0;
  const errors = [];
  const warnings = [];

  for (const shot of shots) {
    if (!shot || isEditOnly(shot)) continue;
    const id = shot.id ?? shot.number ?? '';
    const number = shot.number ?? shot.id ?? '';
    const title = String(shot.title || '');

    for (const p of planProblems(shot, cast)) {
      const entry = {
        id,
        number,
        title,
        kind: p.kind,
        severity: p.kind === 'direction' ? 'error' : 'warn',
        fixed: !!p.fixed,
        why: p.why,
      };
      if (entry.severity === 'error') errors.push(entry);
      else warnings.push(entry);
    }

    if (checkSpeakers && Array.isArray(shot.lines)) {
      const seenSpeakers = new Set();
      for (const line of shot.lines) {
        const speaker = String(line?.speaker || '').trim();
        if (!speaker) continue;
        const key = speaker.toLowerCase();
        if (castNames.has(key) || seenSpeakers.has(key)) continue;
        seenSpeakers.add(key);
        errors.push({
          id,
          number,
          title,
          kind: 'missingSpeaker',
          severity: 'error',
          fixed: false,
          why: `Speaker "${speaker}" is not in Cast yet. Add them to Characters or fix the speaker name.`,
        });
      }
    }
  }

  return {
    errors,
    warnings,
    errorCount: errors.length,
    warningCount: warnings.length,
    readyToRender: errors.length === 0,
  };
}

/** Advisory directing craft notes across scene shots (180-degree line, light continuity, shot-size contrast, motivated camera). */
export function filmDirectingNotes(board = {}, options = {}) {
  return auditBoardDirecting(board, options);
}

/** The things the frame check should look for: the plan's own neverShow, and anything it said "no" to. */
export function thingsToAvoid(shot) {
  const listed = String(shot.neverShow || '').split(/\s*(?:,|;|\bor\b|\band\b)\s*/i).map((bit) => bit.replace(/^(?:no|any|an?|the)\s+/i, '').replace(/[.\s]+$/, '').trim());
  const said = ['action', 'firstFrame', 'lastFrame', 'stillPrompt', 'videoPrompt'].flatMap((key) => absentThings(shot[key]));
  // Text and logos are checked by every frame check already. People are counted.
  return [...new Set([...listed, ...said].map((bit) => bit.toLowerCase()).filter((bit) => bit && bit.length < 40 && !/\b(text|logos?|people|persons?|person|anyone|anybody|faces?)\b/.test(bit)))].slice(0, 3);
}
