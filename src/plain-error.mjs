// #279 (release gate): no raw program error reaches the screen. A message from Studio's own checks is already a plain
// sentence and is kept (without Electron's "Error invoking remote method" prefix); a program fault such as
// "Cannot read properties of null" becomes one plain sentence with a next step.
const REMOTE = /^Error invoking remote method '[^']+':\s*(?:[A-Za-z]*Error:\s*)?/;
/**
 * The shape of a program fault: the whole message is the fault, so a program's own output inside a longer message (a
 * step's command, a company's reply, ffmpeg's last line) is never hidden.
 */
export const RAW_ERROR = /^(?:(?:TypeError|ReferenceError|SyntaxError|RangeError)\b|Cannot (?:read|set) propert|\S+ is not (?:a function|iterable|defined)$|\[object Object\]$|undefined$|null$|NaN$)/;
export const UNEXPECTED = 'Studio hit a problem it did not expect. Try again; if it happens again, close Studio and open it again.';

/** The words to show for an error: Studio's own message, or one plain sentence for a program fault. */
export function plainError(error, fallback = UNEXPECTED) {
  const text = String(error?.message ?? error ?? '').replace(REMOTE, '').replace(/^Error:\s*/, '').trim();
  if (!text) return fallback;
  // A bare system error from Node, said in words; the file it names is kept.
  const file = /, \w+ '([^']+)'$/.exec(text)?.[1];
  if (/^(?:connect )?(?:ECONNREFUSED|ETIMEDOUT)\b/.test(text)) return 'A program Studio needs did not answer. Check that it is running, then try again.';
  if (/^(?:fetch failed|failed to fetch|networkerror)/i.test(text)) return 'A program Studio needs did not answer. Check that it is running, then try again.';
  if (/^ENOENT\b/.test(text)) return `A file Studio needs is missing${file ? `: ${file}` : ''}. It may have been moved or deleted.`;
  if (/^(?:EACCES|EPERM)\b/.test(text)) return `Windows would not let Studio use ${file || 'a file'}. Close other programs using it, then try again.`;
  return RAW_ERROR.test(text) ? fallback : text;
}
