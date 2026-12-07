import {
  classifyExposedCredential,
  requirePayPalEnvironment,
} from './credential-verification.mjs';

const PROVIDER_FIELDS = Object.freeze({
  mongodb: ['MONGODB_URI'],

  cloudinary: [
    'CLOUDINARY_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_SECRET_KEY',
  ],

  paypal: [
    'PAYPAL_CLIENT_ID',
    'PAYPAL_CLIENT_SECRET',
    'PAYPAL_ENV',
  ],
});

export function extractProviderCredentials(provider, config) {
  if (!Object.hasOwn(PROVIDER_FIELDS, provider)) {
    throw new TypeError('Unsupported credential provider');
  }

  if (!config || typeof config !== 'object') {
    return null;
  }

  const values = [];

  for (const key of PROVIDER_FIELDS[provider]) {
    const value = config[key];

    if (
      typeof value !== 'string' ||
      value.trim() === ''
    ) {
      return null;
    }

    values.push(value);
  }

  if (provider === 'paypal') {
    try {
      values[2] = requirePayPalEnvironment(values[2]);
    } catch {
      return null;
    }
  }

  return values;
}

export function sameProviderCredentials(current, exposed) {
  if (
    !Array.isArray(current) ||
    !Array.isArray(exposed) ||
    current.length === 0 ||
    current.length !== exposed.length
  ) {
    return false;
  }

  return current.every(
    (value, index) => value === exposed[index]
  );
}

async function safelyVerify(verify, credentials) {
  try {
    return await verify(...credentials);
  } catch {
    return {
      ok: false,
      authenticationRejected: false,
      detail: 'Provider verification inconclusive',
    };
  }
}

export async function verifyProviderCredentials({
  provider,
  currentConfig,
  exposedConfig,
  verify,
}) {
  if (typeof verify !== 'function') {
    throw new TypeError('Provider verifier is required');
  }

  const current = extractProviderCredentials(
    provider,
    currentConfig
  );

  const exposed = extractProviderCredentials(
    provider,
    exposedConfig
  );

  const rows = [];

  const currentResult = current
    ? await safelyVerify(verify, current)
    : null;

  rows.push({
    role: 'current',
    state: currentResult?.ok === true
      ? 'WORKS'
      : 'FAILED',
    detail: currentResult?.ok === true
      ? 'Current credentials accepted'
      : 'Current credentials unavailable or rejected',
  });

  // Current-only mode must not claim historical revocation.
  if (exposedConfig === null) {
    return rows;
  }

  if (!exposed) {
    rows.push({
      role: 'exposed',
      state: 'INCONCLUSIVE',
      detail: 'Original credential configuration incomplete',
    });

    return rows;
  }

  const identical = sameProviderCredentials(
    current,
    exposed
  );

  const exposedResult = identical && currentResult?.ok === true
    ? currentResult
    : await safelyVerify(verify, exposed);

  const state = classifyExposedCredential(exposedResult);

  rows.push({
    role: 'exposed',
    state,
    detail: state === 'STILL_WORKS'
      ? 'Original credentials accepted'
      : state === 'REVOKED'
        ? 'Original credential combination rejected'
        : 'Original credential verification inconclusive',
  });

  return rows;
}
