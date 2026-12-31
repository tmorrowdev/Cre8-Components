// Which parts of this repository change together, month by month, from its git
// history. Writes data/repo-changes.json and data/repo-areas.json (npm run data).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.resolve(import.meta.dirname, '..');
const ROOT = path.resolve(HERE, '../..');
const MIN_COMMITS = 4;
/** A commit across more areas than this is housekeeping, and says nothing about what belongs together. */
const MAX_AREAS = 8;

const TOP = { docs: ['docs', 'Docs and checks'], evals: ['evals', 'Docs and checks'], '.github': ['github', 'Docs and checks'], website: ['website', 'Apps'] };
const KINDS = { mcp: 'Agents', 'mcp-ui': 'Agents', 'data-agent': 'Agents', 'agent-core': 'Agents', 'agent-proxy': 'Agents', 'key-custody': 'Agents', runtime: 'Apps', studio: 'Apps', apps: 'Apps', diet: 'Apps', react: 'Design system', 'design-tokens': 'Design system' };

/** @returns {[string, string, string] | undefined} name, kind, folder */
function areaOf(file) {
  const [top, name, part, ...rest] = file.split('/');
  if (TOP[top] && name) return [...TOP[top], top];
  if (top !== 'packages' || !part) return undefined;
  if (name === 'cre8-wc') return rest.length ? [part.replace(/^\./, ''), 'Design system', `packages/cre8-wc/${part}`] : undefined;
  const short = name.replace(/^cre8-/, '');
  return KINDS[short] ? [short === 'design-tokens' ? 'tokens package' : short, KINDS[short], `packages/${name}`] : undefined;
}

const log = execFileSync('git', ['-C', ROOT, 'log', '--no-merges', '--reverse', '--format=commit %ad', '--date=format:%Y-%m', '--name-only'], { encoding: 'utf8', maxBuffer: 1 << 28 });
const commits = [];
const areas = new Map();
for (const line of log.split('\n')) {
  if (line.startsWith('commit ')) commits.push({ when: line.slice(7), areas: new Set() });
  else {
    const area = areaOf(line);
    if (!area || !fs.existsSync(path.join(ROOT, area[2]))) continue;
    commits.at(-1).areas.add(area[0]);
    areas.set(area[0], area);
  }
}
const first = commits[0].when.split('-').map(Number);
const monthOf = (when) => {
  const [y, m] = when.split('-').map(Number);
  return (y - first[0]) * 12 + m - first[1] + 1;
};
const seen = new Map();
for (const c of commits) for (const a of c.areas) seen.set(a, { commits: (seen.get(a)?.commits ?? 0) + 1, since: seen.get(a)?.since ?? monthOf(c.when) });
const kept = new Set([...seen].filter(([, s]) => s.commits >= MIN_COMMITS).map(([a]) => a));

const pairs = new Map();
for (const c of commits) {
  const own = [...c.areas].filter((a) => kept.has(a)).sort();
  if (own.length < 2 || own.length > MAX_AREAS) continue;
  own.forEach((from, i) => {
    for (const to of own.slice(i + 1)) {
      const key = `${from}|${to}|${c.when}`;
      const row = pairs.get(key) ?? { from, to, month: monthOf(c.when), when: c.when, commits: 0 };
      row.commits++;
      pairs.set(key, row);
    }
  });
}

const last = monthOf(commits.at(-1).when);
const write = (name, about, rows) => {
  fs.writeFileSync(path.join(HERE, 'data', `${name}.json`), `${JSON.stringify({ about, rows }).replaceAll('},{', '},\n{')}\n`);
  console.log(`${name}: ${rows.length} rows`);
};
write('repo-changes', `Parts of this repository changed in the same commit: how many commits touched both, each month. month counts from 1 (${commits[0].when}) to ${last} (${commits.at(-1).when}); when is the same month in words`, [...pairs.values()]);
write('repo-areas', 'The parts of this repository named in repo-changes, the month each first changed (since), and its commits in all', [...kept].map((name) => ({ name, kind: areas.get(name)[1], about: areas.get(name)[2], since: seen.get(name).since, commits: seen.get(name).commits })));
