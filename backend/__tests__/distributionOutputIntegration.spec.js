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
  readFileSync,
  existsSync,
  symlinkSync,
  readdirSync,
  rmSync,
} from 'node:fs';

import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runGit } from '../scripts/lib/safe-git.mjs';

const script = fileURLToPath(
  new URL(
    '../scripts/verify-distribution.mjs',
    import.meta.url
  )
);

describe('Distribution archive output CLI integration', () => {
  let sandbox;
  let repo;
  let output;

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-output-integration-')
      )
    );

    repo = join(sandbox, 'repository');
    output = join(sandbox, 'release.zip');

    mkdirSync(repo);

    runGit(['init', '--quiet'], {
      cwd: repo,
    });

    runGit([
      'config',
      'user.email',
      'distribution@test.example',
    ], {
      cwd: repo,
    });

    runGit([
      'config',
      'user.name',
      'Distribution Test',
    ], {
      cwd: repo,
    });

    writeFileSync(
      join(repo, 'README.md'),
      '# Synthetic distribution fixture\n'
    );

    runGit(['add', 'README.md'], {
      cwd: repo,
    });

    runGit(['commit', '-qm', 'fixture'], {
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

  function run(outputPath) {
    return spawnSync(
      process.execPath,
      [
        script,
        '--root',
        repo,
        '--out',
        outputPath,
      ],
      {
        cwd: repo,
        encoding: 'utf8',
        timeout: 30000,
      }
    );
  }

  function temporaryDirectories() {
    return readdirSync(sandbox).filter(
      (name) => name.startsWith('.novacart-archive-')
    );
  }

  it('creates a real ZIP archive at a new destination', () => {
    const result = run(output);

    expect(result.status).toBe(0);
    expect(existsSync(output)).toBe(true);

    const signature = readFileSync(output)
      .subarray(0, 4)
      .toString('hex');

    expect(signature).toBe('504b0304');
    expect(temporaryDirectories()).toEqual([]);
  });

  it('never overwrites an existing output file', () => {
    writeFileSync(output, 'protected fixture');

    const result = run(output);

    expect(result.status).toBe(2);

    expect(readFileSync(output, 'utf8'))
      .toBe('protected fixture');

    expect(temporaryDirectories()).toEqual([]);
  });

  it('rejects a symbolic-link output destination', () => {
    const target = join(sandbox, 'protected.txt');

    writeFileSync(target, 'protected fixture');
    symlinkSync(target, output);

    const result = run(output);

    expect(result.status).toBe(2);

    expect(readFileSync(target, 'utf8'))
      .toBe('protected fixture');

    expect(temporaryDirectories()).toEqual([]);
  });

  it('rejects a dangling symbolic-link destination', () => {
    const target = join(sandbox, 'missing.txt');

    symlinkSync(target, output);

    const result = run(output);

    expect(result.status).toBe(2);
    expect(existsSync(target)).toBe(false);
  });

  it('rejects an unsupported output extension', () => {
    const destination = join(sandbox, 'release.txt');

    const result = run(destination);

    expect(result.status).toBe(2);
    expect(existsSync(destination)).toBe(false);
  });

  it('rejects a missing destination parent directory', () => {
    const parent = join(sandbox, 'missing-directory');
    const destination = join(parent, 'release.zip');

    const result = run(destination);

    expect(result.status).toBe(2);
    expect(existsSync(parent)).toBe(false);
  });

  it('returns a sanitized output failure message', () => {
    writeFileSync(output, 'protected fixture');

    const result = run(output);

    expect(result.status).toBe(2);

    expect(result.stderr).toContain(
      'Distribution verification could not complete safely.'
    );

    expect(result.stderr).not.toContain('Error:');
    expect(result.stderr).not.toContain(output);
  });

  it('does not publish an archive from a dirty repository', () => {
    writeFileSync(
      join(repo, 'README.md'),
      'uncommitted fixture'
    );

    const result = run(output);

    expect(result.status).toBe(1);
    expect(existsSync(output)).toBe(false);
    expect(temporaryDirectories()).toEqual([]);
  });
});
