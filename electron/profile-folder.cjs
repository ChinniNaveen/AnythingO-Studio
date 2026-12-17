// Where Studio keeps its settings, film list, update downloads and logs.
// Normally the "AnythingOFlow" folder in the user's app data, the name kept since the rename so old settings are found.
// When Studio is started with --user-data-dir=<folder> (smoke tests, agents), that folder is used instead, so a test
// run never touches the person's real profile. Electron only reads the flag itself if the code doesn't set the path,
// and Studio does, so the flag is read here.

const path = require('node:path');

/** The --user-data-dir folder from the command line, or '' when there is none. Accepts "--flag=value" and "--flag value". */
function userDataDirFlag(argv) {
  const args = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] ?? '');
    if (arg.startsWith('--user-data-dir=')) return arg.slice('--user-data-dir='.length).replace(/^"(.*)"$/, '$1').trim();
    if (arg === '--user-data-dir' && args[i + 1] && !String(args[i + 1]).startsWith('--')) return String(args[i + 1]).trim();
  }
  return '';
}

/** The profile folder: the flag's folder (made absolute) when given, otherwise <appData>/AnythingOFlow. */
function profileFolder(argv, appData, cwd = process.cwd()) {
  const flag = userDataDirFlag(argv);
  if (flag) return { folder: path.resolve(cwd, flag), fromFlag: true };
  return { folder: path.join(appData, 'AnythingOFlow'), fromFlag: false };
}

module.exports = { userDataDirFlag, profileFolder };
