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
  rmSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runGit } from '../scripts/lib/safe-git.mjs';

import {
  requireBlobReference,
  resolveCredentialBlob,
  readCredentialBlob,
  readCredentialEnvFile,
  readFlagValue,
} from '../scripts/lib/credential-input.mjs';

describe('Credential blob reference validation', () => {
  it('accepts an abbreviated hexadecimal reference', () => {
    expect(requireBlobReference('abcdef12')).toBe('abcdef12');
  });

  it('accepts a full hexadecimal reference', () => {
    const sha = 'a'.repeat(40);

    expect(requireBlobReference(sha)).toBe(sha);
  });

  it.each([
    [null],
    [undefined],
    [123],
    [{}],
    [[]],
    [''],
    ['HEAD'],
    ['main'],
    ['HEAD~1'],
    ['--help'],
    ['--batch'],
    ['abcdef'],
    ['a'.repeat(41)],
    ['g'.repeat(40)],
    ['abcdef12^{tree}'],
    ['abcdef12; echo test'],
    ['../.git/config'],
    ['abcdef12\n'],
  ])('rejects invalid blob reference: %p', (value) => {
    expect(() => requireBlobReference(value)).toThrow(TypeError);
  });
});

describe('Credential CLI option validation', () => {
  it('returns a supplied option value', () => {
    expect(
      readFlagValue(['--exposed-blob', 'abcdef12'], '--exposed-blob')
    ).toBe('abcdef12');
  });

  it('returns null for an absent option', () => {
    expect(readFlagValue([], '--env')).toBeNull();
  });

  it('rejects a missing option value', () => {
    expect(() =>
      readFlagValue(['--env'], '--env')
    ).toThrow(/Missing value/);
  });

  it('rejects another option used as a value', () => {
    expect(() =>
      readFlagValue(['--env', '--only'], '--env')
    ).toThrow(/Missing value/);
  });

  it('rejects duplicate options', () => {
    expect(() =>
      readFlagValue(
        ['--env', '.env', '--env', '.env.test'],
        '--env'
      )
    ).toThrow(/Duplicate option/);
  });
});

describe('Credential input integration with synthetic Git objects', () => {
  let repository;

  beforeEach(() => {
    repository = realpathSync(
      mkdtempSync(join(tmpdir(), 'novacart-credential-test-'))
    );

    runGit(['init', '--quiet'], {
      cwd: repository,
    });
  });

  afterEach(() => {
    if (repository) {
      rmSync(repository, {
        recursive: true,
        force: true,
      });
    }
  });

  function createBlob(name, content) {
    const file = join(repository, name);

    writeFileSync(file, content);

    return runGit([
      'hash-object',
      '-w',
      '--',
      name,
    ], {
      cwd: repository,
    }).trim();
  }

  it('resolves an actual synthetic blob by abbreviated SHA', () => {
    const sha = createBlob(
      'fixture.txt',
      'test-fixture-content'
    );

    expect(
      resolveCredentialBlob(sha.slice(0, 8), repository)
    ).toBe(sha);
  });

  it('reads a synthetic credential blob', () => {
    const content = 'JWT_SECRET=test-synthetic-fixture';

    const sha = createBlob('fixture.txt', content);

    const result = readCredentialBlob(sha, repository);

    expect(result.sha).toBe(sha);
    expect(result.text).toBe(content);
  });

  it('rejects a tree object instead of reading it as a blob', () => {
    const tree = runGit(['write-tree'], {
      cwd: repository,
    }).trim();

    expect(() =>
      resolveCredentialBlob(tree, repository)
    ).toThrow();
  });

  it('rejects an oversized synthetic credential blob', () => {
    const sha = createBlob(
      'large.txt',
      Buffer.alloc(1024 * 1024 + 1, 'x')
    );

    expect(() =>
      readCredentialBlob(sha, repository)
    ).toThrow(/blob size/);
  });

  it('rejects an unknown blob identifier', () => {
    expect(() =>
      readCredentialBlob('f'.repeat(40), repository)
    ).toThrow();
  });

  it('reads an allowed synthetic environment file', () => {
    const file = join(repository, '.env.test');
    const content = 'JWT_SECRET=test-fixture-value';

    writeFileSync(file, content);

    expect(
      readCredentialEnvFile(file, repository)
    ).toBe(content);
  });

  it('rejects a missing environment file', () => {
    expect(() =>
      readCredentialEnvFile(
        join(repository, '.env.missing'),
        repository
      )
    ).toThrow(/unavailable/);
  });
});
