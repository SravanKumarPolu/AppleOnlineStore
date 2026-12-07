#!/usr/bin/env node
// Distribution (ZIP) safety verifier.
//
// WHY: a previously shared NovaCart archive contained `backend/.env` with
// populated credentials. It was git-ignored, but an archive built from the
// WORKING DIRECTORY happily included it. This script validates what a release
// archive would contain, refuses credential-bearing files, and only then
// builds the ZIP from verified Git-tracked content (`git archive`).
//
// Usage
//   node scripts/verify-distribution.mjs --check
//       Validate the tracked file set + contents. Exit 0 = safe to package.
//   node scripts/verify-distribution.mjs --out ../NovaCart-src.zip
//       Validate, then create the archive from HEAD (requires a clean tree).
//   node scripts/verify-distribution.mjs --check --root /path/to/repo
//       Run against another checkout (used by the test suite).
//
// Exit codes: 0 = safe / archive created · 1 = unsafe or refused · 2 = usage.
//
// Secret VALUES are never printed — only the path and the finding kind.
import { runGit } from './lib/safe-git.mjs';

import {
  parseDistributionArguments,
} from './lib/distribution-cli.mjs';
import {
  resolveDistributionRoot,
  requireTrackedPath,
  resolveTrackedFile,
} from './lib/distribution-paths.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  publishVerifiedArchiveSafely,
} from './lib/distribution-output.mjs';

import {
  verifyDistributionZip,
} from './lib/distribution-zip.mjs';

import {
  resolveDistributionCommit,
  listDistributionCommitFiles,
  readDistributionBlob,
  requireDistributionObjectId,
} from './lib/distribution-snapshot.mjs';
import { fileURLToPath } from 'node:url';

import { analyzeText } from './scan-secrets.mjs';

// Paths that must never ship, with the one legitimate exception: templates.
const ALLOWED_ENV_TEMPLATE = /(^|\/)\.env\.(example|sample|template)$/i;

const RULES = [
  {
    id: 'env-file',
    detail: 'a populated .env file (must not be distributed)',
    re: /(^|\/)\.env(\.|$)/i,
    except: ALLOWED_ENV_TEMPLATE,
  },
  { id: 'private-key', detail: 'private key / keystore material', re: /\.(pem|key|p12|pfx|jks|keystore)$/i },
  { id: 'ssh-key', detail: 'SSH private key material', re: /(^|\/)id_(rsa|dsa|ecdsa|ed25519)$/i },
  { id: 'log-file', detail: 'log file (may contain runtime data)', re: /\.log$/i },
  { id: 'nested-archive', detail: 'nested archive', re: /\.(zip|tar|tgz|tar\.gz|7z|rar)$/i },
  {
    id: 'cache-or-build',
    detail: 'dependency/build/test artifact directory',
    re: /(^|\/)(node_modules|coverage|\.cache|dev-dist|dist|build|test-results|playwright-report|blob-report)\//i,
  },
  { id: 'os-junk', detail: 'OS metadata file', re: /(^|\/)(\.DS_Store|Thumbs\.db)$/i },
];

const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf|zip|gz|mp4|mov)$/i;

// Generated lock files legitimately contain long base64 integrity hashes that
// match credential-shaped patterns (e.g. a PayPal-secret-like `E…` string).
// They cannot carry configuration secrets, and the main secret scanner excludes
// them for the same reason.
const GENERATED_LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/i;

/** Classify one repository-relative path. Returns null when allowed. */
export function classifyPath(filePath) {
  for (const rule of RULES) {
    if (!rule.re.test(filePath)) continue;
    if (rule.except && rule.except.test(filePath)) continue;
    return { kind: rule.id, detail: rule.detail, path: filePath };
  }
  return null;
}

function git(root, args) {
  return runGit(args, {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Tracked file list, in a stable order. */
export function listTrackedFiles(root) {
  const repository = resolveDistributionRoot(root);

  return git(repository, ['ls-files', '-z'])
    .split('\0')
    .filter(Boolean)
    .map(requireTrackedPath)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Validate a file set without creating anything.
 * Returns { checked, findings } — findings never contain file contents.
 */
export function verifyDistribution({ root = process.cwd() } = {}) {
  const findings = [];
  const repository = resolveDistributionRoot(root);
  const files = listTrackedFiles(repository);

  for (const file of files) {
    let safeFile;

    try {
      safeFile = resolveTrackedFile(repository, file);
    } catch {
      findings.push({
        kind: 'unsafe-tracked-file',
        detail: 'Tracked path is missing, unsafe or not a regular file',
        path: file,
      });

      continue;
    }

    const pathFinding = classifyPath(file);
    if (pathFinding) {
      findings.push(pathFinding);
      continue; // no need to read a file that must not ship
    }
    if (BINARY_EXT.test(file)) continue;
    if (GENERATED_LOCK.test(file)) continue; // integrity hashes, not config

    let text;
    try {
      text = readFileSync(safeFile, 'utf8');
    } catch {
      findings.push({
        kind: 'unreadable-tracked-file',
        detail: 'Tracked file could not be inspected safely',
        path: file,
      });

      continue;
    }
    if (text.includes('\0')) continue; // binary

    for (const finding of analyzeText(text, file)) {
      findings.push({
        kind: finding.kind,
        detail: finding.detail,
        path: finding.where, // path only — never the value
      });
    }
  }

  return { checked: files.length, findings };
}

export function verifyDistributionCommit({
  root = process.cwd(),
  commit,
} = {}) {
  const repository = resolveDistributionRoot(root);

  const snapshot = commit === undefined
    ? resolveDistributionCommit(repository)
    : requireDistributionObjectId(commit);

  const entries = listDistributionCommitFiles(
    repository,
    snapshot
  );

  const findings = [];

  for (const entry of entries) {
    const file = entry.path;

    if (!entry.regular) {
      findings.push({
        kind: 'unsafe-committed-file',
        detail: 'Nonregular Git tree entry',
        path: file,
      });

      continue;
    }

    const pathFinding = classifyPath(file);

    if (pathFinding) {
      findings.push(pathFinding);
      continue;
    }

    if (BINARY_EXT.test(file)) continue;
    if (GENERATED_LOCK.test(file)) continue;

    let text;

    try {
      text = readDistributionBlob(
        repository,
        entry.oid
      );
    } catch {
      findings.push({
        kind: 'unreadable-committed-file',
        detail: 'Committed blob could not be inspected safely',
        path: file,
      });

      continue;
    }

    if (text.includes('\0')) {
      findings.push({
        kind: 'unexpected-binary-content',
        detail: 'Unexpected binary data in a source file',
        path: file,
      });

      continue;
    }

    for (const finding of analyzeText(text, file)) {
      findings.push({
        kind: finding.kind,
        detail: finding.detail,
        path: finding.where,
      });
    }
  }

  return {
    commit: snapshot,
    checked: entries.length,
    findings,
    entries,
  };
}

function printFindings(findings) {
  console.error(`❌ ${findings.length} distribution finding(s) — values are never printed:`);
  for (const finding of findings.slice(0, 60)) {
    console.error(`   - ${finding.kind} at ${finding.path} (${finding.detail})`);
  }
  if (findings.length > 60) console.error(`   … and ${findings.length - 60} more`);
  console.error('\nRemove the file(s) from the tracked set (and rotate any real credential).');
  console.error('This script does not rewrite history and does not delete old archives.');
}

function assertCleanWorktree(root) {
  const status = git(root, ['status', '--porcelain']).trim();
  if (status) {
    console.error('❌ Working tree is not clean — a git-archive ZIP would not match the validated content.');
    console.error('   Commit (or stash) the changes, then re-run. Uncommitted files cannot be released safely.');
    process.exit(1);
  }
}

async function createArchive(
  root,
  outPath,
  commit,
  entries
) {
  const snapshot = requireDistributionObjectId(commit);

  const archive = await publishVerifiedArchiveSafely(
    outPath,
    (temporaryPath) => {
      git(root, [
        'archive',
        '--format=zip',
        `--output=${temporaryPath}`,
        snapshot,
      ]);
    },
    (temporaryPath) =>
      verifyDistributionZip({
        archivePath: temporaryPath,
        entries,
      })
  );

  console.log(
    `ZIP integrity verified: ${archive.verification.verifiedFiles} files`
  );

  console.log(
    `✅ Archive created: ${archive.path} (${(archive.size / 1024).toFixed(1)} KiB, commit ${snapshot.slice(0, 12)})`
  );
}

function gitToplevel(fallback) {
  return runGit(['rev-parse', '--show-toplevel'], {
    cwd: fallback,
  }).trim();
}

async function main() {
  const options = parseDistributionArguments(
    process.argv.slice(2)
  );

  if (options.help) {
    console.log(
      'Usage: verify-distribution.mjs [--check | --out <zip>] [--root <repo>]'
    );

    return;
  }

  const root = resolveDistributionRoot(
    options.root || gitToplevel(process.cwd())
  );

  const out = options.out;

  // Refuse to build an archive from a working tree whose content differs from
  // what was validated (git archive only ships HEAD).
  if (out) assertCleanWorktree(root);

  const verification = out
    ? verifyDistributionCommit({ root })
    : verifyDistribution({ root });

  const { checked, findings } = verification;
  if (findings.length > 0) {
    printFindings(findings);
    process.exit(1);
  }

  console.log(`✅ Distribution source clean: ${checked} tracked file(s) inspected, no credentials found.`);

  if (out) {
    await createArchive(
      root,
      out,
      verification.commit,
      verification.entries
    );
  }
  else console.log('Run with --out <file.zip> to build the release archive from HEAD.');
}

// Run only when executed directly (the test suite imports the pure helpers).
if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    await main();
  } catch {
    console.error('Distribution verification could not complete safely.');
    process.exitCode = 2;
  }
}
