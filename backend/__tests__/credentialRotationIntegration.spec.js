import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
} from '@jest/globals';

import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import request from 'supertest';

import {
  buildCredentialTestEnvironment,
} from '../scripts/lib/credential-test-environment.mjs';

import {
  adminCredentialVerificationExitCode,
} from '../scripts/lib/credential-verification.mjs';

const current = {
  ADMIN_EMAIL: 'admin@example.com',
  ADMIN_PASSWORD: 'TestCurrentPassword123!',
  JWT_SECRET: 'test-current-jwt-signing-secret',
};

const exposed = {
  ADMIN_PASSWORD: 'TestOldPassword123!',
  JWT_SECRET: 'test-old-jwt-signing-secret',
};

let app;
let db;
let stopTestDb;
let originalEnvironment;

function signAdminToken(secret) {
  return jwt.sign(
    {
      email: current.ADMIN_EMAIL,
      role: 'admin',
      type: 'admin',
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: '1h',
      jwtid: randomUUID(),
    }
  );
}

const login = (password) =>
  request(app)
    .post('/api/user/admin')
    .send({
      email: current.ADMIN_EMAIL,
      password,
    });

const adminRoute = (token) =>
  request(app)
    .get('/api/orders/all')
    .set('token', token);

beforeAll(async () => {
  originalEnvironment = { ...process.env };

  Object.assign(
    process.env,
    buildCredentialTestEnvironment(current)
  );

  const helpers = await import('./helpers.mjs');

  stopTestDb = helpers.stopTestDb;

  const appModule = await import('../app.js');

  app = appModule.default;

  db = await helpers.startTestDb();
});

afterAll(async () => {
  try {
    if (stopTestDb) {
      await stopTestDb(db);
    }
  } finally {
    if (originalEnvironment) {
      for (const key of Object.keys(process.env)) {
        if (!(key in originalEnvironment)) {
          delete process.env[key];
        }
      }

      Object.assign(process.env, originalEnvironment);
    }
  }
});

describe('Credential rotation application integration', () => {
  it('does not initialize an SMTP transporter during credential verification', async () => {
    const { default: emailService } = await import(
      '../services/emailService.js'
    );

    expect(await emailService.transportReady).toBe(false);
    expect(emailService.transporter).toBeNull();
  });

  it('rejects the old admin password', async () => {
    const response = await login(exposed.ADMIN_PASSWORD);

    expect(response.status).toBe(401);
    expect(response.body.token).toBeUndefined();
  });

  it('accepts the current admin password', async () => {
    const response = await login(current.ADMIN_PASSWORD);

    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(typeof response.body.token).toBe('string');
  });

  it('rejects a structurally valid JWT signed with the old secret', async () => {
    const token = signAdminToken(exposed.JWT_SECRET);

    const claims = jwt.decode(token);

    expect(typeof claims.jti).toBe('string');
    expect(claims.role).toBe('admin');
    expect(claims.type).toBe('admin');

    const response = await adminRoute(token);

    expect(response.status).toBe(401);
  });

  it('accepts an equivalent JWT signed with the current secret', async () => {
    const token = signAdminToken(current.JWT_SECRET);

    const response = await adminRoute(token);

    expect(response.status).toBe(200);
  });

  it('accepts a token returned by successful admin login', async () => {
    const authenticated = await login(current.ADMIN_PASSWORD);

    expect(authenticated.status).toBe(200);

    const response = await adminRoute(authenticated.body.token);

    expect(response.status).toBe(200);
  });

  it('rejects a current-secret admin JWT without a token identifier', async () => {
    const token = jwt.sign(
      {
        email: current.ADMIN_EMAIL,
        role: 'admin',
        type: 'admin',
      },
      current.JWT_SECRET,
      {
        algorithm: 'HS256',
        expiresIn: '1h',
      }
    );

    const response = await adminRoute(token);

    expect(response.status).toBe(403);
    expect(response.body.success).toBe(false);
    expect(response.body.message)
      .toBe('Access denied. Admin privileges required.');
  });

  it('passes rotation verification using actual application responses', async () => {
    const oldLogin = await login(exposed.ADMIN_PASSWORD);

    const oldTokenRoute = await adminRoute(
      signAdminToken(exposed.JWT_SECRET)
    );

    const currentLogin = await login(current.ADMIN_PASSWORD);

    expect(currentLogin.status).toBe(200);

    const currentLoginRoute = await adminRoute(
      currentLogin.body.token
    );

    const currentTokenRoute = await adminRoute(
      signAdminToken(current.JWT_SECRET)
    );

    const report = {
      exposed_admin_password_login: oldLogin.status,
      exposed_admin_password_admin_route: 'n/a',
      exposed_jwt_secret_token: oldTokenRoute.status,
      current_admin_password_login: currentLogin.status,
      current_admin_password_admin_route: currentLoginRoute.status,
      current_jwt_secret_token: currentTokenRoute.status,
    };

    expect(
      adminCredentialVerificationExitCode(report)
    ).toBe(0);
  });
});
