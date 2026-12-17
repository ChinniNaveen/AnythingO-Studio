// #256: studio_status said only the film run's line, so pictures being made, one shot being made or a night run in its
// pauses showed nothing, and an agent thought Studio was idle. runNow says what is running: which step, which shot,
// and since when.

const iso = (ms) => (ms ? new Date(ms).toISOString() : '');
const minutes = (ms, now) => (ms ? Math.max(0, Math.round((now - ms) / 60000)) : 0);

/** "Shot 1.2: making the video (3 of 8)" -> { shot: '1.2', step: 'making the video', of: '3 of 8' }. */
export function stepOf(text = '') {
  const m = /^Shot ([^:]+): (.+?)(?: \((\d+ of \d+)\))?$/.exec(String(text));
  return m ? { shot: m[1], step: m[2], ...(m[3] ? { of: m[3] } : {}) } : null;
}

/** 'cast:Sky' -> 'the character picture of Sky'; 'place:Room' -> 'the place picture of Room'. */
const pictureOf = (making = '') => { const [kind, ...rest] = String(making).split(':'); const name = rest.join(':'); return kind === 'cast' ? `the character picture of ${name}` : kind === 'place' ? `the place picture of ${name}` : name || making; };

/**
 * What Studio is making now, or null. get(key) reads the run states; since(key) gives { started, changed } in ms;
 * finishing is { text, at } while the film is being exported. Returns { what, doing, step?, shot?, of?, percent?, since, step_since?, minutes }.
 */
export function runNow({ get, since = () => ({}), finishing = null, now = Date.now() }) {
  const out = (what, key, doing, extra = {}) => {
    const { started = 0, changed = 0 } = since(key) || {};
    return { what, doing, ...extra, since: iso(started), ...(extra.step && changed && changed !== started ? { step_since: iso(changed) } : {}), minutes: minutes(started, now) };
  };
  const film = get('film') || '';
  const live = get('picturesLive');
  const shotPercents = get('shotPercent') || {};
  const stepExtra = (text = '') => {
    const info = stepOf(text);
    const base = info ? { ...info } : {};
    if (live?.making) {
      return {
        ...base,
        step: base.step || `making ${pictureOf(live.making)}`,
        percent: Math.round(live.percent || 0),
        ...(typeof live.overall === 'number' ? { overall: Math.round(live.overall) } : {}),
      };
    }
    const rawPct = info?.shot && typeof shotPercents[info.shot] === 'number'
      ? shotPercents[info.shot]
      : Object.values(shotPercents).filter((v) => typeof v === 'number').pop();
    if (typeof rawPct === 'number' && !/^paused/i.test(text)) {
      return { ...base, percent: Math.round(rawPct) };
    }
    return base;
  };
  if (get('nightRunning')) return out('overnight run', 'nightRunning', film || 'running', stepExtra(film));
  if (film) return out('film run', 'film', film, stepExtra(film));
  if (get('pictures')) {
    const live = get('picturesLive');
    return out('character and place pictures', 'pictures', get('pictures'), live?.making ? { step: `making ${pictureOf(live.making)}`, percent: Math.round(live.percent || 0) } : {});
  }
  const shots = Object.entries(get('shots') || {});
  if (shots.length) {
    const [id, text] = shots[0];
    const percent = get('shotPercent')?.[id];
    return out(shots.length === 1 ? 'one shot' : `${shots.length} shots`, 'shots', String(text), { shot: id, step: String(text), ...(typeof percent === 'number' ? { percent: Math.round(percent) } : {}) });
  }
  if (finishing?.text) return { what: 'finishing the film', doing: finishing.text, since: iso(finishing.at), minutes: minutes(finishing.at, now) };
  return null;
}
