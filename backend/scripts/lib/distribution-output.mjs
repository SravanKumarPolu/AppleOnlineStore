import {
  realpathSync,
  lstatSync,
  mkdtempSync,
  linkSync,
  rmSync,
} from 'node:fs';

import {
  resolve,
  dirname,
  basename,
  extname,
  join,
} from 'node:path';

export function resolveArchiveOutput(input) {
  if (
    typeof input !== 'string' ||
    input.trim() === '' ||
    /[\x00-\x1f\x7f]/.test(input)
  ) {
    throw new TypeError('Invalid archive output path');
  }

  const absolute = resolve(input);

  if (extname(absolute).toLowerCase() !== '.zip') {
    throw new Error('Distribution output must be a ZIP file');
  }

  const parent = realpathSync(dirname(absolute));

  if (!lstatSync(parent).isDirectory()) {
    throw new Error('Archive output parent must be a directory');
  }

  const destination = join(parent, basename(absolute));

  try {
    lstatSync(destination);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return destination;
    }

    throw error;
  }

  throw new Error('Archive output already exists');
}

export function publishArchiveSafely(output, buildArchive) {
  if (typeof buildArchive !== 'function') {
    throw new TypeError('Archive builder is required');
  }

  const destination = resolveArchiveOutput(output);

  const temporaryDirectory = mkdtempSync(
    join(dirname(destination), '.novacart-archive-')
  );

  const temporaryArchive = join(
    temporaryDirectory,
    'distribution.zip'
  );

  try {
    buildArchive(temporaryArchive);

    const metadata = lstatSync(temporaryArchive);

    if (
      !metadata.isFile() ||
      metadata.isSymbolicLink() ||
      metadata.size === 0
    ) {
      throw new Error('Generated archive is invalid');
    }

    // Atomic publication without replacing an existing destination.
    linkSync(temporaryArchive, destination);

    return {
      path: destination,
      size: metadata.size,
    };
  } finally {
    rmSync(temporaryDirectory, {
      recursive: true,
      force: true,
    });
  }
}

export async function publishVerifiedArchiveSafely(
  output,
  buildArchive,
  verifyArchive
) {
  if (typeof buildArchive !== 'function') {
    throw new TypeError('Archive builder is required');
  }

  if (typeof verifyArchive !== 'function') {
    throw new TypeError('Archive verifier is required');
  }

  const destination = resolveArchiveOutput(output);

  const temporaryDirectory = mkdtempSync(
    join(dirname(destination), '.novacart-archive-')
  );

  const temporaryArchive = join(
    temporaryDirectory,
    'distribution.zip'
  );

  try {
    await buildArchive(temporaryArchive);

    const metadata = lstatSync(temporaryArchive);

    if (
      !metadata.isFile() ||
      metadata.isSymbolicLink() ||
      metadata.size === 0
    ) {
      throw new Error('Generated archive is invalid');
    }

    // Publication must wait until verification completes.
    const verification = await verifyArchive(
      temporaryArchive
    );

    const verifiedMetadata = lstatSync(
      temporaryArchive
    );

    if (
      !verifiedMetadata.isFile() ||
      verifiedMetadata.isSymbolicLink() ||
      verifiedMetadata.dev !== metadata.dev ||
      verifiedMetadata.ino !== metadata.ino ||
      verifiedMetadata.size !== metadata.size ||
      verifiedMetadata.mtimeMs !== metadata.mtimeMs ||
      verifiedMetadata.ctimeMs !== metadata.ctimeMs
    ) {
      throw new Error(
        'Generated archive changed during verification'
      );
    }

    // Atomic publication without replacing existing files.
    linkSync(temporaryArchive, destination);

    return {
      path: destination,
      size: verifiedMetadata.size,
      verification,
    };
  } finally {
    rmSync(temporaryDirectory, {
      recursive: true,
      force: true,
    });
  }
}
