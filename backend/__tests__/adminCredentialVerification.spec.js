import { describe, it, expect } from '@jest/globals';

import {
  adminCredentialVerificationExitCode,
} from '../scripts/lib/credential-verification.mjs';

const successfulReport = () => ({
  exposed_admin_password_login: 401,
  exposed_admin_password_admin_route: 'n/a',
  exposed_jwt_secret_token: 401,
  current_admin_password_login: 200,
  current_admin_password_admin_route: 200,
  current_jwt_secret_token: 200,
});

describe('Admin credential verification policy', () => {
  it('accepts explicit old credential rejection with successful controls', () => {
    expect(
      adminCredentialVerificationExitCode(successfulReport())
    ).toBe(0);
  });

  it.each([
    'exposed_admin_password_login',
    'exposed_admin_password_admin_route',
    'exposed_jwt_secret_token',
  ])('detects accepted exposed credentials: %s', (field) => {
    const report = {
      ...successfulReport(),
      [field]: 200,
    };

    expect(
      adminCredentialVerificationExitCode(report)
    ).toBe(1);
  });

  it.each([
    'current_admin_password_login',
    'current_admin_password_admin_route',
    'current_jwt_secret_token',
  ])('rejects a failed current credential control: %s', (field) => {
    const report = {
      ...successfulReport(),
      [field]: 401,
    };

    expect(
      adminCredentialVerificationExitCode(report)
    ).toBe(2);
  });

  it.each([
    400,
    403,
    404,
    429,
    500,
    503,
    undefined,
  ])('does not treat an ambiguous HTTP status as revocation: %p', (status) => {
    const report = {
      ...successfulReport(),
      exposed_admin_password_login: status,
      exposed_jwt_secret_token: status,
    };

    expect(
      adminCredentialVerificationExitCode(report)
    ).toBe(2);
  });

  it('rejects an empty verification report', () => {
    expect(
      adminCredentialVerificationExitCode({})
    ).toBe(2);
  });

  it('rejects a missing verification report', () => {
    expect(
      adminCredentialVerificationExitCode(null)
    ).toBe(2);
  });

  it('prioritizes detected exposure over failed controls', () => {
    const report = {
      ...successfulReport(),
      exposed_jwt_secret_token: 200,
      current_admin_password_login: 500,
    };

    expect(
      adminCredentialVerificationExitCode(report)
    ).toBe(1);
  });
});
