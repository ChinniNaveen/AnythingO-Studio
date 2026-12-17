// Node/Electron wrapper for tools/render_diagnostics.py (zero-dependency Python stdlib render diagnostics).
// Enforces local-path safety (rejects UNC paths & null bytes) and parses deterministic JSON output.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isUncPath } from './safe-fs.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIAGNOSTICS_SCRIPT = path.join(REPO_ROOT, 'tools', 'render_diagnostics.py');

function validateLocalPng(p, label) {
  const s = String(p || '').trim();
  if (!s || s.includes('\0') || isUncPath(s)) {
    throw new Error(`${label} must be a local file path.`);
  }
  return path.resolve(s);
}

/**
 * Runs tools/render_diagnostics.py on (candidatePath, referencePath) and returns parsed diagnostics JSON.
 */
export function runRenderDiagnostics({
  candidatePath,
  referencePath,
  passStage = 'material',
  minIou,
  maxAspectDelta,
  maxScaleDelta,
  maxDeltaE,
  maxSymmetryError,
  pythonBin = process.platform === 'win32' ? 'python' : 'python3',
  scriptPath = DIAGNOSTICS_SCRIPT,
} = {}) {
  const candidate = validateLocalPng(candidatePath, 'candidatePath');
  const reference = validateLocalPng(referencePath, 'referencePath');

  const args = [
    scriptPath,
    '--candidate', candidate,
    '--reference', reference,
    '--pass-stage', String(passStage || 'material'),
  ];
  if (minIou != null) args.push('--min-iou', String(minIou));
  if (maxAspectDelta != null) args.push('--max-aspect-delta', String(maxAspectDelta));
  if (maxScaleDelta != null) args.push('--max-scale-delta', String(maxScaleDelta));
  if (maxDeltaE != null) args.push('--max-delta-e', String(maxDeltaE));
  if (maxSymmetryError != null) args.push('--max-symmetry-error', String(maxSymmetryError));

  return new Promise((resolve, reject) => {
    execFile(pythonBin, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const text = String(stdout || '').trim();
      if (text) {
        try {
          const parsed = JSON.parse(text);
          resolve(parsed);
          return;
        } catch {
          // Fall through to error handling.
        }
      }
      reject(new Error(String(stderr || err?.message || 'render_diagnostics.py failed')));
    });
  });
}
