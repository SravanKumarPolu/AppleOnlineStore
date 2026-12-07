#!/usr/bin/env node
// Prove that a PREVIOUS (exposed) admin credential pair is dead.
//
// "The file changed" is not evidence that the old credential stopped working:
// the only valid proof is presenting the old values to the real app and getting
// a 401. This script boots the real Express app against an in-memory MongoDB
// with the CURRENT configuration and tries, in order:
//
//   1. admin login with the EXPOSED password        -> must be 401
//   2. admin route with a JWT signed by the EXPOSED secret -> must be 401
//   3. admin login with the CURRENT password        -> must be 200 (control)
//   4. admin route with a JWT signed by the CURRENT secret  -> must be 200 (control)
//
// Steps 3–4 keep the test honest: without them a 401 could just mean the route
// is broken. Values are never printed — only status codes.
//
// Usage
//   node scripts/verify-old-credentials.mjs --exposed-blob e8f6c66d
//   node scripts/verify-old-credentials.mjs --exposed-env backend/.env.old
//
// Exit codes: 0 = old credentials rejected and current pair works
//             1 = an old credential still authenticates
//             2 = setup error (missing input / app did not boot)
import { runGit } from './lib/safe-git.mjs';
import {
  readCredentialBlob,
  readCredentialEnvFile,
  readFlagValue,
} from './lib/credential-input.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  buildCredentialTestEnvironment,
} from './lib/credential-test-environment.mjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import {
  adminCredentialVerificationExitCode,
} from './lib/credential-verification.mjs';
import request from 'supertest';
import { parseEnvFile } from './audit-dangling-blobs.mjs';

async function main() {
  const BACKEND = dirname(dirname(fileURLToPath(import.meta.url)));
  const TOPLEVEL = runGit(['rev-parse', '--show-toplevel'], {
    cwd: BACKEND,
  }).trim();

  const argv = process.argv.slice(2);
  const flag = (name) => readFlagValue(argv, name);

  const blobRef = flag('--exposed-blob');
  const exposedEnv = flag('--exposed-env');
  if (!blobRef && !exposedEnv) {
    console.error('❌ Pass --exposed-blob <sha|prefix> or --exposed-env <path>');
    process.exit(2);
  }

  if (blobRef && exposedEnv) {
    throw new Error('Specify only one exposed credential source');
  }

  let exposed;

  if (blobRef) {
    const { sha, text } = readCredentialBlob(blobRef, TOPLEVEL);
    exposed = parseEnvFile(text);
    console.log(`Exposed source: git blob ${sha.slice(0, 8)}`);
  } else {
    exposed = parseEnvFile(
      readCredentialEnvFile(exposedEnv, TOPLEVEL)
    );
    console.log('Exposed source: explicit env file');
  }

  const currentEnvText = readCredentialEnvFile(
    join(BACKEND, '.env'),
    TOPLEVEL
  );

  const isolatedEnvironment = buildCredentialTestEnvironment(
    dotenv.parse(currentEnvText)
  );

  // Retain only basic runtime settings and explicitly selected configuration.
  // Do not carry production service credentials into the application test.
  const runtimeKeys = [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'LANG',
    'LC_ALL',
  ];

  const runtimeEnvironment = Object.fromEntries(
    runtimeKeys
      .filter((key) => typeof process.env[key] === 'string')
      .map((key) => [key, process.env[key]])
  );

  for (const key of Object.keys(process.env)) {
    delete process.env[key];
  }

  Object.assign(
    process.env,
    runtimeEnvironment,
    isolatedEnvironment
  );
  const currentPassword = process.env.ADMIN_PASSWORD;
  const currentSecret = process.env.JWT_SECRET;
  const adminEmail = process.env.ADMIN_EMAIL;

  if (!currentPassword || !currentSecret || !adminEmail) {
    console.error('❌ current ADMIN_PASSWORD / JWT_SECRET / ADMIN_EMAIL missing from backend/.env');
    process.exit(2);
  }
  if (!exposed.get('ADMIN_PASSWORD') || !exposed.get('JWT_SECRET')) {
    console.error('❌ exposed source does not contain ADMIN_PASSWORD and JWT_SECRET');
    process.exit(2);
  }

  // The app must not reach a real database; NODE_ENV=test also disables the
  // sweeper timers that would otherwise keep the process alive.
  process.env.NODE_ENV = 'test';

  const { startTestDb, stopTestDb } = await import('../__tests__/helpers.mjs');
  const { default: app } = await import('../app.js');

  const db = await startTestDb();
  try {
    const login = (password) =>
      request(app).post('/api/user/admin').send({ email: adminEmail, password });
    const adminRoute = (token) => request(app).get('/api/orders/all').set('token', token);

    const oldPasswordLogin = await login(exposed.get('ADMIN_PASSWORD'));
    const oldPasswordRoute =
      oldPasswordLogin.status === 200
        ? (await adminRoute(oldPasswordLogin.body.token)).status
        : 'n/a';

    const exposedToken = jwt.sign(
      { email: adminEmail, role: 'admin', type: 'admin' },
      exposed.get('JWT_SECRET'),
      {
        algorithm: 'HS256',
        expiresIn: '1h',
        jwtid: randomUUID(),
      }
    );
    const exposedTokenRoute = (await adminRoute(exposedToken)).status;

    const freshPasswordLogin = await login(currentPassword);
    const freshPasswordRoute =
      freshPasswordLogin.status === 200
        ? (await adminRoute(freshPasswordLogin.body.token)).status
        : 'n/a';
    const freshToken = jwt.sign(
      { email: adminEmail, role: 'admin', type: 'admin' },
      currentSecret,
      {
        algorithm: 'HS256',
        expiresIn: '1h',
        jwtid: randomUUID(),
      }
    );
    const freshTokenRoute = (await adminRoute(freshToken)).status;

    const report = {
      exposed_admin_password_login: oldPasswordLogin.status,
      exposed_admin_password_admin_route: oldPasswordRoute,
      exposed_jwt_secret_token: exposedTokenRoute,
      current_admin_password_login: freshPasswordLogin.status,
      current_admin_password_admin_route: freshPasswordRoute,
      current_jwt_secret_token: freshTokenRoute,
    };
    console.log(JSON.stringify(report, null, 2));

    const exitCode = adminCredentialVerificationExitCode(report);

    if (exitCode === 1) {
      console.error('❌ An exposed credential still authenticates.');
    } else if (exitCode === 2) {
      console.error('❌ Credential verification is inconclusive.');
    } else {
      console.log('✅ Old admin credentials rejected; current controls passed.');
    }

    // Allow finally to stop the temporary database before Node exits.
    process.exitCode = exitCode;
  } finally {
    await stopTestDb(db);
  }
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
