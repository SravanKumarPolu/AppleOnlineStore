import {
  describe,
  it,
  expect,
  jest,
} from '@jest/globals';

import {
  extractProviderCredentials,
  sameProviderCredentials,
  verifyProviderCredentials,
} from '../scripts/lib/provider-credentials.mjs';

import {
  credentialVerificationExitCode,
} from '../scripts/lib/credential-verification.mjs';

const currentPayPal = {
  PAYPAL_CLIENT_ID: 'test-current-client-id',
  PAYPAL_CLIENT_SECRET: 'test-current-secret',
  PAYPAL_ENV: 'sandbox',
};

const exposedPayPal = {
  PAYPAL_CLIENT_ID: 'test-old-client-id',
  PAYPAL_CLIENT_SECRET: 'test-old-secret',
  PAYPAL_ENV: 'live',
};

const accepted = {
  ok: true,
};

const rejected = {
  ok: false,
  authenticationRejected: true,
};

describe('Provider credential extraction', () => {
  it('extracts the complete PayPal credential combination', () => {
    expect(
      extractProviderCredentials('paypal', exposedPayPal)
    ).toEqual([
      'test-old-client-id',
      'test-old-secret',
      'live',
    ]);
  });

  it('extracts a complete Cloudinary configuration', () => {
    expect(
      extractProviderCredentials('cloudinary', {
        CLOUDINARY_NAME: 'test-cloud',
        CLOUDINARY_API_KEY: 'test-api-key',
        CLOUDINARY_SECRET_KEY: 'test-api-secret',
      })
    ).toEqual([
      'test-cloud',
      'test-api-key',
      'test-api-secret',
    ]);
  });

  it('extracts the complete MongoDB URI', () => {
    const uri = 'mongodb://127.0.0.1:27099/test';

    expect(
      extractProviderCredentials('mongodb', {
        MONGODB_URI: uri,
      })
    ).toEqual([uri]);
  });

  it.each([
    'PAYPAL_CLIENT_ID',
    'PAYPAL_CLIENT_SECRET',
    'PAYPAL_ENV',
  ])('rejects an incomplete PayPal configuration: %s', (key) => {
    const config = { ...exposedPayPal };

    delete config[key];

    expect(
      extractProviderCredentials('paypal', config)
    ).toBeNull();
  });

  it('rejects an unsupported PayPal environment', () => {
    expect(
      extractProviderCredentials('paypal', {
        ...exposedPayPal,
        PAYPAL_ENV: 'unknown',
      })
    ).toBeNull();
  });

  it('rejects an unsupported provider', () => {
    expect(() =>
      extractProviderCredentials('unknown', {})
    ).toThrow(TypeError);
  });

  it('rejects missing configuration', () => {
    expect(
      extractProviderCredentials('paypal', null)
    ).toBeNull();
  });
});

describe('Complete credential comparison', () => {
  it('recognizes identical credential combinations', () => {
    expect(
      sameProviderCredentials(
        ['test-id', 'test-secret', 'sandbox'],
        ['test-id', 'test-secret', 'sandbox']
      )
    ).toBe(true);
  });

  it('detects a changed client ID even with the same secret', () => {
    expect(
      sameProviderCredentials(
        ['test-id-1', 'test-secret', 'sandbox'],
        ['test-id-2', 'test-secret', 'sandbox']
      )
    ).toBe(false);
  });

  it('detects a changed provider environment', () => {
    expect(
      sameProviderCredentials(
        ['test-id', 'test-secret', 'sandbox'],
        ['test-id', 'test-secret', 'live']
      )
    ).toBe(false);
  });

  it('does not consider incomplete combinations identical', () => {
    expect(
      sameProviderCredentials(null, null)
    ).toBe(false);
  });
});

describe('Mocked provider credential verification', () => {
  it('uses the original PayPal ID, secret and environment', async () => {
    const verify = jest.fn()
      .mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce(rejected);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: exposedPayPal,
      verify,
    });

    expect(verify).toHaveBeenNthCalledWith(
      1,
      'test-current-client-id',
      'test-current-secret',
      'sandbox'
    );

    expect(verify).toHaveBeenNthCalledWith(
      2,
      'test-old-client-id',
      'test-old-secret',
      'live'
    );

    expect(rows.map((row) => row.state))
      .toEqual(['WORKS', 'REVOKED']);
  });

  it('detects exposed credentials that still work', async () => {
    const verify = jest.fn().mockResolvedValue(accepted);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: exposedPayPal,
      verify,
    });

    expect(rows[1].state).toBe('STILL_WORKS');

    expect(
      credentialVerificationExitCode(rows)
    ).toBe(1);
  });

  it('does not substitute missing original account identifiers', async () => {
    const verify = jest.fn().mockResolvedValue(accepted);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: {
        PAYPAL_CLIENT_SECRET: 'test-old-secret',
        PAYPAL_ENV: 'live',
      },
      verify,
    });

    expect(verify).toHaveBeenCalledTimes(1);
    expect(rows[1].state).toBe('INCONCLUSIVE');

    expect(
      credentialVerificationExitCode(rows)
    ).toBe(2);
  });

  it('does not mix original and current Cloudinary identities', async () => {
    const verify = jest.fn()
      .mockResolvedValueOnce(accepted)
      .mockResolvedValueOnce(rejected);

    await verifyProviderCredentials({
      provider: 'cloudinary',
      currentConfig: {
        CLOUDINARY_NAME: 'test-current-cloud',
        CLOUDINARY_API_KEY: 'test-current-key',
        CLOUDINARY_SECRET_KEY: 'test-current-secret',
      },
      exposedConfig: {
        CLOUDINARY_NAME: 'test-old-cloud',
        CLOUDINARY_API_KEY: 'test-old-key',
        CLOUDINARY_SECRET_KEY: 'test-old-secret',
      },
      verify,
    });

    expect(verify).toHaveBeenNthCalledWith(
      2,
      'test-old-cloud',
      'test-old-key',
      'test-old-secret'
    );
  });

  it('treats provider exceptions as inconclusive', async () => {
    const verify = jest.fn()
      .mockResolvedValueOnce(accepted)
      .mockRejectedValueOnce(
        new Error('test-sensitive-error-detail')
      );

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: exposedPayPal,
      verify,
    });

    expect(rows[1].state).toBe('INCONCLUSIVE');

    expect(JSON.stringify(rows))
      .not.toContain('test-sensitive-error-detail');
  });

  it('reports identical working credentials as exposed', async () => {
    const verify = jest.fn().mockResolvedValue(accepted);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: currentPayPal,
      verify,
    });

    expect(verify).toHaveBeenCalledTimes(1);
    expect(rows[1].state).toBe('STILL_WORKS');
  });

  it('does not claim exposure success when identical credentials fail', async () => {
    const verify = jest.fn().mockResolvedValue(rejected);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: currentPayPal,
      verify,
    });

    expect(rows[0].state).toBe('FAILED');

    expect(
      credentialVerificationExitCode(rows)
    ).toBe(2);
  });

  it('supports current-only verification', async () => {
    const verify = jest.fn().mockResolvedValue(accepted);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: null,
      verify,
    });

    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('WORKS');
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it('does not return success when current authentication fails', async () => {
    const verify = jest.fn().mockResolvedValue(rejected);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: exposedPayPal,
      verify,
    });

    expect(
      credentialVerificationExitCode(rows)
    ).toBe(2);
  });

  it('does not expose credential values in verification results', async () => {
    const verify = jest.fn().mockResolvedValue(accepted);

    const rows = await verifyProviderCredentials({
      provider: 'paypal',
      currentConfig: currentPayPal,
      exposedConfig: exposedPayPal,
      verify,
    });

    const output = JSON.stringify(rows);

    expect(output).not.toContain(
      currentPayPal.PAYPAL_CLIENT_SECRET
    );

    expect(output).not.toContain(
      exposedPayPal.PAYPAL_CLIENT_SECRET
    );
  });
});

describe('Fail-closed verification exit codes', () => {
  it.each([
    { state: 'UNRECOGNIZED' },
    { state: '' },
    {},
    null,
  ])('rejects unrecognized verification results: %p', (row) => {
    expect(
      credentialVerificationExitCode([row])
    ).toBe(2);
  });
});
