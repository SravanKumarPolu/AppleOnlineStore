import { describe, it, expect } from '@jest/globals';

import {
  buildCredentialTestEnvironment,
} from '../scripts/lib/credential-test-environment.mjs';

const fixture = () => ({
  ADMIN_EMAIL: 'admin@example.invalid',
  ADMIN_PASSWORD: 'test-current-password',
  JWT_SECRET: 'test-current-signing-secret',

  MONGODB_URI: 'test-external-database-value',
  PAYPAL_ENV: 'live',
  PAYPAL_CLIENT_SECRET: 'test-external-payment-secret',
  CLOUDINARY_SECRET_KEY: 'test-external-storage-secret',
  SMTP_HOST: 'mail.example.invalid',
  SMTP_PASS: 'test-external-email-secret',
  AWS_ACCESS_KEY_ID: 'test-aws-identifier',
  AWS_SECRET_ACCESS_KEY: 'test-aws-secret',
});

describe('Credential verification environment isolation', () => {
  it('preserves only the required admin credentials', () => {
    const config = fixture();
    const env = buildCredentialTestEnvironment(config);

    expect(env.ADMIN_EMAIL).toBe(config.ADMIN_EMAIL);
    expect(env.ADMIN_PASSWORD).toBe(config.ADMIN_PASSWORD);
    expect(env.JWT_SECRET).toBe(config.JWT_SECRET);
  });

  it('forces test mode', () => {
    const env = buildCredentialTestEnvironment({
      ...fixture(),
      NODE_ENV: 'production',
    });

    expect(env.NODE_ENV).toBe('test');
  });

  it('replaces external MongoDB configuration', () => {
    const env = buildCredentialTestEnvironment(fixture());

    expect(env.MONGODB_URI).toBe(
      'mongodb://127.0.0.1:27099/novacart-test'
    );
  });

  it('forces synthetic PayPal sandbox configuration', () => {
    const env = buildCredentialTestEnvironment(fixture());

    expect(env.PAYPAL_ENV).toBe('sandbox');
    expect(env.PAYPAL_CLIENT_SECRET)
      .toBe('test-client-secret');
  });

  it('replaces external Cloudinary credentials', () => {
    const env = buildCredentialTestEnvironment(fixture());

    expect(env.CLOUDINARY_SECRET_KEY)
      .toBe('test-cloud-secret');
  });

  it('explicitly disables SMTP initialization in the credential test environment', () => {
    const env = buildCredentialTestEnvironment(fixture());

    expect(env.NODE_ENV).toBe('test');
    expect(env.DISABLE_SMTP_IN_TEST).toBe('true');
  });

  it('replaces external SMTP configuration', () => {
    const env = buildCredentialTestEnvironment(fixture());

    expect(env.SMTP_HOST).toBe('127.0.0.1');
    expect(env.SMTP_PORT).toBe('1');
    expect(env.SMTP_PASS).toBe('test-smtp-password');
  });

  it('does not copy AWS credentials', () => {
    const env = buildCredentialTestEnvironment(fixture());

    expect(env).not.toHaveProperty('AWS_ACCESS_KEY_ID');
    expect(env).not.toHaveProperty('AWS_SECRET_ACCESS_KEY');
  });

  it('redirects subsequent dotenv loading', () => {
    const env = buildCredentialTestEnvironment(fixture());

    expect(env.DOTENV_CONFIG_PATH).toBe('/dev/null');
    expect(env.DOTENV_CONFIG_OVERRIDE).toBe('false');
  });

  it('does not mutate its input configuration', () => {
    const config = fixture();
    const before = { ...config };

    buildCredentialTestEnvironment(config);

    expect(config).toEqual(before);
  });

  it.each([
    'ADMIN_EMAIL',
    'ADMIN_PASSWORD',
    'JWT_SECRET',
  ])('rejects missing required credential: %s', (key) => {
    const config = fixture();

    delete config[key];

    expect(() =>
      buildCredentialTestEnvironment(config)
    ).toThrow(TypeError);
  });

  it.each([
    [null],
    [undefined],
    [''],
    ['   '],
    [123],
    [{}],
  ])('rejects invalid required credential: %p', (value) => {
    expect(() =>
      buildCredentialTestEnvironment({
        ...fixture(),
        JWT_SECRET: value,
      })
    ).toThrow(TypeError);
  });
});
