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
  writeFileSync,
  symlinkSync,
  rmSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runGit } from '../scripts/lib/safe-git.mjs';

import {
  requireDistributionObjectId,
  resolveDistributionCommit,
  parseDistributionTree,
  listDistributionCommitFiles,
  readDistributionBlob,
} from '../scripts/lib/distribution-snapshot.mjs';

const oid = 'a'.repeat(40);

describe('Distribution Git object validation', () => {
  it('accepts a complete Git object identifier', () => {
    expect(requireDistributionObjectId(oid)).toBe(oid);
  });

  it.each([
    [null],
    [undefined],
    [123],
    [{}],
    [''],
    ['HEAD'],
    ['HEAD~1'],
    ['--help'],
    ['abcdef1'],
    ['z'.repeat(40)],
    ['a'.repeat(41)],
    ['../outside'],
  ])('rejects unsafe Git object references: %p', (value) => {
    expect(() =>
      requireDistributionObjectId(value)
    ).toThrow(TypeError);
  });
});

describe('Distribution Git tree validation', () => {
  it('parses a regular committed source file', () => {
    const entries = parseDistributionTree(
      `100644 blob ${oid}\tbackend/app.js\0`
    );

    expect(entries).toEqual([
      {
        mode: '100644',
        type: 'blob',
        oid,
        path: 'backend/app.js',
        regular: true,
      },
    ]);
  });

  it('accepts an executable regular file', () => {
    const entries = parseDistributionTree(
      `100755 blob ${oid}\tscripts/start.sh\0`
    );

    expect(entries[0].regular).toBe(true);
  });

  it('identifies symbolic links as nonregular entries', () => {
    const entries = parseDistributionTree(
      `120000 blob ${oid}\tlinked.txt\0`
    );

    expect(entries[0].regular).toBe(false);
  });

  it('identifies Git submodules as nonregular entries', () => {
    const entries = parseDistributionTree(
      `160000 commit ${oid}\tmodules/example\0`
    );

    expect(entries[0].regular).toBe(false);
  });

  it('accepts an empty Git tree', () => {
    expect(parseDistributionTree('')).toEqual([]);
  });

  it('rejects incomplete tree output', () => {
    expect(() =>
      parseDistributionTree(
        `100644 blob ${oid}\tapp.js`
      )
    ).toThrow(/Incomplete/);
  });

  it('rejects malformed tree entries', () => {
    expect(() =>
      parseDistributionTree('invalid entry\0')
    ).toThrow(/Invalid/);
  });

  it('rejects tree path traversal', () => {
    expect(() =>
      parseDistributionTree(
        `100644 blob ${oid}\t../outside.txt\0`
      )
    ).toThrow();
  });

  it('rejects duplicate tree paths', () => {
    const entry = `100644 blob ${oid}\tapp.js\0`;

    expect(() =>
      parseDistributionTree(entry + entry)
    ).toThrow(/Duplicate/);
  });
});

describe('Immutable Git snapshot integration', () => {
  let repo;

  function git(args) {
    return runGit(args, { cwd: repo });
  }

  beforeEach(() => {
    repo = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-snapshot-')
      )
    );

    git(['init', '--quiet']);

    git([
      'config',
      'user.email',
      'snapshot@test.example',
    ]);

    git([
      'config',
      'user.name',
      'Snapshot Test',
    ]);

    writeFileSync(
      join(repo, 'README.md'),
      'original committed fixture\n'
    );

    git(['add', 'README.md']);
    git(['commit', '-qm', 'initial fixture']);
  });

  afterEach(() => {
    if (repo) {
      rmSync(repo, {
        recursive: true,
        force: true,
      });
    }
  });

  it('resolves HEAD to a full immutable commit identifier', () => {
    const commit = resolveDistributionCommit(repo);

    expect(commit).toMatch(/^[a-f0-9]{40}$/);
    expect(commit).toBe(git(['rev-parse', 'HEAD']).trim());
  });

  it('lists committed files independently of untracked files', () => {
    writeFileSync(
      join(repo, 'untracked.txt'),
      'untracked fixture'
    );

    const commit = resolveDistributionCommit(repo);

    const files = listDistributionCommitFiles(
      repo,
      commit
    );

    expect(files.map((file) => file.path))
      .toEqual(['README.md']);
  });

  it('reads committed content instead of modified working-tree content', () => {
    const commit = resolveDistributionCommit(repo);

    writeFileSync(
      join(repo, 'README.md'),
      'modified working-tree fixture\n'
    );

    const [entry] = listDistributionCommitFiles(
      repo,
      commit
    );

    expect(
      readDistributionBlob(repo, entry.oid)
    ).toBe('original committed fixture\n');
  });

  it('retains the original snapshot after HEAD changes', () => {
    const originalCommit = resolveDistributionCommit(repo);

    writeFileSync(
      join(repo, 'README.md'),
      'new committed fixture\n'
    );

    git(['add', 'README.md']);
    git(['commit', '-qm', 'second fixture']);

    const newCommit = resolveDistributionCommit(repo);

    expect(newCommit).not.toBe(originalCommit);

    const [originalEntry] = listDistributionCommitFiles(
      repo,
      originalCommit
    );

    expect(
      readDistributionBlob(repo, originalEntry.oid)
    ).toBe('original committed fixture\n');
  });

  it('identifies symbolic links in committed Git trees', () => {
    symlinkSync(
      'README.md',
      join(repo, 'linked.md')
    );

    git(['add', 'linked.md']);
    git(['commit', '-qm', 'symbolic link fixture']);

    const entries = listDistributionCommitFiles(
      repo,
      resolveDistributionCommit(repo)
    );

    const link = entries.find(
      (entry) => entry.path === 'linked.md'
    );

    expect(link.mode).toBe('120000');
    expect(link.regular).toBe(false);
  });

  it('rejects a nonexistent Git object', () => {
    expect(() =>
      readDistributionBlob(repo, '0'.repeat(40))
    ).toThrow();
  });

  it('rejects a commit object when reading a blob', () => {
    const commit = resolveDistributionCommit(repo);

    expect(() =>
      readDistributionBlob(repo, commit)
    ).toThrow();
  });
});
