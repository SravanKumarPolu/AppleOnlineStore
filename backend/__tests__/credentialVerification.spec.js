import { describe, it, expect } from '@jest/globals';

import {
  classifyExposedCredential,
  credentialVerificationExitCode,
  requirePayPalEnvironment,
  validateProviderSelection,
} from '../scripts/lib/credential-verification.mjs';

describe('Exposed credential classification', () => {
  it('detects a credential that still authenticates', () => {
    expect(
      classifyExposedCredential({ ok: true })
    ).toBe('STILL_WORKS');
  });

  it('recognizes definitive authentication rejection', () => {
    expect(
      classifyExposedCredential({
        ok: false,
        authenticationRejected: true,
      })
    ).toBe('REVOKED');
  });

  it.each([
    { ok: false, detail: 'network timeout' },
    { ok: false, detail: 'DNS failure' },
    { ok: false, status: 429 },
    { ok: false, status: 500 },
    { ok: false, detail: 'not configured' },
    null,
    undefined,
  ])('does not mistake failure for revocation: %p', (result) => {
    expect(
      classifyExposedCredential(result)
    ).toBe('INCONCLUSIVE');
  });
});

describe('Credential verification exit codes', () => {
  it('returns zero for successful selected checks', () => {
    expect(
      credentialVerificationExitCode([
        { state: 'WORKS' },
        { state: 'REVOKED' },
      ])
    ).toBe(0);
  });

  it.each([
    'STILL_WORKS',
    'SAME_AS_EXPOSED',
  ])('returns one for unresolved exposure: %s', (state) => {
    expect(
      credentialVerificationExitCode([{ state }])
    ).toBe(1);
  });

  it.each([
    'FAILED',
    'INCONCLUSIVE',
    'UNKNOWN',
    'ABSENT',
  ])('returns two for incomplete verification: %s', (state) => {
    expect(
      credentialVerificationExitCode([{ state }])
    ).toBe(2);
  });

  it('rejects an empty verification report', () => {
    expect(credentialVerificationExitCode([])).toBe(2);
  });

  it('prioritizes confirmed exposure over incomplete checks', () => {
    expect(
      credentialVerificationExitCode([
        { state: 'INCONCLUSIVE' },
        { state: 'STILL_WORKS' },
      ])
    ).toBe(1);
  });
});

describe('PayPal environment validation', () => {
  it('defaults to sandbox', () => {
    expect(requirePayPalEnvironment()).toBe('sandbox');
  });

  it('accepts sandbox explicitly', () => {
    expect(requirePayPalEnvironment('sandbox')).toBe('sandbox');
  });

  it('normalizes the live environment', () => {
    expect(requirePayPalEnvironment(' LIVE ')).toBe('live');
  });

  it.each([
    null,
    '',
    'production',
    'https://example.com',
    {},
  ])('rejects unsupported PayPal environment: %p', (value) => {
    expect(() =>
      requirePayPalEnvironment(value)
    ).toThrow(TypeError);
  });
});

describe('Credential provider selection', () => {
  it('supports the default provider selection', () => {
    expect(validateProviderSelection(null)).toEqual([]);
  });

  it('normalizes and deduplicates selected providers', () => {
    expect(
      validateProviderSelection('MongoDB,paypal,mongodb')
    ).toEqual(['mongodb', 'paypal']);
  });

  it.each([
    '',
    'unknown',
    'mongodb,unknown',
    'mongodb,',
    {},
  ])('rejects invalid provider selection: %p', (value) => {
    expect(() =>
      validateProviderSelection(value)
    ).toThrow(TypeError);
  });
});
