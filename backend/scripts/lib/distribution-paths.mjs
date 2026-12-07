import {
  realpathSync,
  lstatSync,
} from 'node:fs';

import {
  resolve,
  relative,
  isAbsolute,
  sep,
} from 'node:path';

import { runGit } from './safe-git.mjs';

export function isInsideDirectory(root, candidate) {
  const path = relative(root, candidate);

  return (
    path !== '' &&
    path !== '..' &&
    !path.startsWith(`..${sep}`) &&
    !isAbsolute(path)
  );
}

export function resolveDistributionRoot(input) {
  if (
    typeof input !== 'string' ||
    input.trim() === '' ||
    input.includes('\0')
  ) {
    throw new TypeError('Invalid distribution repository root');
  }

  const root = realpathSync(resolve(input));

  if (!lstatSync(root).isDirectory()) {
    throw new Error('Distribution root must be a directory');
  }

  const topLevel = realpathSync(
    runGit(
      ['rev-parse', '--show-toplevel'],
      { cwd: root }
    ).trim()
  );

  if (root !== topLevel) {
    throw new Error('Distribution root must be the repository top level');
  }

  return root;
}

export function requireTrackedPath(value) {
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(value) ||
    isAbsolute(value) ||
    /^[A-Za-z]:/.test(value)
  ) {
    throw new TypeError('Invalid tracked file path');
  }

  const segments = value.split('/');

  if (
    segments.some(
      (segment) =>
        segment === '' ||
        segment === '.' ||
        segment === '..' ||
        segment.toLowerCase() === '.git'
    )
  ) {
    throw new TypeError('Unsafe tracked file path');
  }

  return value;
}

export function resolveTrackedFile(root, file) {
  const canonicalRoot = realpathSync(root);
  const validated = requireTrackedPath(file);
  const candidate = resolve(canonicalRoot, validated);

  if (!isInsideDirectory(canonicalRoot, candidate)) {
    throw new Error('Tracked file escapes repository');
  }

  // Reject symbolic links in both the file and its parent directories.
  let current = canonicalRoot;

  for (const segment of validated.split('/')) {
    current = resolve(current, segment);

    const entry = lstatSync(current);

    if (entry.isSymbolicLink()) {
      throw new Error('Symbolic links are not allowed in distribution');
    }
  }

  const canonicalFile = realpathSync(candidate);

  if (!isInsideDirectory(canonicalRoot, canonicalFile)) {
    throw new Error('Tracked file escapes repository');
  }

  const metadata = lstatSync(canonicalFile);

  if (!metadata.isFile()) {
    throw new Error('Tracked path must be a regular file');
  }

  return canonicalFile;
}
