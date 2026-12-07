import {
  describe,
  it,
  expect,
} from '@jest/globals';

import {
  resolveGitExecutable,
  createSafeGitEnvironment,
  runGit,
} from '../scripts/lib/safe-git.mjs';

describe('Secure Git execution', () => {
  it('resolves Git from an approved absolute path', () => {
    expect([
      '/usr/bin/git',
      '/bin/git',
    ]).toContain(resolveGitExecutable());
  });

  it('uses a restricted executable search path', () => {
    const env = createSafeGitEnvironment();

    expect(env.PATH).toBe('/usr/bin:/bin');
  });

  it('disables global and system Git configuration', () => {
    const env = createSafeGitEnvironment();

    expect(env.GIT_CONFIG_NOSYSTEM).toBe('1');
    expect(env.GIT_CONFIG_GLOBAL).toBe('/dev/null');
  });

  it('disables interactive prompts and optional locks', () => {
    const env = createSafeGitEnvironment();

    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(env.GIT_OPTIONAL_LOCKS).toBe('0');
    expect(env.GIT_NO_REPLACE_OBJECTS).toBe('1');
  });

  it('does not inherit Git repository override variables', () => {
    const env = createSafeGitEnvironment();

    for (const key of [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_CONFIG_COUNT',
      'GIT_CONFIG_PARAMETERS',
      'GIT_EXTERNAL_DIFF',
      'GIT_SSH_COMMAND',
      'LD_PRELOAD',
      'DYLD_INSERT_LIBRARIES',
    ]) {
      expect(env).not.toHaveProperty(key);
    }
  });

  it('runs a harmless Git version command', () => {
    const result = runGit(['--version'], {
      cwd: process.cwd(),
    });

    expect(result).toMatch(/^git version /);
  });

  it.each([
    [null],
    [undefined],
    ['git --version'],
    [[]],
    [[123]],
    [['version\0invalid']],
    [[{}]],
  ])('rejects malformed argument input: %p', (args) => {
    expect(() =>
      runGit(args, { cwd: process.cwd() })
    ).toThrow(TypeError);
  });

  it('requires an explicit working directory', () => {
    expect(() =>
      runGit(['--version'])
    ).toThrow(TypeError);
  });
});
