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
  resolveAuditEnvPath,
} from '../scripts/audit-dangling-blobs.mjs';

describe('Audit environment path security', () => {
  let sandbox;
  let repository;
  let outside;

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(join(tmpdir(), 'novacart-audit-test-'))
    );

    repository = join(sandbox, 'repository');
    outside = join(sandbox, 'outside');

    mkdirSync(repository);
    mkdirSync(outside);
    mkdirSync(join(repository, 'backend'));

    writeFileSync(
      join(repository, 'backend', '.env'),
      'JWT_SECRET=test-fixture-value'
    );

    writeFileSync(
      join(outside, '.env'),
      'JWT_SECRET=test-outside-fixture'
    );
  });

  afterEach(() => {
    if (sandbox) {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('accepts an environment file inside the repository', () => {
    const file = join(repository, 'backend', '.env');

    expect(resolveAuditEnvPath(file, repository))
      .toBe(realpathSync(file));
  });

  it('accepts a named environment variant', () => {
    const file = join(repository, 'backend', '.env.test');

    writeFileSync(file, 'NODE_ENV=test');

    expect(resolveAuditEnvPath(file, repository))
      .toBe(realpathSync(file));
  });

  it('returns null for a missing environment file', () => {
    const file = join(repository, 'backend', '.env.missing');

    expect(resolveAuditEnvPath(file, repository)).toBeNull();
  });

  it('rejects an environment file outside the repository', () => {
    expect(() =>
      resolveAuditEnvPath(join(outside, '.env'), repository)
    ).toThrow(/inside repository/);
  });

  it('rejects directory traversal outside the repository', () => {
    const file = `${repository}/../outside/.env`;

    expect(() =>
      resolveAuditEnvPath(file, repository)
    ).toThrow(/inside repository/);
  });

  it('rejects a symbolic-link environment file', () => {
    const link = join(repository, '.env.link');

    symlinkSync(join(outside, '.env'), link);

    expect(() =>
      resolveAuditEnvPath(link, repository)
    ).toThrow(/Symbolic-link/);
  });

  it('rejects a symbolic-link directory escaping the repository', () => {
    const link = join(repository, 'linked-directory');

    symlinkSync(outside, link);

    expect(() =>
      resolveAuditEnvPath(join(link, '.env'), repository)
    ).toThrow(/escapes repository/);
  });

  it('rejects non-environment files', () => {
    const file = join(repository, 'config.txt');

    writeFileSync(file, 'test fixture');

    expect(() =>
      resolveAuditEnvPath(file, repository)
    ).toThrow(/requires an environment file/);
  });

  it('rejects a directory named like an environment file', () => {
    const directory = join(repository, '.env.directory');

    mkdirSync(directory);

    expect(() =>
      resolveAuditEnvPath(directory, repository)
    ).toThrow(/regular file/);
  });

  it('rejects oversized environment files', () => {
    const file = join(repository, '.env.large');

    writeFileSync(file, Buffer.alloc(1024 * 1024 + 1));

    expect(() =>
      resolveAuditEnvPath(file, repository)
    ).toThrow(/size limit/);
  });

  it.each([
    null,
    undefined,
    '',
    '   ',
    {},
    [],
    'invalid\0path',
  ])('rejects malformed path input: %p', (value) => {
    expect(() =>
      resolveAuditEnvPath(value, repository)
    ).toThrow(TypeError);
  });
});
