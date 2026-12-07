import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from '@jest/globals';

import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  realpathSync,
  rmSync,
  unlinkSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runGit } from '../scripts/lib/safe-git.mjs';

import {
  verifyDistribution,
  listTrackedFiles,
} from '../scripts/verify-distribution.mjs';

describe('Distribution security integration', () => {
  let sandbox;
  let repo;
  let outside;

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-dist-integration-')
      )
    );

    repo = join(sandbox, 'repository');
    outside = join(sandbox, 'outside');

    mkdirSync(repo);
    mkdirSync(outside);

    runGit(['init', '--quiet'], {
      cwd: repo,
    });

    writeFileSync(
      join(repo, 'README.md'),
      '# Synthetic distribution fixture\n'
    );

    writeFileSync(
      join(outside, 'external.txt'),
      'synthetic external file'
    );

    runGit(['add', 'README.md'], {
      cwd: repo,
    });
  });

  afterEach(() => {
    if (sandbox) {
      rmSync(sandbox, {
        recursive: true,
        force: true,
      });
    }
  });

  function stage(file) {
    runGit(['add', '--', file], {
      cwd: repo,
    });
  }

  it('accepts a valid tracked source file', () => {
    const result = verifyDistribution({
      root: repo,
    });

    expect(result.checked).toBe(1);
    expect(result.findings).toEqual([]);
  });

  it('rejects a tracked symbolic link pointing outside the repository', () => {
    symlinkSync(
      join(outside, 'external.txt'),
      join(repo, 'linked.txt')
    );

    stage('linked.txt');

    const result = verifyDistribution({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unsafe-tracked-file',
          path: 'linked.txt',
        }),
      ])
    );
  });

  it('rejects a symbolic link pointing inside the repository', () => {
    symlinkSync(
      join(repo, 'README.md'),
      join(repo, 'linked.md')
    );

    stage('linked.md');

    const result = verifyDistribution({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unsafe-tracked-file',
          path: 'linked.md',
        }),
      ])
    );
  });

  it('checks symbolic links before binary extension exclusions', () => {
    symlinkSync(
      join(outside, 'external.txt'),
      join(repo, 'image.png')
    );

    stage('image.png');

    const result = verifyDistribution({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unsafe-tracked-file',
          path: 'image.png',
        }),
      ])
    );
  });

  it('checks symbolic links before lock-file exclusions', () => {
    symlinkSync(
      join(outside, 'external.txt'),
      join(repo, 'package-lock.json')
    );

    stage('package-lock.json');

    const result = verifyDistribution({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unsafe-tracked-file',
          path: 'package-lock.json',
        }),
      ])
    );
  });

  it('rejects missing tracked files instead of silently passing', () => {
    unlinkSync(join(repo, 'README.md'));

    const result = verifyDistribution({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unsafe-tracked-file',
          path: 'README.md',
        }),
      ])
    );
  });

  it('rejects a non-repository root', () => {
    expect(() =>
      verifyDistribution({
        root: outside,
      })
    ).toThrow();
  });

  it('rejects an explicit repository subdirectory', () => {
    const subdirectory = join(repo, 'backend');

    mkdirSync(subdirectory);

    expect(() =>
      verifyDistribution({
        root: subdirectory,
      })
    ).toThrow();
  });

  it('returns tracked files in stable sorted order', () => {
    writeFileSync(join(repo, 'z.txt'), 'fixture');
    writeFileSync(join(repo, 'a.txt'), 'fixture');

    stage('z.txt');
    stage('a.txt');

    expect(listTrackedFiles(repo)).toEqual([
      'a.txt',
      'README.md',
      'z.txt',
    ]);
  });

  it('does not expose external file contents in findings', () => {
    symlinkSync(
      join(outside, 'external.txt'),
      join(repo, 'external-link.txt')
    );

    stage('external-link.txt');

    const result = verifyDistribution({
      root: repo,
    });

    expect(JSON.stringify(result))
      .not.toContain('synthetic external file');
  });
});
