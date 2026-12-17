// Reads only the requested credential; never execute a .env file or return its contents to the UI.
function readSarvamKey(text) {
  const match = text.replace(/^\uFEFF/, '').split(/\r?\n/).find((line) => /^\s*(?:export\s+)?SARVAM_API_KEY\s*=/.test(line));
  if (!match) throw new Error('This file has no SARVAM_API_KEY entry.');
  let value = match.slice(match.indexOf('=') + 1).trim();
  if (value.startsWith('"') || value.startsWith("'")) {
    const quote = value[0];
    const end = value.indexOf(quote, 1);
    if (end < 0 || !/^\s*(?:#.*)?$/.test(value.slice(end + 1))) throw new Error('Invalid SARVAM_API_KEY entry.');
    value = value.slice(1, end);
  } else value = value.replace(/\s+#.*$/, '').trim();
  if (!value || value.length > 4096 || /\s/.test(value)) throw new Error('SARVAM_API_KEY is empty or invalid.');
  return value;
}

function connectionTestConfig(estimateUsd) {
  return { provider: 'sarvam', url: 'https://api.sarvam.ai/v1/chat/completions', method: 'POST', timeout: 60,
    estimateUsd, body: JSON.stringify({ model: 'sarvam-105b-conversations', max_tokens: 32,
      messages: [{ role: 'user', content: 'Reply with only: Sarvam is connected.' }] }) };
}
module.exports = { readSarvamKey, connectionTestConfig };
