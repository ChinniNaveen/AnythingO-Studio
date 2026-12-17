"""Compare Indic-Speak delivery styles on the Scene 14 warning."""
import json
import sys
from pathlib import Path

model_dir = Path(sys.argv[1])
output_dir = Path(sys.argv[2])
sys.path.insert(0, str(model_dir))
from inference import TTS

text = 'కింద పడుకోండి!'
styles = [
    ('vamsi-shout', 'Vamsi', 'shouting loudly in fear and urgency', 17),
    ('vamsi-warning', 'Vamsi', 'ANGER', 18),
    ('amit-shout', 'Amit', 'shouting loudly in fear and urgency', 17),
    ('akash-shout', 'Akash', 'shouting loudly in fear and urgency', 17),
]
output_dir.mkdir(parents=True, exist_ok=False)
print('Loading Indic-Speak...', flush=True)
tts = TTS(str(model_dir))
results = []
for name, speaker, style, seed in styles:
    print(f'Generating {name}: {style}', flush=True)
    wav = tts(text, speaker=speaker, style=style, seed=seed, max_new_tokens=750)
    path = output_dir / f'{name}.wav'
    tts.save(str(path), wav)
    results.append({'file': str(path), 'speaker': speaker, 'style': style, 'text': text, 'seed': seed})
    print(f'Saved {path}', flush=True)
(output_dir / 'takes.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
