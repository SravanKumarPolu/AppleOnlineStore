import { readFileSync } from 'node:fs';
// E2E stack orchestrator (Playwright webServer) — boots the REAL backend
// against an in-memory MongoDB for browser-driven checkout tests.
//
//   node scripts/e2e-server.mjs
//
// Sequence: start mongod -> seed the catalog directly through the real
// product model (bypasses the Cloudinary-gated admin upload) -> spawn
// `node server.js` with a self-contained env -> wait for /health/ready 200
// -> stay alive until SIGTERM (Playwright kills the webServer at the end of
// the run). No real credentials are involved: PayPal vars are e2e
// placeholders, the DB is ephemeral, and everything lives on localhost.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import productModel from '../models/productModel.js';

const parsePort = (value) => {
  if (!/^\d+$/.test(value)) throw new Error('E2E_PORT must be a numeric loopback port');
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('E2E_PORT must be between 1024 and 65535');
  }
  return port;
};
const PORT = parsePort(process.env.E2E_PORT || '3001');
// config/mongodb.js applies the default database ("e-commerce") when the
// URI has no database component — the in-memory URI passed below is a bare
// host URI, so seeding must target the same resolved database.
const DB_NAME = 'e-commerce';
// Load runs need a deep inventory for the checkout-write scenario; the browser
// E2E suite keeps the realistic small numbers.
const STOCK = Number(process.env.E2E_STOCK || 10);
if (!Number.isSafeInteger(STOCK) || STOCK < 1 || STOCK > 1000000000) {
  throw new Error('E2E_STOCK must be an integer between 1 and 1000000000');
}
const readyUrl = `http://127.0.0.1:${PORT}/health/ready`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function waitForChildExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (exited) => {
      clearTimeout(timer);
      child.off('exit', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('exit', onExit);
  });
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  if (await waitForChildExit(child, 15000)) return;
  child.kill('SIGKILL');
  await waitForChildExit(child, 2000);
}

async function waitForBackend(child) {
  let output = '';
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timer);
      child.off('error', onError);
      child.off('exit', onExit);
      if (error) {
        child.stdout.off('data', onData);
        reject(error);
      } else {
        resolve();
      }
    };
    const onData = (chunk) => {
      const text = chunk.toString();
      output = `${output}${text}`.slice(-8192);
      process.stdout.write(text);
      if (output.includes(`Server started on PORT: ${PORT}`)) finish();
    };
    const onError = (error) => finish(error);
    const onExit = (code, signal) =>
      finish(new Error(`Backend exited before binding its port (code ${code}, signal ${signal}). ${output}`));
    const timer = setTimeout(
      () => finish(new Error(`Backend did not bind its port within 180 seconds. ${output}`)),
      180000
    );
    child.stdout.on('data', onData);
    child.once('error', onError);
    child.once('exit', onExit);
  });

  for (let i = 0; i < 120; i += 1) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Backend exited before becoming ready. ${output}`);
    }
    try {
      const res = await fetch(readyUrl, { signal: AbortSignal.timeout(2000) });
      if (res.status === 200) {
        await res.body?.cancel();
        return;
      }
      await res.body?.cancel();
    } catch (error) {
      if (error.name !== 'AbortError' && error.name !== 'TimeoutError' && error.cause?.code !== 'ECONNREFUSED') {
        throw error;
      }
    }
    await wait(500);
  }
  throw new Error(`backend never became ready at ${readyUrl}`);
}


const fixtureImage = (filename) =>
  'data:image/png;base64,' +
  readFileSync(
    new URL('../../frontend/src/assets/' + filename, import.meta.url)
  ).toString('base64');

async function seedCatalog(uri) {
  await mongoose.connect(`${uri}/${DB_NAME}`);
  const existing = await productModel.countDocuments();
  if (existing === 0) {
    await productModel.create([
      {
        name: 'iPhone 15 Pro E2E',
        description: 'E2E fixture flagship phone with titanium body.',
        price: 999,
        image: [fixtureImage('p_img2_3.png')],
        category: 'iPhone',
        subCategory: 'Pro',
        color: ['Black', 'Silver'],
        bestseller: true,
        date: Date.now() + 3000,
        stockQuantity: STOCK,
        inStock: true,
      },
      {
        name: 'MacBook Air E2E',
        description: 'E2E fixture laptop with all-day battery.',
        price: 1099,
        image: [fixtureImage('p_img9_1.png')],
        category: 'Mac',
        subCategory: 'Air',
        color: ['Silver'],
        bestseller: true,
        date: Date.now() + 2000,
        stockQuantity: STOCK,
        inStock: true,
      },
      {
        name: 'AirPods Pro E2E',
        description: 'E2E fixture earbuds with noise cancellation.',
        price: 249,
        image: [fixtureImage('p_img18_1.png')],
        category: 'AirPods',
        subCategory: 'Pro',
        color: ['White'],
        bestseller: false,
        date: Date.now() + 1000,
        stockQuantity: STOCK,
        inStock: true,
      },
    ]);
    console.log('[e2e-backend] catalog seeded (3 products)');
  }
  await mongoose.disconnect();
}

const inheritedEnvironment = () => {
  const allowed = [
    'PATH',
    'HOME',
    'TMPDIR',
    'TMP',
    'TEMP',
    'SYSTEMROOT',
    'WINDIR',
    'MONGOMS_DOWNLOAD_DIR',
    'MONGOMS_SYSTEM_BINARY',
    'MONGOMS_VERSION',
  ];
  return Object.fromEntries(
    allowed.filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]])
  );
};

async function main() {
  let mongod;
  let child;
  let stopping = false;
  const stop = () => {
    stopping = true;
    child?.kill('SIGTERM');
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    mongod = await MongoMemoryServer.create({
      binary: { version: '7.0.14' }, // matches the cached binary used by jest specs
    });
    const uri = mongod.getUri().replace(/\/$/, '');
    await seedCatalog(uri);
    if (stopping) return;

    child = spawn(process.execPath, ['server.js'], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: {
        ...inheritedEnvironment(),
        NODE_ENV: 'development',
        PORT: String(PORT),
        E2E_LOOPBACK_ONLY: 'true',
        MONGODB_URI: uri,
        JWT_SECRET: 'e2e-run-only-jwt-secret-not-a-real-credential',
        PAYPAL_ENV: 'sandbox',
        PAYPAL_CLIENT_ID: 'e2e-paypal-client-id',
        PAYPAL_CLIENT_SECRET: 'e2e-paypal-client-secret',
        PAYPAL_WEBHOOK_ID: 'e2e-paypal-webhook-id',
        APP_NAME: 'NovaCart',
        RATE_LIMIT_MAX: process.env.RATE_LIMIT_MAX || '1000000',
        AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX || '1000000',
        FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5173',
        ADMIN_URL: process.env.ADMIN_URL || 'http://localhost:5174',
        ADMIN_EMAIL: 'e2e-admin@example.com',
        ADMIN_PASSWORD: 'e2e-admin-password-1',
        CLOUDINARY_NAME: 'e2e-cloud',
        CLOUDINARY_API_KEY: 'e2e-key',
        CLOUDINARY_SECRET_KEY: 'e2e-secret',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const childExit = new Promise((resolve) => {
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    child.stderr.pipe(process.stderr);
    console.log(`[e2e-backend] server pid: ${child.pid}`);
    await waitForBackend(child);
    console.log(`[e2e-backend] ready at ${readyUrl}`);
    const { code, signal } = await childExit;
    if (!stopping && (code !== 0 || signal !== null)) {
      throw new Error(`Backend exited unexpectedly (code ${code}, signal ${signal})`);
    }
  } catch (error) {
    if (!stopping) throw error;
  } finally {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    await stopChild(child);
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (mongod) await mongod.stop();
  }
}

main().catch((error) => {
  console.error(`E2E backend failed: ${error.message}`);
  process.exitCode = 1;
});
