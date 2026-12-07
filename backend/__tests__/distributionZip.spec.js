import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from '@jest/globals';

import {
  mkdtempSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
  symlinkSync,
  rmSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runGit } from '../scripts/lib/safe-git.mjs';

import {
  resolveDistributionCommit,
  listDistributionCommitFiles,
} from '../scripts/lib/distribution-snapshot.mjs';

import {
  createExpectedArchiveIndex,
  verifyDistributionZip,
} from '../scripts/lib/distribution-zip.mjs';

const oid = 'a'.repeat(40);

function entry(path, overrides = {}) {
  return {
    path,
    oid,
    regular: true,
    type: 'blob',
    mode: '100644',
    ...overrides,
  };
}

describe('Expected ZIP snapshot validation', () => {
  it('indexes expected files and parent directories', () => {
    const index = createExpectedArchiveIndex([
      entry('backend/src/app.js'),
      entry('README.md'),
    ]);

    expect(index.files.size).toBe(2);

    expect(index.files.get('README.md')).toBe(oid);

    expect([...index.directories]).toEqual([
      'backend',
      'backend/src',
    ]);
  });

  it('rejects duplicate snapshot paths', () => {
    expect(() =>
      createExpectedArchiveIndex([
        entry('app.js'),
        entry('app.js'),
      ])
    ).toThrow(/Duplicate/);
  });

  it('rejects conflicting directory and file paths', () => {
    expect(() =>
      createExpectedArchiveIndex([
        entry('backend'),
        entry('backend/app.js'),
      ])
    ).toThrow(/Conflicting/);
  });

  it('rejects snapshot symbolic links', () => {
    expect(() =>
      createExpectedArchiveIndex([
        entry('linked.txt', {
          regular: false,
          mode: '120000',
        }),
      ])
    ).toThrow(/Unsupported/);
  });

  it('rejects snapshot submodules', () => {
    expect(() =>
      createExpectedArchiveIndex([
        entry('module', {
          regular: false,
          type: 'commit',
          mode: '160000',
        }),
      ])
    ).toThrow(/Unsupported/);
  });

  it('rejects unsafe snapshot paths', () => {
    expect(() =>
      createExpectedArchiveIndex([
        entry('../outside.txt'),
      ])
    ).toThrow();
  });

  it('rejects an invalid Git blob identifier', () => {
    expect(() =>
      createExpectedArchiveIndex([
        entry('app.js', { oid: 'HEAD' }),
      ])
    ).toThrow();
  });

  it('rejects invalid snapshot input', () => {
    expect(() =>
      createExpectedArchiveIndex(null)
    ).toThrow();
  });

  it('supports empty snapshots', () => {
    const index = createExpectedArchiveIndex([]);

    expect(index.files.size).toBe(0);
    expect(index.directories.size).toBe(0);
  });
});

describe('Generated ZIP content verification', () => {
  let sandbox;
  let repo;
  let archivePath;

  function git(args) {
    return runGit(args, {
      cwd: repo,
    });
  }

  function write(path, contents) {
    const segments = path.split('/');
    segments.pop();

    if (segments.length) {
      mkdirSync(join(repo, ...segments), {
        recursive: true,
      });
    }

    writeFileSync(join(repo, path), contents);
  }

  function commit(message = 'synthetic fixture') {
    git(['add', '-A']);
    git(['commit', '-qm', message]);

    return resolveDistributionCommit(repo);
  }

  function snapshot(commitId) {
    return listDistributionCommitFiles(
      repo,
      commitId
    );
  }

  function archive(commitId) {
    git([
      'archive',
      '--format=zip',
      `--output=${archivePath}`,
      commitId,
    ]);
  }

  function verify(entries) {
    return verifyDistributionZip({
      archivePath,
      entries,
    });
  }

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-zip-verification-')
      )
    );

    repo = join(sandbox, 'repository');
    archivePath = join(sandbox, 'fixture.zip');

    mkdirSync(repo);

    git(['init', '--quiet']);

    git([
      'config',
      'user.email',
      'zip@test.example',
    ]);

    git([
      'config',
      'user.name',
      'ZIP Verification Test',
    ]);

    write(
      'README.md',
      '# Synthetic ZIP fixture\n'
    );

    commit();
  });

  afterEach(() => {
    if (sandbox) {
      rmSync(sandbox, {
        recursive: true,
        force: true,
      });
    }
  });

  it('verifies an archive generated from the expected commit', async () => {
    const commitId = resolveDistributionCommit(repo);

    archive(commitId);

    const result = await verify(snapshot(commitId));

    expect(result.verifiedFiles).toBe(1);
    expect(result.totalBytes).toBeGreaterThan(0);
  });

  it('verifies nested directories and files', async () => {
    write('backend/src/app.js', 'export const ok = true;');

    const commitId = commit();

    archive(commitId);

    const result = await verify(snapshot(commitId));

    expect(result.verifiedFiles).toBe(2);
    expect(result.inspectedEntries).toBeGreaterThan(2);
  });

  it('verifies binary file content byte for byte', async () => {
    write(
      'assets/image.png',
      Buffer.from([0, 1, 2, 127, 128, 255])
    );

    const commitId = commit();

    archive(commitId);

    const result = await verify(snapshot(commitId));

    expect(result.verifiedFiles).toBe(2);
  });

  it('verifies empty files correctly', async () => {
    write('empty.txt', '');

    const commitId = commit();

    archive(commitId);

    const result = await verify(snapshot(commitId));

    expect(result.verifiedFiles).toBe(2);
  });

  it('verifies UTF-8 source content correctly', async () => {
    write(
      'unicode.txt',
      'NovaCart — synthetic UTF-8 fixture\n'
    );

    const commitId = commit();

    archive(commitId);

    const result = await verify(snapshot(commitId));

    expect(result.verifiedFiles).toBe(2);
  });

  it('rejects modified content from another commit', async () => {
    const original = resolveDistributionCommit(repo);

    write('README.md', 'Modified content\n');

    const modified = commit();

    archive(modified);

    await expect(
      verify(snapshot(original))
    ).rejects.toThrow();
  });

  it('rejects unexpected archived files', async () => {
    const original = resolveDistributionCommit(repo);

    write('unexpected.txt', 'synthetic fixture');

    const modified = commit();

    archive(modified);

    await expect(
      verify(snapshot(original))
    ).rejects.toThrow();
  });

  it('rejects missing archived files', async () => {
    write('required.txt', 'required fixture');

    const original = commit();

    unlinkSync(join(repo, 'required.txt'));

    const modified = commit();

    archive(modified);

    await expect(
      verify(snapshot(original))
    ).rejects.toThrow(/missing expected files/);
  });

  it('rejects export-ignore archive transformations', async () => {
    write(
      '.gitattributes',
      'README.md export-ignore\n'
    );

    const commitId = commit();

    archive(commitId);

    await expect(
      verify(snapshot(commitId))
    ).rejects.toThrow();
  });

  it('rejects export-subst archive transformations', async () => {
    write(
      '.gitattributes',
      'metadata.txt export-subst\n'
    );

    write(
      'metadata.txt',
      'Commit: $Format:%H$\n'
    );

    const commitId = commit();

    archive(commitId);

    await expect(
      verify(snapshot(commitId))
    ).rejects.toThrow();
  });

  it('rejects an unexpected archived symbolic link', async () => {
    const original = resolveDistributionCommit(repo);

    symlinkSync(
      'README.md',
      join(repo, 'linked.txt')
    );

    const modified = commit();

    archive(modified);

    await expect(
      verify(snapshot(original))
    ).rejects.toThrow();
  });

  it('rejects a malformed ZIP file', async () => {
    const commitId = resolveDistributionCommit(repo);

    writeFileSync(
      archivePath,
      'not a ZIP archive'
    );

    await expect(
      verify(snapshot(commitId))
    ).rejects.toThrow();
  });

  it('rejects a missing ZIP file', async () => {
    const commitId = resolveDistributionCommit(repo);

    await expect(
      verify(snapshot(commitId))
    ).rejects.toThrow();
  });
});
