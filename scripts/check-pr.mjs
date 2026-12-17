// Pull request rules for the Verify check (.github/workflows/verify.yml).
// Run in CI with BASE_REF (e.g. origin/main) and PR_BODY set. Exits 1 with a list of problems.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const DOC_ONLY = /^(docs\/|\.github\/|\.claude\/|CHANGELOG\.md$|README\.md$|CLAUDE\.md$)/

function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number)
  const pb = String(b).split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return Math.sign(d)
  }
  return 0
}

// files: paths changed by the PR. body: PR description. baseVersion/headVersion: package.json versions.
// changedTests: existing test files (present at the base) that the PR modified or deleted.
export function checkPullRequest({ files, body = '', baseVersion, headVersion, changedTests = [] }) {
  const problems = []
  if (!files.length) return problems
  if (!files.includes('CHANGELOG.md')) problems.push('CHANGELOG.md is not updated.')
  if (!files.includes('docs/history.md')) problems.push('docs/history.md is not updated.')
  const appChanged = files.some((f) => !DOC_ONLY.test(f))
  if (appChanged && !files.some((f) => f.startsWith('docs/') && f !== 'docs/history.md')) {
    problems.push('The code changed but no docs/ page (other than history.md) did.')
  }
  if (baseVersion && headVersion && compareVersions(headVersion, baseVersion) < 0) {
    problems.push(`package.json version went down (${baseVersion} -> ${headVersion}).`)
  }
  if (changedTests.length && !/##\s*Tests changed\s*\n+\s*\S/i.test(body)) {
    problems.push(`Existing tests changed (${changedTests.join(', ')}): explain why under "## Tests changed".`)
  }
  const done = /##\s*Done when([\s\S]*?)(\n##\s|$)/i.exec(body)
  if (!done) {
    problems.push('The PR description has no "## Done when" section.')
  } else {
    const boxes = done[1].match(/^\s*- \[[ xX]\]\s*\S.*$/gm) || []
    if (!boxes.length) problems.push('"## Done when" has no checks listed.')
    const open = boxes.filter((b) => /- \[ \]/.test(b))
    if (open.length) problems.push(`"## Done when" has ${open.length} unticked check(s); tick them or say why not.`)
  }
  return problems
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.env.BASE_REF || 'origin/main'
  const mergeBase = git('merge-base', base, 'HEAD')
  const files = git('diff', '--name-only', mergeBase, 'HEAD').split('\n').filter(Boolean)
  let baseVersion
  try { baseVersion = JSON.parse(git('show', `${mergeBase}:package.json`)).version } catch {}
  const headVersion = JSON.parse(readFileSync('package.json', 'utf8')).version
  const changedTests = git('diff', '--name-only', '--diff-filter=MDR', mergeBase, 'HEAD', '--', 'tests/')
    .split('\n').filter(Boolean)
  const problems = checkPullRequest({ files, body: process.env.PR_BODY || '', baseVersion, headVersion, changedTests })
  if (problems.length) {
    console.error('Pull request rules not met:\n- ' + problems.join('\n- '))
    process.exit(1)
  }
  console.log(`Pull request rules met (${files.length} files changed).`)
}
