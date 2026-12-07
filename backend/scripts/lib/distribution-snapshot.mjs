import { runGit } from './safe-git.mjs';

import {
  requireTrackedPath,
  resolveDistributionRoot,
} from './distribution-paths.mjs';

const OBJECT_ID = /^[a-f0-9]{40}$/;
const MAX_BLOB_BYTES = 16 * 1024 * 1024;

export function requireDistributionObjectId(value) {
  if (
    typeof value !== 'string' ||
    !OBJECT_ID.test(value)
  ) {
    throw new TypeError('Invalid Git object identifier');
  }

  return value;
}

export function resolveDistributionCommit(root) {
  const repository = resolveDistributionRoot(root);

  const commit = runGit(
    ['rev-parse', '--verify', 'HEAD^{commit}'],
    { cwd: repository }
  ).trim();

  return requireDistributionObjectId(commit);
}

export function parseDistributionTree(output) {
  if (typeof output !== 'string') {
    throw new TypeError('Invalid Git tree output');
  }

  if (output === '') {
    return [];
  }

  if (!output.endsWith('\0')) {
    throw new Error('Incomplete Git tree output');
  }

  const entries = output.slice(0, -1).split('\0');
  const seen = new Set();

  return entries.map((entry) => {
    const match = entry.match(
      /^([0-7]{6}) (blob|commit|tree) ([a-f0-9]{40})\t([\s\S]+)$/
    );

    if (!match) {
      throw new Error('Invalid Git tree entry');
    }

    const [, mode, type, oid, rawPath] = match;

    const path = requireTrackedPath(rawPath);

    if (seen.has(path)) {
      throw new Error('Duplicate Git tree path');
    }

    seen.add(path);

    return {
      mode,
      type,
      oid: requireDistributionObjectId(oid),
      path,
      regular:
        type === 'blob' &&
        ['100644', '100755'].includes(mode),
    };
  });
}

export function listDistributionCommitFiles(root, commit) {
  const repository = resolveDistributionRoot(root);
  const verifiedCommit = requireDistributionObjectId(commit);

  const output = runGit(
    ['ls-tree', '-r', '-z', '--full-tree', verifiedCommit],
    {
      cwd: repository,
      maxBuffer: 64 * 1024 * 1024,
    }
  );

  return parseDistributionTree(output);
}

export function readDistributionBlob(root, oid) {
  const repository = resolveDistributionRoot(root);
  const objectId = requireDistributionObjectId(oid);

  const rawSize = runGit(
    ['cat-file', '-s', objectId],
    { cwd: repository }
  ).trim();

  if (!/^\d+$/.test(rawSize)) {
    throw new Error('Invalid Git blob size');
  }

  const size = Number(rawSize);

  if (
    !Number.isSafeInteger(size) ||
    size > MAX_BLOB_BYTES
  ) {
    throw new Error('Git blob exceeds inspection limit');
  }

  return runGit(
    ['cat-file', 'blob', objectId],
    {
      cwd: repository,
      maxBuffer: MAX_BLOB_BYTES + 1024,
    }
  );
}
