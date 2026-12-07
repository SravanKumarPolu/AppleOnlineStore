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
  symlinkSync,
  rmSync,
} from 'node:fs';

import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runGit } from '../scripts/lib/safe-git.mjs';

import {
  verifyDistribution,
  verifyDistributionCommit,
} from '../scripts/verify-distribution.mjs';

const script = fileURLToPath(
  new URL(
    '../scripts/verify-distribution.mjs',
    import.meta.url
  )
);

describe('Immutable distribution snapshot integration', () => {
  let sandbox;
  let repo;
  let output;

  function git(args) {
    return runGit(args, {
      cwd: repo,
    });
  }

  function commit(message = 'fixture') {
    git(['add', '-A']);
    git(['commit', '-qm', message]);
    return git(['rev-parse', 'HEAD']).trim();
  }

  function runArchive() {
    return spawnSync(
      process.execPath,
      [
        script,
        '--root',
        repo,
        '--out',
        output,
      ],
      {
        cwd: repo,
        encoding: 'utf8',
        timeout: 30000,
      }
    );
  }

  function syntheticCredential() {
    const key = ['JWT', 'SECRET'].join('_');

    const value = [
      'Zx9Qw7Er5Ty2Ui4Op6',
      'As8Df0Gh1Jk3Lm',
    ].join('');

    return {
      value,
      content: `${key}=${value}\n`,
    };
  }

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-snapshot-integration-')
      )
    );

    repo = join(sandbox, 'repository');
    output = join(sandbox, 'release.zip');

    mkdirSync(repo);

    git(['init', '--quiet']);

    git([
      'config',
      'user.email',
      'snapshot@test.example',
    ]);

    git([
      'config',
      'user.name',
      'Snapshot Integration Test',
    ]);

    writeFileSync(
      join(repo, 'README.md'),
      '# Synthetic repository\n'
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

  it('verifies a clean committed Git snapshot', () => {
    const result = verifyDistributionCommit({
      root: repo,
    });

    expect(result.commit)
      .toBe(git(['rev-parse', 'HEAD']).trim());

    expect(result.checked).toBe(1);
    expect(result.findings).toEqual([]);
  });

  it('detects a credential in committed source', () => {
    const fixture = syntheticCredential();

    writeFileSync(
      join(repo, 'config.txt'),
      fixture.content
    );

    commit();

    const result = verifyDistributionCommit({
      root: repo,
    });

    expect(result.findings.length)
      .toBeGreaterThan(0);

    expect(JSON.stringify(result))
      .not.toContain(fixture.value);
  });

  it('rejects prohibited committed environment files', () => {
    writeFileSync(
      join(repo, '.env'),
      'synthetic fixture'
    );

    commit();

    const result = verifyDistributionCommit({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'env-file',
          path: '.env',
        }),
      ])
    );
  });

  it('rejects symbolic links in committed snapshots', () => {
    symlinkSync(
      'README.md',
      join(repo, 'linked.md')
    );

    commit();

    const result = verifyDistributionCommit({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unsafe-committed-file',
          path: 'linked.md',
        }),
      ])
    );
  });

  it('detects committed credentials hidden by assume-unchanged', () => {
    const fixture = syntheticCredential();

    writeFileSync(
      join(repo, 'config.txt'),
      fixture.content
    );

    commit();

    git([
      'update-index',
      '--assume-unchanged',
      'config.txt',
    ]);

    writeFileSync(
      join(repo, 'config.txt'),
      'safe working-tree fixture\n'
    );

    expect(
      git(['status', '--porcelain']).trim()
    ).toBe('');

    const workingTree = verifyDistribution({
      root: repo,
    });

    expect(workingTree.findings).toEqual([]);

    const snapshot = verifyDistributionCommit({
      root: repo,
    });

    expect(snapshot.findings.length)
      .toBeGreaterThan(0);

    const result = runArchive();

    expect(result.status).toBe(1);
    expect(existsSync(output)).toBe(false);

    expect(result.stderr)
      .not.toContain(fixture.value);
  });

  it('verifies the explicitly selected commit after HEAD changes', () => {
    const original = git([
      'rev-parse',
      'HEAD',
    ]).trim();

    writeFileSync(
      join(repo, '.env'),
      'synthetic unsafe fixture'
    );

    const next = commit();

    expect(next).not.toBe(original);

    const result = verifyDistributionCommit({
      root: repo,
      commit: original,
    });

    expect(result.commit).toBe(original);
    expect(result.findings).toEqual([]);
  });

  it('creates an archive from a verified clean commit', () => {
    const commitId = git([
      'rev-parse',
      'HEAD',
    ]).trim();

    const result = runArchive();

    expect(result.status).toBe(0);
    expect(existsSync(output)).toBe(true);

    expect(result.stdout)
      .toContain(commitId.slice(0, 12));
  });

  it('refuses to publish archives with export-ignore transformations', () => {
    writeFileSync(
      join(repo, '.gitattributes'),
      'README.md export-ignore\n'
    );

    commit();

    const result = runArchive();

    expect(result.status).toBe(2);
    expect(existsSync(output)).toBe(false);
  });

  it('refuses to publish archives with export-subst transformations', () => {
    writeFileSync(
      join(repo, '.gitattributes'),
      'metadata.txt export-subst\n'
    );

    writeFileSync(
      join(repo, 'metadata.txt'),
      'Commit: $Format:%H$\n'
    );

    commit();

    const result = runArchive();

    expect(result.status).toBe(2);
    expect(existsSync(output)).toBe(false);
  });

  it('reports ZIP integrity verification before successful publication', () => {
    const result = runArchive();

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      'ZIP integrity verified: 1 files'
    );

    expect(existsSync(output)).toBe(true);
  });

  it('rejects arbitrary Git expressions as explicit snapshots', () => {
    expect(() =>
      verifyDistributionCommit({
        root: repo,
        commit: 'HEAD~1',
      })
    ).toThrow(TypeError);
  });

  it('rejects unexpected binary content in a source file', () => {
    writeFileSync(
      join(repo, 'source.js'),
      Buffer.from([65, 0, 66])
    );

    commit();

    const result = verifyDistributionCommit({
      root: repo,
    });

    expect(result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'unexpected-binary-content',
          path: 'source.js',
        }),
      ])
    );
  });
});
