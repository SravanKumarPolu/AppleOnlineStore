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
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  isInsideDirectory,
  resolveDistributionRoot,
  requireTrackedPath,
  resolveTrackedFile,
} from '../scripts/lib/distribution-paths.mjs';

import { runGit } from '../scripts/lib/safe-git.mjs';

describe('Distribution tracked path security', () => {
  it('accepts a normal repository-relative path', () => {
    expect(
      requireTrackedPath('backend/src/app.js')
    ).toBe('backend/src/app.js');
  });

  it('accepts a legitimate environment template path', () => {
    expect(
      requireTrackedPath('backend/.env.example')
    ).toBe('backend/.env.example');
  });

  it.each([
    [null],
    [undefined],
    [123],
    [{}],
    [[]],
    [''],
    ['   '],
    ['../outside.txt'],
    ['backend/../../outside.txt'],
    ['/etc/passwd'],
    ['C:/Windows/system.ini'],
    ['C:\\Windows\\system.ini'],
    ['backend\\src\\app.js'],
    ['backend//app.js'],
    ['./app.js'],
    ['backend/./app.js'],
    ['.git/config'],
    ['backend/.GIT/config'],
    ['backend/file\0.txt'],
    ['backend/file\n.txt'],
    ['backend/file\r.txt'],
  ])('rejects unsafe tracked paths: %p', (value) => {
    expect(() =>
      requireTrackedPath(value)
    ).toThrow(TypeError);
  });
});

describe('Distribution filesystem containment', () => {
  let sandbox;
  let repo;
  let outside;

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-distribution-security-')
      )
    );

    repo = join(sandbox, 'repository');
    outside = join(sandbox, 'outside');

    mkdirSync(repo);
    mkdirSync(outside);
    mkdirSync(join(repo, 'backend'));

    writeFileSync(
      join(repo, 'backend', 'app.js'),
      'export const test = true;'
    );

    writeFileSync(
      join(outside, 'fixture.txt'),
      'synthetic external fixture'
    );

    runGit(['init', '--quiet'], {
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

  it('resolves a valid repository root', () => {
    expect(
      resolveDistributionRoot(repo)
    ).toBe(repo);
  });

  it('rejects a non-repository directory', () => {
    expect(() =>
      resolveDistributionRoot(outside)
    ).toThrow();
  });

  it('rejects a repository subdirectory as the explicit root', () => {
    expect(() =>
      resolveDistributionRoot(join(repo, 'backend'))
    ).toThrow(/top level/);
  });

  it('rejects a regular file as the repository root', () => {
    expect(() =>
      resolveDistributionRoot(
        join(repo, 'backend', 'app.js')
      )
    ).toThrow(/directory/);
  });

  it('recognizes a file inside the repository', () => {
    expect(
      isInsideDirectory(
        repo,
        join(repo, 'backend', 'app.js')
      )
    ).toBe(true);
  });

  it('rejects a sibling directory', () => {
    expect(
      isInsideDirectory(repo, outside)
    ).toBe(false);
  });

  it('does not consider the root itself a contained file', () => {
    expect(
      isInsideDirectory(repo, repo)
    ).toBe(false);
  });

  it('resolves a regular tracked file', () => {
    expect(
      resolveTrackedFile(repo, 'backend/app.js')
    ).toBe(join(repo, 'backend', 'app.js'));
  });

  it('rejects a missing file', () => {
    expect(() =>
      resolveTrackedFile(repo, 'backend/missing.js')
    ).toThrow();
  });

  it('rejects a directory instead of a regular file', () => {
    expect(() =>
      resolveTrackedFile(repo, 'backend')
    ).toThrow(/regular file/);
  });

  it('rejects a symbolic link pointing outside the repository', () => {
    symlinkSync(
      join(outside, 'fixture.txt'),
      join(repo, 'external.txt')
    );

    expect(() =>
      resolveTrackedFile(repo, 'external.txt')
    ).toThrow(/Symbolic links/);
  });

  it('rejects a symbolic link pointing inside the repository', () => {
    symlinkSync(
      join(repo, 'backend', 'app.js'),
      join(repo, 'internal.js')
    );

    expect(() =>
      resolveTrackedFile(repo, 'internal.js')
    ).toThrow(/Symbolic links/);
  });

  it('rejects a symbolic-link parent directory', () => {
    symlinkSync(
      outside,
      join(repo, 'linked-directory'),
      'dir'
    );

    expect(() =>
      resolveTrackedFile(
        repo,
        'linked-directory/fixture.txt'
      )
    ).toThrow(/Symbolic links/);
  });

  it('rejects traversal before reading a file', () => {
    expect(() =>
      resolveTrackedFile(repo, '../outside/fixture.txt')
    ).toThrow(TypeError);
  });
});
