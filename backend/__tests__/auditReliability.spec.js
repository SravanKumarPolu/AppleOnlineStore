import { describe, it, expect } from '@jest/globals';

import {
  auditExitCode,
  summarize,
} from '../scripts/audit-dangling-blobs.mjs';

import { runGit } from '../scripts/lib/safe-git.mjs';

describe('Credential audit reliability', () => {
  const cleanReport = () => ({
    live: [],
    unverifiable: [],
  });

  it('returns success for a complete clean audit', () => {
    expect(auditExitCode(cleanReport(), [], 0)).toBe(0);
  });

  it('fails when current credentials are detected', () => {
    const report = {
      ...cleanReport(),
      live: [{ key: 'JWT_SECRET' }],
    };

    expect(auditExitCode(report, [], 0)).toBe(1);
  });

  it('fails when credentials cannot be verified', () => {
    const report = {
      ...cleanReport(),
      unverifiable: [{ key: 'JWT_SECRET' }],
    };

    expect(auditExitCode(report, [], 0)).toBe(1);
  });

  it('fails for credential-shaped patterns without assignments', () => {
    const blobs = [{
      patterns: ['private-key'],
    }];

    expect(auditExitCode(cleanReport(), blobs, 0)).toBe(1);
  });

  it('reports an incomplete audit when blobs are skipped', () => {
    expect(auditExitCode(cleanReport(), [], 1)).toBe(2);
  });

  it('does not report success when findings and skipped blobs coexist', () => {
    const report = {
      ...cleanReport(),
      live: [{ key: 'JWT_SECRET' }],
    };

    expect(auditExitCode(report, [], 2)).toBe(2);
  });

  it.each([
    -1,
    1.5,
    NaN,
    Infinity,
    '1',
  ])('rejects invalid skipped blob count: %p', (value) => {
    expect(() =>
      auditExitCode(cleanReport(), [], value)
    ).toThrow(TypeError);
  });

  it('sorts states, blob identifiers and lengths consistently', () => {
    const report = summarize([
      {
        sha: 'bbbbbbbb12345678',
        rows: [{
          key: 'JWT_SECRET',
          identifier: false,
          state: 'STALE',
          length: 20,
        }],
      },
      {
        sha: 'aaaaaaaa12345678',
        rows: [{
          key: 'JWT_SECRET',
          identifier: false,
          state: 'LIVE',
          length: 5,
        }],
      },
    ], true);

    expect(report.keys[0].states).toEqual(['LIVE', 'STALE']);
    expect(report.keys[0].blobs).toEqual(['aaaaaaaa', 'bbbbbbbb']);
    expect(report.keys[0].lengths).toEqual([5, 20]);
  });

  it('does not expose raw child-process errors', () => {
    let caught;

    try {
      runGit(['--invalid-test-option'], {
        cwd: process.cwd(),
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught.message)
      .toBe('Git command could not complete safely');

    expect(caught).not.toHaveProperty('stdout');
    expect(caught).not.toHaveProperty('stderr');
    expect(caught).not.toHaveProperty('cause');
  });
});
