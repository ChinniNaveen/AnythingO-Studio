import os
import sys
from pathlib import Path

from sarvamai import SarvamAI

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

env_file = Path(__file__).with_name('.env')
if env_file.exists() and not os.environ.get('SARVAM_API_KEY'):
    for line in env_file.read_text(encoding='utf-8').splitlines():
        name, separator, value = line.partition('=')
        if separator and name.strip() == 'SARVAM_API_KEY':
            os.environ['SARVAM_API_KEY'] = value.strip().strip('"\'')
            break

key = os.environ.get('SARVAM_API_KEY')
if not key:
    raise SystemExit('Add SARVAM_API_KEY to the project .env file before running.')

client = SarvamAI(api_subscription_key=key)
response = client.chat.completions(
    model='sarvam-105b-conversations',
    messages=[{'role': 'user', 'content': 'Hello! Please introduce yourself briefly.'}],
)
print(response.choices[0].message.content)
