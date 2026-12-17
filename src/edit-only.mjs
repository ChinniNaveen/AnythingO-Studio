// B5 (Sky night run): titles, black frames, freeze frames and captions are made in the edit, not drawn. Such a shot keeps
// its number and place on the board, but nothing draws, renders, checks or joins it. It is marked with Edit only (the shot
// drawer, or set_shot's edit_only), or, in older films, with a note that starts "NO RENDER".

/** True when a shot is made in the edit and must never be drawn or rendered. */
// A shot marked CUT (taken out of the story, 16 Nov 2026) is treated the same way: kept on the board, never made or joined.
export const isCut = (shot) => shot?.mark === 'CUT';
export const isEditOnly = (shot) => !!shot?.editOnly || /^NO RENDER/.test(shot?.note || '') || isCut(shot);
