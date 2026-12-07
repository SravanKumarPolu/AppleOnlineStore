export function classifyExposedCredential(result) {
  if (result?.ok === true) {
    return 'STILL_WORKS';
  }

  if (
    result?.ok === false &&
    result.authenticationRejected === true
  ) {
    return 'REVOKED';
  }

  return 'INCONCLUSIVE';
}

export function credentialVerificationExitCode(results) {
  if (!Array.isArray(results) || results.length === 0) {
    return 2;
  }

  const unresolvedExposure = results.some(
    (row) =>
      row?.state === 'STILL_WORKS' ||
      row?.state === 'SAME_AS_EXPOSED'
  );

  if (unresolvedExposure) {
    return 1;
  }

  const successfulStates = new Set([
    'WORKS',
    'REVOKED',
    'DIFFERS',
    'CONFIGURED',
  ]);

  const inconclusive = results.some(
    (row) => !successfulStates.has(row?.state)
  );

  return inconclusive ? 2 : 0;
}

export function requirePayPalEnvironment(value = 'sandbox') {
  if (typeof value !== 'string') {
    throw new TypeError('Invalid PayPal environment');
  }

  const environment = value.trim().toLowerCase();

  if (!['sandbox', 'live'].includes(environment)) {
    throw new TypeError('Invalid PayPal environment');
  }

  return environment;
}

export function validateProviderSelection(value) {
  if (value === null || value === undefined) {
    return [];
  }

  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError('Invalid provider selection');
  }

  const allowed = new Set([
    'jwt',
    'mongodb',
    'cloudinary',
    'paypal',
    'smtp',
  ]);

  const providers = value
    .split(',')
    .map((provider) => provider.trim().toLowerCase());

  if (providers.some((provider) => !allowed.has(provider))) {
    throw new TypeError('Unsupported credential provider');
  }

  return [...new Set(providers)];
}

export function adminCredentialVerificationExitCode(report) {
  if (!report || typeof report !== 'object') {
    return 2;
  }

  const oldAccepted =
    report.exposed_admin_password_login === 200 ||
    report.exposed_admin_password_admin_route === 200 ||
    report.exposed_jwt_secret_token === 200;

  if (oldAccepted) return 1;

  const currentWorks =
    report.current_admin_password_login === 200 &&
    report.current_admin_password_admin_route === 200 &&
    report.current_jwt_secret_token === 200;

  const oldRejected =
    report.exposed_admin_password_login === 401 &&
    report.exposed_jwt_secret_token === 401;

  return currentWorks && oldRejected ? 0 : 2;
}
