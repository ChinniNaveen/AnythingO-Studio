// Film assets in 3D Studio: the film's cast and sets, so any 3D scene (from the story or a new one) can pull them in,
// and characters stay linked to the film by their cast key.

const isGlb = value => typeof value === 'string' && /\.glb$/i.test(value);

/** One 3D character from a film cast member, carrying the cast key that links it back to Films. */
export function characterFromCast(actor) {
  return { castKey: String(actor.castKey || actor.key || actor.name || '').slice(0, 120), name: String(actor.name || '').slice(0, 80),
    details: actor.details ?? actor.description ?? '', reference: actor.reference ?? actor.image ?? '',
    ...(isGlb(actor.model) ? { model: actor.model, ...(actor.animation ? { animation: actor.animation } : {}) } : {}) };
}

/** The film's cast and sets as 3D Studio can add them. Models outside the film folder are left out by `keepModel`. */
export function filmAssetList(board, keepModel = file => file) {
  const model = file => (isGlb(file) && keepModel(file)) || '';
  return {
    filmName: board.name || '',
    cast: (board.cast || []).filter(actor => actor?.name).map(actor => characterFromCast({ ...actor, model: model(actor.model) })),
    sets: (board.sets || []).filter(set => set?.name).map(set => ({ key: set.key || set.name, name: set.name,
      reference: set.image || '', description: set.description || '', model: model(set.model) })),
  };
}

const FILM_FIELDS = ['name', 'details', 'reference', 'model', 'animation'];

/** Brings linked characters up to date with the film. 3D-only edits and unlinked characters are kept; nothing is renumbered. */
export function refreshCharacters(characters, cast) {
  const updated = [];
  const next = characters.map(character => {
    // Scenes saved before cast keys existed are linked once by name.
    const actor = character.castKey ? cast.find(item => item.castKey === character.castKey)
      : cast.find(item => item.name.toLowerCase() === String(character.name || '').trim().toLowerCase());
    if (!actor) return character;
    if (!character.castKey) character = { ...character, castKey: actor.castKey };
    const changed = FILM_FIELDS.filter(field => actor[field] && actor[field] !== character[field]);
    if (!changed.length) { if (!characters.includes(character)) updated.push(actor.name); return character; }
    updated.push(actor.name);
    return { ...character, ...Object.fromEntries(changed.map(field => [field, actor[field]])) };
  });
  return { characters: next, updated };
}
