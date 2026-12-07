import { readFileSync } from 'node:fs';

import { runGit } from './safe-git.mjs';

import {
  resolveAuditEnvPath,
} from '../audit-dangling-blobs.mjs';

export function requireBlobReference(value) {
  if (
    typeof value !== 'string' ||
    value.length < 7 ||
    value.length > 40 ||
    !/^[0-9a-f]+$/.test(value)
  ) {
    throw new TypeError('Invalid credential blob reference');
  }

  return value;
}

export function resolveCredentialBlob(reference, cwd) {
  const validated = requireBlobReference(reference);

  const sha = runGit([
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${validated}^{blob}`,
  ], { cwd }).trim();

  if (sha.length !== 40 || !/^[0-9a-f]+$/.test(sha)) {
    throw new Error('Invalid resolved credential blob');
  }

  return sha;
}

export function readCredentialBlob(reference, cwd) {
  const sha = resolveCredentialBlob(reference, cwd);

  const rawSize = runGit([
    'cat-file',
    '-s',
    sha,
  ], { cwd }).trim();

  const size = Number(rawSize);
  const limit = 1024 * 1024;

  if (
    !/^[0-9]+$/.test(rawSize) ||
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > limit
  ) {
    throw new Error('Invalid credential blob size');
  }

  const text = runGit([
    'cat-file',
    'blob',
    sha,
  ], {
    cwd,
    maxBuffer: limit * 2,
  });

  return { sha, text };
}

export function readCredentialEnvFile(input, repositoryRoot) {
  const path = resolveAuditEnvPath(input, repositoryRoot);

  if (path === null) {
    throw new Error('Credential environment file is unavailable');
  }

  return readFileSync(path, 'utf8');
}

export function readFlagValue(argv, name) {
  const matches = argv.filter((arg) => arg === name);

  if (matches.length > 1) {
    throw new Error(`Duplicate option: ${name}`);
  }

  const index = argv.indexOf(name);

  if (index === -1) return null;

  const value = argv[index + 1];

  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value.startsWith('-')
  ) {
    throw new Error(`Missing value for ${name}`);
  }

  return value;
}
