import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  jest,
} from '@jest/globals';

import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  rmSync,
} from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  publishVerifiedArchiveSafely,
} from '../scripts/lib/distribution-output.mjs';

describe('Verified archive publication', () => {
  let sandbox;
  let output;

  beforeEach(() => {
    sandbox = realpathSync(
      mkdtempSync(
        join(tmpdir(), 'novacart-verified-output-')
      )
    );

    output = join(sandbox, 'release.zip');
  });

  afterEach(() => {
    if (sandbox) {
      rmSync(sandbox, {
        recursive: true,
        force: true,
      });
    }
  });

  function build(path) {
    writeFileSync(path, 'synthetic archive fixture');
  }

  function temporaryDirectories() {
    return readdirSync(sandbox).filter(
      (name) => name.startsWith('.novacart-archive-')
    );
  }

  it('publishes only after successful verification', async () => {
    const verify = jest.fn(async (path) => {
      expect(existsSync(output)).toBe(false);

      expect(readFileSync(path, 'utf8'))
        .toBe('synthetic archive fixture');

      return { verifiedFiles: 1 };
    });

    const result = await publishVerifiedArchiveSafely(
      output,
      build,
      verify
    );

    expect(verify).toHaveBeenCalledTimes(1);
    expect(existsSync(output)).toBe(true);
    expect(result.verification.verifiedFiles).toBe(1);
    expect(temporaryDirectories()).toEqual([]);
  });

  it('does not publish while verification is pending', async () => {
    let finishVerification;
    let verificationStarted;

    const started = new Promise((resolve) => {
      verificationStarted = resolve;
    });

    const operation = publishVerifiedArchiveSafely(
      output,
      build,
      () => new Promise((resolve) => {
        finishVerification = resolve;
        verificationStarted();
      })
    );

    await started;

    expect(existsSync(output)).toBe(false);

    finishVerification({ verifiedFiles: 1 });

    await operation;

    expect(existsSync(output)).toBe(true);
    expect(temporaryDirectories()).toEqual([]);
  });

  it('rejects publication when ZIP verification fails', async () => {
    await expect(
      publishVerifiedArchiveSafely(
        output,
        build,
        async () => {
          throw new Error('Synthetic verification failure');
        }
      )
    ).rejects.toThrow(/verification failure/);

    expect(existsSync(output)).toBe(false);
    expect(temporaryDirectories()).toEqual([]);
  });

  it('rejects an archive modified during verification', async () => {
    await expect(
      publishVerifiedArchiveSafely(
        output,
        build,
        async (path) => {
          writeFileSync(
            path,
            'modified synthetic archive fixture'
          );

          return { verifiedFiles: 1 };
        }
      )
    ).rejects.toThrow(/changed during verification/);

    expect(existsSync(output)).toBe(false);
    expect(temporaryDirectories()).toEqual([]);
  });

  it('preserves an existing destination', async () => {
    writeFileSync(output, 'protected fixture');

    const builder = jest.fn();
    const verifier = jest.fn();

    await expect(
      publishVerifiedArchiveSafely(
        output,
        builder,
        verifier
      )
    ).rejects.toThrow(/already exists/);

    expect(builder).not.toHaveBeenCalled();
    expect(verifier).not.toHaveBeenCalled();

    expect(readFileSync(output, 'utf8'))
      .toBe('protected fixture');
  });

  it('never overwrites a destination created during verification', async () => {
    await expect(
      publishVerifiedArchiveSafely(
        output,
        build,
        async () => {
          writeFileSync(
            output,
            'concurrent protected fixture'
          );

          return { verifiedFiles: 1 };
        }
      )
    ).rejects.toThrow();

    expect(readFileSync(output, 'utf8'))
      .toBe('concurrent protected fixture');

    expect(temporaryDirectories()).toEqual([]);
  });

  it('cleans temporary files when generation fails', async () => {
    const verifier = jest.fn();

    await expect(
      publishVerifiedArchiveSafely(
        output,
        async (path) => {
          writeFileSync(path, 'partial fixture');

          throw new Error('Synthetic builder failure');
        },
        verifier
      )
    ).rejects.toThrow(/builder failure/);

    expect(verifier).not.toHaveBeenCalled();
    expect(existsSync(output)).toBe(false);
    expect(temporaryDirectories()).toEqual([]);
  });

  it('requires an archive verifier', async () => {
    await expect(
      publishVerifiedArchiveSafely(
        output,
        build,
        null
      )
    ).rejects.toThrow(TypeError);

    expect(existsSync(output)).toBe(false);
  });

  it('requires an archive builder', async () => {
    await expect(
      publishVerifiedArchiveSafely(
        output,
        null,
        async () => ({ verifiedFiles: 1 })
      )
    ).rejects.toThrow(TypeError);

    expect(existsSync(output)).toBe(false);
  });
});
