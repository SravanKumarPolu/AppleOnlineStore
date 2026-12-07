import yauzl from 'yauzl';

import { createHash } from 'node:crypto';

import {
  requireTrackedPath,
} from './distribution-paths.mjs';

import {
  requireDistributionObjectId,
} from './distribution-snapshot.mjs';

import {
  MAX_ENTRY_BYTES,
  MAX_ENTRIES,
  requireArchiveEntrySize,
  requireArchiveEntryCount,
  accumulateArchiveBytes,
} from './distribution-limits.mjs';

export function createExpectedArchiveIndex(entries) {
  if (
    !Array.isArray(entries) ||
    entries.length > MAX_ENTRIES
  ) {
    throw new Error('Invalid archive snapshot entries');
  }

  const files = new Map();
  const directories = new Set();

  for (const entry of entries) {
    const path = requireTrackedPath(entry.path);
    const oid = requireDistributionObjectId(entry.oid);

    if (
      entry.regular !== true ||
      entry.type !== 'blob' ||
      !['100644', '100755'].includes(entry.mode)
    ) {
      throw new Error('Unsupported snapshot entry');
    }

    if (files.has(path)) {
      throw new Error('Duplicate snapshot path');
    }

    files.set(path, oid);

    const segments = path.split('/');

    for (let index = 1; index < segments.length; index++) {
      directories.add(
        segments.slice(0, index).join('/')
      );
    }
  }

  for (const path of files.keys()) {
    if (directories.has(path)) {
      throw new Error('Conflicting snapshot paths');
    }
  }

  return { files, directories };
}

function openArchive(path) {
  return new Promise((resolve, reject) => {
    yauzl.open(
      path,
      {
        lazyEntries: true,
        autoClose: false,
        decodeStrings: true,
        strictFileNames: true,
        validateEntrySizes: true,
      },
      (error, archive) => {
        if (error) {
          reject(new Error('ZIP archive could not be opened'));
          return;
        }

        resolve(archive);
      }
    );
  });
}

function openEntryStream(archive, entry) {
  return new Promise((resolve, reject) => {
    archive.openReadStream(
      entry,
      (error, stream) => {
        if (error) {
          reject(new Error('ZIP entry could not be read'));
          return;
        }

        resolve(stream);
      }
    );
  });
}

async function hashArchiveEntry(archive, entry) {
  const size = entry.uncompressedSize;

  requireArchiveEntrySize(size);

  // Git blob identity, not a password or signature hash.
  const hash = createHash('sha1');

  hash.update(`blob ${size}\0`, 'utf8');

  const stream = await openEntryStream(archive, entry);

  let bytesRead = 0;

  for await (const chunk of stream) {
    bytesRead += chunk.length;

    if (bytesRead > size || bytesRead > MAX_ENTRY_BYTES) {
      throw new Error('ZIP entry size mismatch');
    }

    hash.update(chunk);
  }

  if (bytesRead !== size) {
    throw new Error('ZIP entry size mismatch');
  }

  return hash.digest('hex');
}

function inspectEntryType(entry, directory) {
  const host = entry.versionMadeBy >>> 8;

  if (host === 3) {
    const mode =
      (entry.externalFileAttributes >>> 16) & 0xffff;

    const type = mode & 0o170000;

    if (directory) {
      if (type !== 0 && type !== 0o040000) {
        throw new Error('Unsupported ZIP directory type');
      }
    } else if (
      type !== 0 &&
      type !== 0o100000
    ) {
      throw new Error('Unsupported ZIP file type');
    }
  }

  if (directory && entry.uncompressedSize !== 0) {
    throw new Error('Invalid ZIP directory content');
  }
}

export async function verifyDistributionZip({
  archivePath,
  entries,
}) {
  const expected = createExpectedArchiveIndex(entries);
  const archive = await openArchive(archivePath);

  const seen = new Set();
  const verifiedFiles = new Set();

  let totalBytes = 0;
  let entryCount = 0;

  try {
    requireArchiveEntryCount(archive.entryCount);

    await new Promise((resolve, reject) => {
      let settled = false;

      function fail() {
        if (settled) return;

        settled = true;

        reject(
          new Error('Generated ZIP verification failed')
        );
      }

      archive.on('error', fail);

      archive.on('end', () => {
        if (settled) return;

        settled = true;
        resolve();
      });

      archive.on('entry', (entry) => {
        if (settled) return;

        void (async () => {
          entryCount++;

          requireArchiveEntryCount(entryCount);

          const name = entry.fileName;
          const directory = name.endsWith('/');

          const path = requireTrackedPath(
            directory ? name.slice(0, -1) : name
          );

          if (seen.has(path)) {
            throw new Error('Duplicate ZIP path');
          }

          seen.add(path);

          inspectEntryType(entry, directory);

          if (directory) {
            if (!expected.directories.has(path)) {
              throw new Error('Unexpected ZIP directory');
            }
          } else {
            if (!expected.files.has(path)) {
              throw new Error('Unexpected ZIP file');
            }

            const size = entry.uncompressedSize;

            totalBytes = accumulateArchiveBytes(
              totalBytes,
              size
            );

            const actualHash = await hashArchiveEntry(
              archive,
              entry
            );

            if (actualHash !== expected.files.get(path)) {
              throw new Error('ZIP content differs from Git blob');
            }

            verifiedFiles.add(path);
          }

          if (!settled) archive.readEntry();
        })().catch(fail);
      });

      archive.readEntry();
    });

    if (
      verifiedFiles.size !== expected.files.size
    ) {
      throw new Error('ZIP archive is missing expected files');
    }

    return {
      verifiedFiles: verifiedFiles.size,
      inspectedEntries: entryCount,
      totalBytes,
    };
  } finally {
    archive.close();
  }
}
