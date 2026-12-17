"""AnythingO Studio: one Decent Sampler instrument (.dspreset + its WAV/AIFF samples) -> one SoundFont 2 bank.

Run by Studio with music-skill's own Python (python -B -E -s dspreset_to_sf2.py --skill ... --preset ... --output ...).
Reads only: the preset file and the samples it names, which must lie inside the preset's folder or the folder above it.
The preset is XML read as data (a file with a DOCTYPE or ENTITY is refused). Writes only the one new .sf2 at --output,
with music-skill's SoundFont writer (musiclib.sf2), and prints a JSON summary on the last line.

Mapping (Decent Sampler -> SF2): loNote/hiNote -> keyRange, loVel/hiVel -> velRange, rootNote -> root key, tuning
(semitones) -> coarse/fine tune, volume (dB) -> attenuation, start/end -> trimmed sample, loopEnabled/loopStart/loopEnd
-> loop, attack/decay/sustain/release -> volume envelope. Attributes are inherited <groups> -> <group> -> <sample>.
Skipped: release-trigger samples, round robins after the first (SF2 would play them all at once), disabled groups,
samples in formats other than WAV and AIFF. Effects, UI and modulation have no SF2 equal and are left out.
"""
import argparse
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

LIMIT_BYTES = 1_500_000_000  # samples read for one bank; SF2 holds 16-bit data and FluidSynth loads it all


def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument('--skill', type=Path, required=True)
    ap.add_argument('--preset', type=Path, required=True)
    ap.add_argument('--output', type=Path, required=True)
    ap.add_argument('--name', required=True)
    return ap.parse_args()


def number(value, default=None):
    try:
        v = float(str(value).strip().lower().replace('db', ''))
        return v if math.isfinite(v) else default
    except (TypeError, ValueError):
        return default


def note(value, default=None):
    """A MIDI note from a number or a name such as C4 / F#3 (Decent Sampler takes both; C4 = 60)."""
    if value is None:
        return default
    v = number(value)
    if v is not None:
        return int(max(0, min(127, round(v))))
    m = re.fullmatch(r'\s*([A-Ga-g])([#b]?)(-?\d)\s*', str(value))
    if not m:
        return default
    pc = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}[m.group(1).lower()] + {'#': 1, 'b': -1, '': 0}[m.group(2)]
    return int(max(0, min(127, (int(m.group(3)) + 1) * 12 + pc)))


def is_true(value):
    return str(value).strip().lower() in ('true', '1', 'yes')


def main():
    args = parse_args()
    sys.path.insert(0, str((args.skill / 'scripts').resolve()))
    from musiclib import sf2, wavfile  # music-skill's own reader and writer
    import numpy as np

    preset = args.preset.resolve()
    text = preset.read_bytes()
    if len(text) > 8_000_000:
        raise ValueError('The preset file is larger than 8 MB.')
    if re.search(rb'<!(DOCTYPE|ENTITY)', text, re.I):
        raise ValueError('The preset has a DOCTYPE or ENTITY, which Studio does not read.')
    # Decent Sampler reads comments with '--' inside them (invalid XML, common in hand-made presets): drop comments first.
    root = ET.fromstring(re.sub(rb'<!--.*?-->', b'', text, flags=re.S))
    if root.tag != 'DecentSampler':
        raise ValueError('Not a Decent Sampler preset.')
    allowed = preset.parent.parent.resolve()
    groups_el = root.find('groups')
    if groups_el is None:
        raise ValueError('The preset has no <groups>.')

    def aiff(path):
        from soundbank import read_aiff  # music-skill's AIFF reader
        return read_aiff(path)

    samples, zones, notes_used, skipped, total = [], [], [], [], 0
    stored = {}
    for group in groups_el.findall('group'):
        if group.get('enabled') is not None and not is_true(group.get('enabled')):
            continue
        for s in group.findall('sample'):
            a = {**groups_el.attrib, **group.attrib, **s.attrib}
            rel = a.get('path')
            if not rel:
                continue
            if str(a.get('trigger', 'attack')).lower() != 'attack' or number(a.get('seqPosition'), 1) > 1:
                skipped.append(rel)
                continue
            file = (preset.parent / rel.replace('\\', '/')).resolve()
            if allowed not in file.parents or not file.is_file():
                skipped.append(rel)
                continue
            ext = file.suffix.lower()
            if ext not in ('.wav', '.aif', '.aiff'):
                skipped.append(rel)
                continue
            key = (str(file), a.get('start'), a.get('end'), a.get('loopStart'), a.get('loopEnd'), a.get('loopEnabled'))
            if key not in stored:
                x, info = wavfile.read(file) if ext == '.wav' else aiff(file)
                rate = int(info['rate'])
                start = int(number(a.get('start'), 0) or 0)
                end = int(number(a.get('end'), len(x)) or len(x))
                end = max(start + 1, min(len(x), end + 1 if a.get('end') else end))
                x = np.asarray(x[start:end], dtype=np.float32)
                total += x.size * 2
                if total > LIMIT_BYTES:
                    raise ValueError('This instrument is too large to turn into one bank (over 1.5 GB of samples).')
                loop = None
                if is_true(a.get('loopEnabled', 'false')) and a.get('loopStart') is not None and a.get('loopEnd') is not None:
                    ls, le = int(number(a['loopStart'], 0)) - start, int(number(a['loopEnd'], 0)) - start + 1
                    if 0 <= ls < le <= len(x) and le - ls >= 32:
                        loop = (ls, le)
                peak = float(np.abs(x).max()) if x.size else 0.0
                if peak > 0.999:
                    x = x * (0.999 / peak)
                q = np.clip(np.round(x * 32767), -32768, 32767).astype(np.int16)
                ids = []
                stem = re.sub(r'[^\w-]+', '', file.stem)[:15] or 's'
                for ch in range(min(2, q.shape[1])):
                    ids.append(len(samples))
                    samples.append({'name': f'{stem}{"LR"[ch] if q.shape[1] >= 2 else ""}', 'data': q[:, ch], 'rate': rate,
                                    'root': 60, 'correction': 0, 'loop': loop, 'type': (4 if ch == 0 else 2) if q.shape[1] >= 2 else 1})
                if len(ids) == 2:
                    samples[ids[0]]['link'], samples[ids[1]]['link'] = ids[1], ids[0]
                stored[key] = (ids, loop is not None)
            ids, looped = stored[key]
            rootkey = note(a.get('rootNote'), 60)
            lo, hi = note(a.get('loNote'), 0), note(a.get('hiNote'), 127)
            vlo, vhi = int(number(a.get('loVel'), 1) or 1), int(number(a.get('hiVel'), 127) or 127)
            lo, hi = min(lo, hi), max(lo, hi)
            vlo, vhi = max(0, min(vlo, vhi, 127)), min(127, max(vlo, vhi))
            tune = number(a.get('tuning'), 0) or 0
            coarse = int(math.trunc(tune))
            fine = int(round((tune - coarse) * 100))
            volume = number(a.get('volume'), 0) or 0
            gens = {43: (lo, hi), 44: (vlo, vhi), 58: rootkey, 54: 1 if looped else 0}
            if coarse:
                gens[51] = coarse
            if fine:
                gens[52] = fine
            if volume < 0:
                gens[48] = min(1440, int(round(-volume * 10 / sf2.EMU_ATTENUATION)))
            for name, gen in (('attack', 34), ('decay', 36), ('release', 38)):
                v = number(a.get(name))
                if v is not None and v > 0:
                    gens[gen] = sf2.timecents(v)
            sus = number(a.get('sustain'))
            if sus is not None and 0 <= sus < 1:
                gens[37] = 1440 if sus <= 0 else min(1440, int(round(-200 * math.log10(sus))))
            for n, sid in enumerate(ids):
                z = dict(gens)
                if len(ids) == 2:
                    z[17] = -500 if n == 0 else 500
                zones.append({'gens': z, 'sample': sid})
            notes_used += [lo, hi]
    if not zones:
        raise ValueError('No WAV or AIFF samples could be read from this preset.')
    title = args.name[:19]
    instruments = [{'name': title, 'global': {}, 'zones': zones}]
    presets = [{'name': title, 'bank': 0, 'program': 0, 'global': {}, 'zones': [{'gens': {}, 'instrument': 0}]}]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    sf2.write(args.output, title, samples, instruments, presets,
              comment=f'Converted by AnythingO Studio from the Decent Sampler preset {preset.name}', copyright_notice='See the instrument\'s own licence', new=True)
    print(json.dumps({'name': args.name, 'zones': len(zones), 'samples': len(samples), 'low': min(notes_used), 'high': max(notes_used),
                      'skipped': len(skipped), 'bytes': args.output.stat().st_size}))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:  # one plain line for Studio to show
        print(f'ERROR: {error}', file=sys.stderr)
        sys.exit(2)
