import {
  describe,
  it,
  expect,
  jest,
} from '@jest/globals';

describe('Credential CLI import safety', () => {
  it('imports the provider verifier without executing verification', async () => {
    const exitSpy = jest.spyOn(process, 'exit')
      .mockImplementation(() => {
        throw new Error('Unexpected CLI execution');
      });

    const logSpy = jest.spyOn(console, 'log')
      .mockImplementation(() => {});

    try {
      await import(
        '../scripts/verify-credential-rotation.mjs'
      );

      expect(exitSpy).not.toHaveBeenCalled();

      expect(logSpy).not.toHaveBeenCalledWith(
        'Credential rotation verification (values are never printed)'
      );
    } finally {
      exitSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('imports the old credential verifier without booting verification', async () => {
    const exitSpy = jest.spyOn(process, 'exit')
      .mockImplementation(() => {
        throw new Error('Unexpected CLI execution');
      });

    const logSpy = jest.spyOn(console, 'log')
      .mockImplementation(() => {});

    try {
      await import(
        '../scripts/verify-old-credentials.mjs'
      );

      expect(exitSpy).not.toHaveBeenCalled();

      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      exitSpy.mockRestore();
      logSpy.mockRestore();
    }
  });
});
