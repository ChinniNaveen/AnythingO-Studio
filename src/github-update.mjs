// Is there really something newer on GitHub? (Naveen, 14 Nov 2026: Studio 0.6.156 showed "0.6.156 is on GitHub",
// with a blank "You have", because the up-to-date answer also carries a version.) Used by the banner and by About.
export const isGithubUpdate = (found) => !!found?.version && !found.upToDate && !found.noFolder && !found.missing;

const parts = (v) => String(v || '').split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
/** Compares two versions like 0.6.158 and 0.6.160: below 0 when a is older. */
export function compareVersions(a, b) {
  const x = parts(a); const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

/**
 * Which one update to offer (Naveen, 14 Nov 2026: "its showing 2 in the same page"): the installer already built in
 * the update folder, or the newer code on GitHub. 'folder' when the built one is as new or newer (no build needed),
 * 'github' when GitHub has something newer than it, null when neither.
 */
export function pickUpdate(folder, github) {
  const fromGithub = isGithubUpdate(github);
  if (!folder?.version) return fromGithub ? 'github' : null;
  if (fromGithub && compareVersions(github.version, folder.version) > 0) return 'github';
  return 'folder';
}
