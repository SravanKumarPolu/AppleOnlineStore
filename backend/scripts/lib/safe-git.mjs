import { execFileSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';

const TRUSTED_GIT_PATHS = Object.freeze([
  '/usr/bin/git',
  '/bin/git',
]);

export function resolveGitExecutable() {
  for (const executable of TRUSTED_GIT_PATHS) {
    try {
      accessSync(executable, constants.X_OK);
      return executable;
    } catch {
      continue;
    }
  }

  throw new Error('Trusted Git executable is unavailable');
}

export function createSafeGitEnvironment() {
  return {
    PATH: '/usr/bin:/bin',
    LANG: 'C',
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_NO_REPLACE_OBJECTS: '1',
  };
}

export function runGit(args, {
  cwd,
  maxBuffer = 16 * 1024 * 1024,
} = {}) {
  if (
    !Array.isArray(args) ||
    args.length === 0 ||
    !args.every((arg) =>
      typeof arg === 'string' && !arg.includes('\0')
    )
  ) {
    throw new TypeError('Invalid Git command arguments');
  }

  if (typeof cwd !== 'string' || cwd.trim() === '') {
    throw new TypeError('Git working directory is required');
  }

  try {
    return execFileSync(
      resolveGitExecutable(),
      args,
      {
        cwd,
        encoding: 'utf8',
        shell: false,
        env: createSafeGitEnvironment(),
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 120_000,
        maxBuffer,
      }
    );
  } catch {
    // Do not expose command arguments, stdout or stderr in audit errors.
    throw new Error('Git command could not complete safely');
  }
}
