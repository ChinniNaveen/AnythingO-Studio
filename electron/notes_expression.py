"""AnythingO Studio: player-like timing and loudness for a song.json, with music-skill's own musiclib.expression.

Run by Studio with the setup's Python (python -B -E -s notes_expression.py --skill ... --input ... --output ...).
Reads one song.json as JSON data, adds what a player does on top of the written notes (a timing line per part, a
slowly wandering loudness, phrase arches, chord notes not struck exactly together, swells inside held chords: see
music-skill's references/performance-and-mix.md, "Player-like deviation"), and writes a new song.json. The same seed
gives the same result. Nothing in the song is run.
"""
import argparse
import json
import sys
from pathlib import Path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--skill', type=Path, required=True)
    ap.add_argument('--input', type=Path, required=True)
    ap.add_argument('--output', type=Path, required=True)
    ap.add_argument('--seed', type=int, default=1)
    args = ap.parse_args()
    sys.path.insert(0, str((args.skill / 'scripts').resolve()))
    from musiclib import expression

    if args.input.stat().st_size > 8 * 1024 * 1024:
        raise ValueError('The song is larger than 8 MB.')
    song = json.loads(args.input.read_text(encoding='utf-8'))
    for t in song.get('tracks', []):
        if not isinstance(t, dict) or not isinstance(t.get('notes'), list):
            continue
        perf = t.setdefault('performance', {})
        notes = perf.setdefault('notes', {})
        for n in t['notes']:
            if isinstance(n, dict) and 'id' in n:
                e = notes.setdefault(n['id'], {})
                e.setdefault('velocity', 80)
    report = expression.apply(song, None, args.seed, drift='time')
    args.output.write_text(json.dumps(song, indent=1), encoding='utf-8')
    print(json.dumps({'parts': len(report or {})}))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'ERROR: {error}', file=sys.stderr)
        sys.exit(2)
