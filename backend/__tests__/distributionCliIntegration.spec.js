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
  existsSync,
  rmSync,
} from 'node:fs';

import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runGit } from '../scripts/lib/safe-git.mjs';

const script = fileURLToPath(
  new URL(
    '../scripts/verify-distribution.mjs',
    import.meta.url
  )
);

describe('Distribution CLI argument integration', () => {
  let sandbox;
  let repo;
  let output;

  function git(args) {
    return runGit(args, {
      cwd: repo,
    });
  }

  function run(args, cwd = repo) {
    return spawnSync(
      process.execPath,
      [script, ...args],
      {
        cwd,
        encoding: 'utf8',
        timeout: 30000,
      }
    );
  }

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-cli-security-')
      )
    );

    repo = join(sandbox, 'repository');
    output = join(sandbox, 'release.zip');

    mkdirSync(repo);

    git(['init', '--quiet']);

    git([
      'config',
      'user.email',
      'distribution@test.example',
    ]);

    git([
      'config',
      'user.name',
      'Distribution CLI Test',
    ]);

    writeFileSync(
      join(repo, 'README.md'),
      '# Synthetic repository fixture\n'
    );

    git(['add', 'README.md']);
    git(['commit', '-qm', 'fixture']);
  });

  afterEach(() => {
    if (sandbox) {
      rmSync(sandbox, {
        recursive: true,
        force: true,
      });
    }
  });

  it('supports help outside a Git repository', () => {
    const result = run(['--help'], sandbox);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
  });

  it('supports the short help option', () => {
    const result = run(['-h'], sandbox);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
  });

  it('defaults to check mode', () => {
    const result = run([]);

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/clean/i);
    expect(existsSync(output)).toBe(false);
  });

  it('accepts explicit check mode', () => {
    const result = run([
      '--root',
      repo,
      '--check',
    ]);

    expect(result.status).toBe(0);
  });

  it('accepts valid archive creation arguments', () => {
    const result = run([
      '--root',
      repo,
      '--out',
      output,
    ]);

    expect(result.status).toBe(0);
    expect(existsSync(output)).toBe(true);
    expect(result.stdout).toContain(
      'ZIP integrity verified'
    );
  });

  it.each([
    [['--unknown']],
    [['unexpected']],
    [['--root']],
    [['--out']],
    [['--out', '--check']],
    [['--check', '--check']],
    [['--help', '--check']],
  ])('rejects invalid CLI arguments: %p', (args) => {
    const result = run(args);

    expect(result.status).toBe(2);

    expect(result.stderr).toContain(
      'Distribution verification could not complete safely.'
    );

    expect(result.stderr).not.toContain('Error:');
    expect(existsSync(output)).toBe(false);
  });

  it('rejects conflicting check and archive operations', () => {
    const result = run([
      '--check',
      '--out',
      output,
    ]);

    expect(result.status).toBe(2);
    expect(existsSync(output)).toBe(false);
  });

  it('rejects duplicate archive destinations', () => {
    const secondOutput = join(
      sandbox,
      'second.zip'
    );

    const result = run([
      '--out',
      output,
      '--out',
      secondOutput,
    ]);

    expect(result.status).toBe(2);
    expect(existsSync(output)).toBe(false);
    expect(existsSync(secondOutput)).toBe(false);
  });

  it('does not disclose invalid argument values', () => {
    const fabricated = 'synthetic-sensitive-argument';

    const result = run([
      '--unsupported',
      fabricated,
    ]);

    expect(result.status).toBe(2);

    expect(result.stderr)
      .not.toContain(fabricated);

    expect(result.stdout)
      .not.toContain(fabricated);
  });
});
