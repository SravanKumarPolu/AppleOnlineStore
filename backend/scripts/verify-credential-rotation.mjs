#!/usr/bin/env node
// Provider-by-provider credential rotation verifier.
//
// Answers two questions per provider, WITHOUT ever printing a value:
//   1. does the CURRENTLY configured credential still work?
//   2. does the PREVIOUSLY EXPOSED credential still work?
// A rotation is only complete when (1) works and (2) fails. "The repo is
// clean" is not a rotation — only the provider can revoke a secret.
//
// The exposed values are read from a git blob (the dangling-object case) or
// from an explicit env file; they are kept in memory only. Output is limited to
// status codes, boolean results and error class names.
//
// Usage
//   node scripts/verify-credential-rotation.mjs                       # current .env only
//   node scripts/verify-credential-rotation.mjs --exposed-blob e8f6c66d
//   node scripts/verify-credential-rotation.mjs --exposed-env backend/.env.old
//   node scripts/verify-credential-rotation.mjs --only mongodb,cloudinary
//
// Exit codes: 0 = every checked credential is rotated-or-current-sane
//             1 = an exposed credential still WORKS (rotation incomplete)
//             2 = could not run (missing config / network failure)
import { runGit } from './lib/safe-git.mjs';
import {
  readCredentialBlob,
  readCredentialEnvFile,
  readFlagValue,
} from './lib/credential-input.mjs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import {
  credentialVerificationExitCode,
  validateProviderSelection,
} from './lib/credential-verification.mjs';
import {
  verifyProviderCredentials,
} from './lib/provider-credentials.mjs';
import cloudinary from 'cloudinary';
import { parseEnvFile } from './audit-dangling-blobs.mjs';

async function main() {
  const BACKEND = dirname(dirname(fileURLToPath(import.meta.url)));
  const TOPLEVEL = runGit(['rev-parse', '--show-toplevel'], {
    cwd: BACKEND,
  }).trim();

  const argv = process.argv.slice(2);
  const flag = (name) => readFlagValue(argv, name);

  const currentPath = resolve(flag('--env') || join(BACKEND, '.env'));
  const currentEnvText = readCredentialEnvFile(currentPath, TOPLEVEL);
  const current = parseEnvFile(currentEnvText);
  const currentConfig = dotenv.parse(currentEnvText);

  let exposed = new Map();
  let exposedConfig = null;
  let exposedSource = 'none';
  const blobRef = flag('--exposed-blob');
  const exposedEnv = flag('--exposed-env');
  if (blobRef && exposedEnv) {
    throw new Error('Specify only one exposed credential source');
  }

  if (blobRef) {
    const { sha, text } = readCredentialBlob(blobRef, TOPLEVEL);
    exposed = parseEnvFile(text);
    exposedConfig = dotenv.parse(text);
    exposedSource = `git blob ${sha.slice(0, 8)}`;
  } else if (exposedEnv) {
    const exposedEnvText = readCredentialEnvFile(
      exposedEnv,
      TOPLEVEL
    );

    exposed = parseEnvFile(exposedEnvText);
    exposedConfig = dotenv.parse(exposedEnvText);
    exposedSource = 'explicit env file';
  }

  const only = validateProviderSelection(flag('--only'));
  const wanted = (provider) => only.length === 0 || only.includes(provider);

  const results = [];
  const record = (provider, credential, role, state, detail) => {
    results.push({ provider, credential, role, state, detail });
  };

  const same = (key) => {
    const a = current.get(key);
    const b = exposed.get(key);
    if (!a || !b) return null;
    return a === b;
  };

  // ---------------------------------------------------------------- MongoDB
  async function mongodbWorks(uri) {
    if (!uri) return { ok: false, detail: 'not configured' };
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000, dbName: undefined });
      await mongoose.connection.db.admin().command({ ping: 1 });
      await mongoose.disconnect();
      return { ok: true, detail: 'ping ok' };
    } catch (error) {
      try {
        await mongoose.disconnect();
      } catch {
        /* already closed */
      }
      return {
        ok: false,
        authenticationRejected: error?.code === 18,
        detail: error?.code === 18
          ? 'authentication rejected'
          : 'MongoDB verification inconclusive',
      };
    }
  }

  // ------------------------------------------------------------- Cloudinary
  function cloudinaryWorks(name, apiKey, secret) {
    if (!name || !apiKey || !secret) return Promise.resolve({ ok: false, detail: 'not configured' });
    cloudinary.v2.config({ cloud_name: name, api_key: apiKey, api_secret: secret, secure: true });
    return new Promise((resolvePromise) => {
      cloudinary.v2.api.ping((error, response) => {
        if (error) {
          resolvePromise({
            ok: false,
            authenticationRejected: error.http_code === 401,
            detail: error.http_code === 401
              ? 'authentication rejected'
              : 'Cloudinary verification inconclusive',
          });
        } else {
          resolvePromise({ ok: true, detail: 'ping ok' });
        }
      });
    });
  }

  // ----------------------------------------------------------------- PayPal
  async function paypalToken(clientId, secret, env) {
    if (!clientId || !secret) return { ok: false, detail: 'not configured' };
    const base =
      env === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
    try {
      const res = await fetch(`${base}/v1/oauth2/token`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      });
      // Status only — the response body carries a bearer token.
      await res.body?.cancel();

      return {
        ok: res.status === 200,
        authenticationRejected: res.status === 401,
        detail: `HTTP ${res.status}`,
        status: res.status,
      };
    } catch (error) {
      return {
        ok: false,
        authenticationRejected: false,
        detail: 'PayPal verification inconclusive',
      };
    }
  }

  // ------------------------------------------------------------------- main
  console.log('Credential rotation verification (values are never printed)');
  console.log(`Current config: ${currentPath.replace(TOPLEVEL + '/', '')}`);
  console.log(`Exposed source: ${exposedSource}`);
  console.log('');

  if (wanted('jwt')) {
    for (const key of ['JWT_SECRET', 'ADMIN_PASSWORD']) {
      const equality = same(key);
      record(
        'jwt',
        key,
        'current',
        equality === null ? 'UNKNOWN' : equality ? 'SAME_AS_EXPOSED' : 'DIFFERS',
        equality === null
          ? 'not comparable (missing on one side)'
          : equality
            ? 'exposed value is still configured — rotate'
            : 'configured value is not the exposed one'
      );
    }
  }

  const providerChecks = [
    {
      provider: 'mongodb',
      credential: 'MONGODB_URI',
      verify: mongodbWorks,
    },
    {
      provider: 'cloudinary',
      credential: 'CLOUDINARY_SECRET_KEY',
      verify: cloudinaryWorks,
    },
    {
      provider: 'paypal',
      credential: 'PAYPAL_CLIENT_SECRET',
      verify: paypalToken,
    },
  ];

  for (const { provider, credential, verify } of providerChecks) {
    if (!wanted(provider)) continue;

    const rows = await verifyProviderCredentials({
      provider,
      currentConfig,
      exposedConfig,
      verify,
    });

    for (const row of rows) {
      record(
        provider,
        credential,
        row.role,
        row.state,
        row.detail
      );
    }

    if (provider === 'paypal') {
      record(
        'paypal',
        'PAYPAL_WEBHOOK_ID',
        'current',
        currentConfig.PAYPAL_WEBHOOK_ID
          ? 'CONFIGURED'
          : 'ABSENT',
        currentConfig.PAYPAL_WEBHOOK_ID
          ? 'set'
          : 'webhook identifier missing'
      );
    }
  }

  if (wanted('smtp')) {
    record(
      'smtp',
      'SMTP_PASS',
      'current',
      current.get('SMTP_PASS') ? 'CONFIGURED' : 'ABSENT',
      current.get('SMTP_PASS') ? 'set — rotate at the provider' : 'not configured here; nothing to rotate'
    );
  }

  const pad = (value, width) => String(value).padEnd(width);
  console.log(
    `${pad('PROVIDER', 11)}${pad('CREDENTIAL', 22)}${pad('ROLE', 9)}${pad('STATE', 16)}DETAIL`
  );
  for (const row of results) {
    console.log(
      `${pad(row.provider, 11)}${pad(row.credential, 22)}${pad(row.role, 9)}${pad(row.state, 16)}${row.detail}`
    );
  }

  const stillWorking = results.filter((row) => row.state === 'STILL_WORKS');
  const failingCurrent = results.filter((row) => row.role === 'current' && row.state === 'FAILED');
  console.log('');
  if (stillWorking.length) {
    console.log(`❌ EXPOSED CREDENTIAL STILL WORKS: ${stillWorking.map((r) => r.credential).join(', ')}`);
    console.log('   → rotate at the provider dashboard, update .env, then re-run this script.');
  } else {
    console.log('No exposed credential acceptance was detected in completed checks.');
  }
  if (failingCurrent.length) {
    console.log(`⚠️  Current credential failing: ${failingCurrent.map((r) => r.credential).join(', ')}`);
  }

  const exitCode = credentialVerificationExitCode(results);

  if (exitCode === 2) {
    console.log('⚠️ Verification incomplete or inconclusive.');
  }

  process.exit(exitCode);
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1]
) {
  try {
    await main();
  } catch {
    console.error(
      'Credential verification could not complete safely.'
    );

    process.exitCode = 2;
  }
}
