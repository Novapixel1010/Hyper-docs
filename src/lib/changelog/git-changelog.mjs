// Builds the docs changelog from git history at build time.
//
// Only commits that change pages under DOCS_DIR count, so edits to
// astro.config.mjs, components or deploy scripts never show up.
// `--first-parent` gives one entry per merged pull request on the branch
// being built (each site branch therefore gets its own changelog).
//
// Merge-commit message trailers (any line in the message):
//   Changelog: <text>   use <text> as the entry instead of the PR title
//   Changelog: skip     leave this change out of the changelog
import { execFileSync } from 'node:child_process';

export const DOCS_DIR = 'src/content/docs';
const PAGE_RE = /\.(md|mdx|mdoc)$/;

const REC = '\x1e'; // between commits
const FLD = '\x1f'; // between header fields
const END = '\x1d'; // end of header, file list follows

function git(args, cwd) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

// "Merge pull request 'Title' (#12) from dev into main"  (Forgejo / Gitea)
// "Merge pull request #12 from owner/dev" + title on the next line  (GitHub)
// "Title (#12)"  (squash merge)
function titleFor(subject, body) {
  const forgejo = subject.match(/^Merge pull request '(.+)' \(#\d+\)/);
  if (forgejo) return forgejo[1];
  if (/^Merge pull request #\d+ from /.test(subject)) {
    const first = body.split('\n').map((l) => l.trim()).find(Boolean);
    if (first && !/^[\w-]+:\s/.test(first)) return first;
  }
  return subject.replace(/\s*\(#\d+\)$/, '');
}

function trailer(body) {
  const lines = body.split('\n').filter((l) => /^changelog:/i.test(l.trim()));
  return lines.length ? lines.at(-1).trim().replace(/^changelog:\s*/i, '') : undefined;
}

/**
 * @param {{ cwd?: string, limit?: number }} [options]
 * @returns {{ entries: Array<{ hash: string, date: Date, title: string,
 *   changes: Array<{ status: 'added' | 'updated' | 'removed', path: string }> }>,
 *   shallow: boolean, error?: string }}
 */
export function getDocsChangelog({ cwd = process.cwd(), limit } = {}) {
  let raw;
  let shallow = false;
  try {
    shallow = git(['rev-parse', '--is-shallow-repository'], cwd).trim() === 'true';
    raw = git(
      [
        'log',
        '--first-parent',
        '--diff-merges=first-parent',
        '--name-status',
        '--no-renames',
        `--format=${REC}%H${FLD}%cI${FLD}%s${FLD}%b${END}`,
        ...(limit ? [`-n${limit}`] : []),
        '--',
        DOCS_DIR,
      ],
      cwd,
    );
  } catch (err) {
    return { entries: [], shallow, error: 'Git history is not available in this build.' };
  }

  const entries = [];
  for (const record of raw.split(REC).slice(1)) {
    const [header, files = ''] = record.split(END);
    const [hash, iso, subject, body = ''] = header.split(FLD);
    const override = trailer(body);
    if (override && override.toLowerCase() === 'skip') continue;

    const changes = [];
    for (const line of files.split('\n')) {
      const [status, path] = line.split('\t');
      if (!path || !PAGE_RE.test(path)) continue;
      changes.push({
        status: status === 'A' ? 'added' : status === 'D' ? 'removed' : 'updated',
        path,
      });
    }
    if (!changes.length) continue; // only non-page files changed (e.g. images)

    entries.push({
      hash,
      date: new Date(iso),
      title: override || titleFor(subject, body),
      changes,
    });
  }
  return { entries, shallow };
}
