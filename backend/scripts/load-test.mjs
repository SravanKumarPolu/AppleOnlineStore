#!/usr/bin/env node
// Phase 6 — Load / performance test harness for NovaCart backend.
//
// Runs controlled load scenarios (1 → 10 → 50 → 100 → 250 concurrent virtual
// users) against a REAL backend instance (e2e-server.mjs boots the app with
// an in-memory MongoDB + seeded products). Uses Node's built-in http module —
// no new dependencies.
//
// Safety: only a local disposable target is supported; load is capped at 250
// virtual users and 300 seconds per level.
//
// Usage: node scripts/load-test.mjs [--max-vu 250] [--duration 15]
import http from 'node:http';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Repo-relative paths (previously hardcoded to one author's absolute
// checkout path, breaking every other machine).
const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = join(HERE, '..');
const REPO_ROOT = join(BACKEND_DIR, '..');
const parsePort = (value, name) => {
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a numeric loopback port`);
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`${name} must be between 1024 and 65535`);
  }
  return port;
};

// This harness only targets the disposable backend that it starts itself.
const PORT = parsePort(process.env.LOAD_TEST_PORT || '3101', 'LOAD_TEST_PORT');
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.LOAD_TEST_OUT || join(REPO_ROOT, 'docs', 'testing', 'load-results.json');
const CHECKOUT_SCENARIO = 'POST /api/orders (checkout write)';
const MAX_RESPONSE_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 10000;
const shutdownController = new AbortController();
let shutdownSignal = null;
let activeServer = null;

const args = process.argv.slice(2);
const argOf = (name, fallback, min, max) => {
  const flag = `--${name}`;
  const matches = args.reduce((all, arg, index) => (arg === flag ? [...all, index] : all), []);
  if (matches.length > 1) throw new Error(`${flag} may only be specified once`);
  if (matches.length === 0) return fallback;
  const value = args[matches[0] + 1];
  if (!/^\d+$/.test(value || '')) throw new Error(`${flag} requires an integer value`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${flag} must be between ${min} and ${max}`);
  }
  return parsed;
};
const MAX_VU = argOf('max-vu', 250, 1, 250);
const DURATION = argOf('duration', 15, 1, 300); // seconds per level
const supportedArgs = new Set(['--max-vu', '--duration']);
for (let index = 0; index < args.length; index += 1) {
  if (!supportedArgs.has(args[index])) throw new Error(`Unsupported argument: ${args[index]}`);
  index += 1;
}

const handleShutdown = (signal) => {
  shutdownSignal = signal;
  process.exitCode = signal === 'SIGINT' ? 130 : 143;
  shutdownController.abort();
  activeServer?.kill('SIGTERM');
};
const handleSigint = () => handleShutdown('SIGINT');
const handleSigterm = () => handleShutdown('SIGTERM');
process.once('SIGINT', handleSigint);
process.once('SIGTERM', handleSigterm);

// ---------------- helpers ----------------
function requestOnce(
  path,
  { method = 'GET', body = null, token = null, collectBody = false, timeoutMs = REQUEST_TIMEOUT_MS } = {}
) {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    if (!path.startsWith('/') || path.startsWith('//')) {
      resolve({ status: 0, ms: 0, body: null, error: 'invalid local request path' });
      return;
    }
    const payload = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.token = token;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);
    let settled = false;
    let responseBytes = 0;
    const chunks = [];
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ms: Number(process.hrtime.bigint() - start) / 1e6, ...result });
    };
    const req = http.request(
      { host: '127.0.0.1', port: PORT, path, method, headers, signal: shutdownController.signal },
      (res) => {
        res.on('data', (chunk) => {
          responseBytes += chunk.length;
          if (responseBytes > MAX_RESPONSE_BYTES) {
            finish({ status: 0, body: null, error: 'response exceeded the 1 MiB limit' });
            res.destroy();
            req.destroy();
            return;
          }
          if (collectBody) chunks.push(chunk);
        });
        res.on('end', () => {
          finish({
            status: res.statusCode || 0,
            body: collectBody ? Buffer.concat(chunks).toString('utf8') : null,
          });
        });
        res.on('error', (error) => finish({ status: 0, body: null, error: error.message }));
        res.on('aborted', () => finish({ status: 0, body: null, error: 'response aborted' }));
      }
    );
    const timer = setTimeout(() => {
      finish({ status: 0, body: null, error: `request timed out after ${timeoutMs} ms` });
      req.destroy();
    }, timeoutMs);
    req.on('error', (error) => finish({ status: 0, body: null, error: error.message }));
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitFor(path, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !shutdownController.signal.aborted) {
    const response = await requestOnce(path, { timeoutMs: 2000 });
    if (response.status === 200) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function parseJsonResponse(response, label) {
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${label} failed with HTTP ${response.status}${response.error ? `: ${response.error}` : ''}`);
  }
  try {
    return JSON.parse(response.body);
  } catch {
    throw new Error(`${label} returned invalid JSON`);
  }
}

async function postJson(path, body) {
  const response = await requestOnce(path, { method: 'POST', body, collectBody: true });
  return parseJsonResponse(response, `POST ${path}`);
}

function procStats(pid) {
  // Linux containers (where Phase 01 runs): /proc gives exact CPU jiffies + RSS.
  // macOS `ps` RSS is stable enough to use; CPU is reported as null rather
  // than fabricated because the platform-specific measurements are unreliable.
  try {
    if (process.platform === 'linux') {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ');
      const utime = Number(stat[13]) + Number(stat[14]); // ticks (100/s)
      const mem = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const rss = Number((mem.match(/VmRSS:\s+(\d+) kB/) || [0, 0])[1]);
      return { cpuTicks: utime, rssKb: rss, cpuUnitPerSecond: 100 };
    }

    const out = execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], {
      encoding: 'utf8',
      timeout: 1000,
    }).trim();
    const rssKb = Number(out);
    if (!Number.isFinite(rssKb) || rssKb <= 0) throw new Error('Unable to read process RSS');
    return { cpuTicks: null, rssKb, cpuUnitPerSecond: 1 };
  } catch {
    return { cpuTicks: null, rssKb: null, cpuUnitPerSecond: 1 };
  }
}

function childEnvironment() {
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
}

function waitForChildExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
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

function forceStopChild(child) {
  if (process.platform === 'win32' || !child.pid) {
    child.kill('SIGKILL');
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  if (await waitForChildExit(child, 15000)) return;
  forceStopChild(child);
  await waitForChildExit(child, 2000);
}

function waitForChildReady(child, getLogs, timeoutMs = 180000) {
  return new Promise((resolve, reject) => {
    let output = '';
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off('data', onData);
      child.off('error', onError);
      child.off('exit', onExit);
    };
    const fail = (error) => {
      cleanup();
      reject(error);
    };
    const onData = (chunk) => {
      output = `${output}${chunk.toString()}`.slice(-8192);
      if (output.includes('[e2e-backend] ready at http://127.0.0.1:')) {
        cleanup();
        resolve();
      }
    };
    const onError = (error) => fail(error);
    const onExit = (code, signal) =>
      fail(new Error(`Disposable backend exited before readiness (code ${code}, signal ${signal}). ${getLogs()}`));
    const timer = setTimeout(() => fail(new Error(`Disposable backend startup timed out. ${getLogs()}`)), timeoutMs);
    child.stdout.on('data', onData);
    child.once('error', onError);
    child.once('exit', onExit);
  });
}

// Runs `vu` concurrent workers, each looping scenario requests for DURATION s.
// Scenario choice is WEIGHTED (a real storefront is read-heavy and does not
// hammer /health/ready): the previous round-robin gave the probe 1/8 of all
// traffic, which inflated throughput and told us nothing about checkout.
function makeScenarioPicker(scenarios) {
  const total = scenarios.reduce((sum, sc) => sum + (sc.weight ?? 1), 0);
  return () => {
    let roll = Math.random() * total;
    for (const sc of scenarios) {
      roll -= sc.weight ?? 1;
      if (roll <= 0) return sc;
    }
    return scenarios[scenarios.length - 1];
  };
}

async function runLevel(level, vu, scenarios, tokens) {
  const stop = Date.now() + DURATION * 1000;
  const results = [];
  const pick = makeScenarioPicker(scenarios);
  const workers = Array.from({ length: vu }, async () => {
    while (Date.now() < stop && !shutdownController.signal.aborted) {
      const sc = pick();
      const token = sc.auth === 'user' ? tokens.user : sc.auth === 'admin' ? tokens.admin : null;
      const r = await requestOnce(sc.path, {
        method: sc.method,
        body: sc.body ? { ...sc.body } : null,
        token,
      });
      results.push({ name: sc.name, status: r.status, ms: r.ms });
    }
  });
  await Promise.all(workers);

  const wall = DURATION;
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
  const errors = results.filter((r) => r.status === 0 || r.status >= 500).length;
  const perScenario = {};
  for (const name of new Set(results.map((r) => r.name))) {
    const rs = results.filter((r) => r.name === name);
    const lats = rs.map((r) => r.ms).sort((a, b) => a - b);
    perScenario[name] = {
      count: rs.length,
      success: rs.filter((r) => r.status >= 200 && r.status < 300).length,
      success_rate: +((rs.filter((r) => r.status >= 200 && r.status < 300).length / rs.length) * 100).toFixed(2),
      client_errors: rs.filter((r) => r.status >= 400 && r.status < 500).length,
      rps: +(rs.length / wall).toFixed(1),
      avg_ms: +(lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(1),
      p50_ms: +percentile(lats, 50).toFixed(1),
      p95_ms: +percentile(lats, 95).toFixed(1),
      p99_ms: +percentile(lats, 99).toFixed(1),
      max_ms: +lats[lats.length - 1].toFixed(1),
      errors: rs.filter((r) => r.status === 0 || r.status >= 500).length,
    };
  }
  return {
    level,
    vu,
    duration_s: wall,
    total_requests: results.length,
    throughput_rps: +(results.length / wall).toFixed(1),
    error_rate: +((errors / Math.max(1, results.length)) * 100).toFixed(2),
    // 4xx are not server faults, but they must be visible: an exhausted stock
    // or a rejected checkout shows up here, never as silent success.
    client_error_rate: +(
      (results.filter((r) => r.status >= 400 && r.status < 500).length /
        Math.max(1, results.length)) *
      100
    ).toFixed(2),
    latency: {
      avg_ms: +(latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length)).toFixed(1),
      p50_ms: +percentile(latencies, 50).toFixed(1),
      p95_ms: +percentile(latencies, 95).toFixed(1),
      p99_ms: +percentile(latencies, 99).toFixed(1),
    },
    scenarios: perScenario,
  };
}

// ---------------- main ----------------
async function main() {
  let server;
  let serverLogs = '';
  try {
    console.log('=== NovaCart Load Test Harness ===');
    console.log(`Target: ${BASE} (disposable in-memory backend only)`);
    const LEVELS = [1, 10, 50, 100, MAX_VU].filter((v, i, a) => a.indexOf(v) === i && v <= MAX_VU);
    console.log(`Levels: ${LEVELS.join(', ')} VUs | ${DURATION}s each | stop-if: err>5% or p95>3000ms`);

    console.log('\n[1/4] Booting backend via e2e-server.mjs ...');
    server = spawn(process.execPath, [join(HERE, 'e2e-server.mjs')], {
      cwd: BACKEND_DIR,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...childEnvironment(),
        E2E_PORT: String(PORT),
        E2E_STOCK: '1000000',
        RATE_LIMIT_MAX: '100000000',
      },
    });
    activeServer = server;
    const appendLogs = (stream, chunk) => {
      const text = chunk.toString();
      serverLogs = `${serverLogs}${text}`.slice(-8192);
      stream.write(text);
    };
    server.stdout.on('data', (chunk) => appendLogs(process.stdout, chunk));
    server.stderr.on('data', (chunk) => appendLogs(process.stderr, chunk));

    await waitForChildReady(server, () => serverLogs);
    if (!(await waitFor('/health/ready', 10000))) {
      throw new Error(`Disposable backend failed its loopback readiness check. ${serverLogs}`);
    }

    const pidMatch = serverLogs.match(/\[e2e-backend\] server pid: (\d+)/);
    if (!pidMatch) throw new Error('Disposable backend did not report its server process id');
    const serverPid = Number(pidMatch[1]);
    console.log(`Backend ready (pid ${serverPid}).`);

    const adminResponse = await requestOnce('/api/user/admin', {
      method: 'POST',
      body: { email: 'e2e-admin@example.com', password: 'e2e-admin-password-1' },
      collectBody: true,
    });
    const adminToken = parseJsonResponse(adminResponse, 'Disposable admin login')?.token;

    const userEmail = `load-${Date.now()}@example.com`;
    const register = parseJsonResponse(
      await requestOnce('/api/user/register', {
        method: 'POST',
        body: { name: 'Load Tester', email: userEmail, password: 'Load!Test123' },
        collectBody: true,
      }),
      'Disposable shopper registration'
    );

    const listBody = parseJsonResponse(
      await requestOnce('/api/product/list?limit=10', { collectBody: true }),
      'Disposable product listing'
    );
    const product = listBody.products?.[0];
    if (!product?._id || !adminToken || !register.token) {
      throw new Error('Fixture preparation failed: required local product or auth fixture is missing');
    }
    const tokens = { user: register.token, admin: adminToken };
    console.log('[2/4] Fixtures ready (shopper token, admin token, product).');

    const initialProduct = await postJson('/api/product/single', {
      productId: String(product._id),
    });
    const initialStock = initialProduct?.product?.stockQuantity ?? null;

  // 3. Scenario mix — weights approximate a real storefront session: mostly
  //    catalog reads, some authenticated reads, and a real checkout write
  //    (order creation + atomic stock reservation + user history + analytics).
  //    The health probe keeps a token share only (it is a probe, not traffic).
  const loadAddress = {
    firstName: 'Load',
    lastName: 'Tester',
    email: 'load@example.com',
    street: '1 Load Street',
    city: 'Springfield',
    state: 'IL',
    zipcode: '62701',
    country: 'USA',
    phone: '5550100',
  };

  const scenarios = [
    { name: 'GET /health/ready', path: '/health/ready', weight: 0.02 },
    { name: 'GET /api/product/list', path: '/api/product/list?page=1&limit=12', weight: 0.25 },
    { name: 'GET /api/product/list?search', path: '/api/product/list?page=1&limit=12&search=iPhone', weight: 0.10 },
    { name: 'POST /api/product/single', path: '/api/product/single', method: 'POST', body: { productId: String(product._id) }, weight: 0.20 },
    { name: 'GET /api/category/list', path: '/api/category/list', weight: 0.05 },
    { name: 'POST /api/orders/userorders (auth)', path: '/api/orders/userorders', method: 'POST', body: {}, auth: 'user', weight: 0.10 },
    { name: 'POST /api/cart/get (auth)', path: '/api/cart/get', method: 'POST', body: {}, auth: 'user', weight: 0.13 },
    { name: 'GET /api/orders/all (admin)', path: '/api/orders/all', auth: 'admin', weight: 0.05 },
    {
      name: 'POST /api/orders (checkout write)',
      path: '/api/orders',
      method: 'POST',
      body: {
        items: [{ productId: String(product._id), quantity: 1, color: 'Black' }],
        address: loadAddress,
        paymentMethod: 'COD',
      },
      auth: 'user',
      weight: 0.10,
    },
  ];

  // 4. Run levels with escalation guard + resource sampling.
  console.log('[3/4] Running load levels ...');
  const levelsOut = [];
  let checkoutSuccesses = 0;
  let checkoutAttempts = 0;
  for (const vu of LEVELS) {
    if (shutdownSignal) return;
    const before = procStats(serverPid);
    const t0 = Date.now();
    const res = await runLevel(`VU=${vu}`, vu, scenarios, tokens);
    if (shutdownSignal) return;
    const after = procStats(serverPid);
    const elapsedS = Math.max(0.001, (Date.now() - t0) / 1000);
    const measurableCpu =
      Number.isFinite(before.cpuTicks) &&
      Number.isFinite(after.cpuTicks) &&
      before.cpuUnitPerSecond === after.cpuUnitPerSecond &&
      after.cpuTicks >= before.cpuTicks;
    const cpuSeconds = measurableCpu
      ? (after.cpuTicks - before.cpuTicks) / before.cpuUnitPerSecond
      : null;
    const cpuPct = measurableCpu ? +((cpuSeconds / elapsedS) * 100).toFixed(1) : null; // % of ONE core
    const rssMb = Number.isFinite(after.rssKb) ? +(after.rssKb / 1024).toFixed(1) : null;
    Object.assign(res, {
      server_cpu_pct_one_core: cpuPct,
      server_rss_mb: rssMb,
    });
    levelsOut.push(res);
    const checkout = res.scenarios[CHECKOUT_SCENARIO];
    checkoutSuccesses += checkout?.success || 0;
    checkoutAttempts += checkout?.count || 0;
    console.log(
      `  VU=${String(vu).padStart(3)} → ${res.total_requests} req | ${res.throughput_rps} rps | ` +
      `avg ${res.latency.avg_ms}ms | p50 ${res.latency.p50_ms} | p95 ${res.latency.p95_ms} | ` +
      `p99 ${res.latency.p99_ms} | err ${res.error_rate}% | 4xx ${res.client_error_rate}% | ` +
      `rss ${rssMb === null ? 'n/a' : `${rssMb}MB`} | cpu ${cpuPct === null ? 'n/a (non-Linux host)' : `${cpuPct}%`}`
    );

    // Escalation guard.
    if (res.error_rate > 5) { console.log('  ⛔ stopping: error rate > 5%'); break; }
    if (res.latency.p95_ms > 3000) { console.log('  ⛔ stopping: p95 > 3000ms'); break; }
    if (rssMb !== null && rssMb > 2500) { console.log('  ⛔ stopping: RSS > 2.5GB safety limit'); break; }
    await new Promise((r) => setTimeout(r, 3000)); // cool-down between levels
  }

  // 5. Recovery check: after peak load, does the server still respond fast?
  console.log('[4/4] Post-load recovery check ...');
  await new Promise((r) => setTimeout(r, 3000));
  if (shutdownSignal) return;
  const recovery = [];
  for (let i = 0; i < 5; i++) recovery.push(await requestOnce('/health/ready'));
  if (shutdownSignal) return;
  const recoveryAvg = +(recovery.reduce((a, b) => a + b.ms, 0) / recovery.length).toFixed(1);
  const recoveryOk = recovery.every((r) => r.status === 200);
  console.log(`  Recovery: /health/ready avg ${recoveryAvg}ms, all-200=${recoveryOk}`);

  // Stock consistency: every successful checkout decrements exactly one unit
  // of the product under load. Any drift means a lost update or a double
  // reservation that the level metrics would not show.
  const finalProduct = await postJson('/api/product/single', {
    productId: String(product._id),
  });
  const finalStock = finalProduct?.product?.stockQuantity ?? null;
  const expectedFinal = initialStock === null ? null : initialStock - checkoutSuccesses;
  const stockConsistent = expectedFinal === null ? null : finalStock === expectedFinal;

  const summary = {
    generated_at: new Date().toISOString(),
    // Measured, not claimed: the previous string was a hardcoded "2 vCPU /
    // 4 GB sandbox" that travelled into every result file regardless of host.
    environment: `${os.platform()} ${os.arch()} — ${os.cpus().length} vCPU, ${(
      os.totalmem() /
      1024 ** 3
    ).toFixed(1)} GB RAM, Node ${process.version}, in-memory MongoDB`,
    scenario_mix: scenarios.map((sc) => ({ name: sc.name, weight: sc.weight ?? 1 })),
    checkout: {
      attempts: checkoutAttempts,
      successful_orders: checkoutSuccesses,
      success_rate: checkoutAttempts ? +((checkoutSuccesses / checkoutAttempts) * 100).toFixed(2) : null,
    },
    stock_consistency: {
      initial_stock: initialStock,
      final_stock: finalStock,
      expected_final: expectedFinal,
      consistent: stockConsistent,
    },
    load_notes: [
      'POST /api/orders exercises the real checkout write path (server-side pricing, atomic stock reservation, user history, analytics).',
      'PayPal network calls are NOT part of the mix: capture/webhook latency is dominated by the external provider. The app-side work per payment is what this mix measures.',
    ],
    resource_sampling: 'RSS is sampled from /proc (Linux) or ps (macOS); CPU is null on non-Linux hosts, never reported as 0',
    duration_per_level_s: DURATION,
    levels: levelsOut,
    recovery: { health_ready_avg_ms: recoveryAvg, all_200: recoveryOk },
    notes: [
      'Maximum load is capped at 250 VU; higher levels require a separately designed benchmark.',
      'Write-heavy order placement runs against a fixture product seeded with 1,000,000 units so the mix measures serving capacity, not inventory exhaustion.',
      'Per-scenario 4xx counts and success rates are reported: an exhausted stock or rejected checkout can never look like success.',
      'CPU percent is relative to ONE core (200% = both cores saturated).',
    ],
  };
  // Write the artifact: create the PARENT directory only. The previous
  // `OUT.replace('/load-results.json','')` mkdir'ed the output path itself for
  // any non-default LOAD_TEST_OUT, which then failed writeFileSync with EISDIR.
  fs.mkdirSync(dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
  console.log(`\nResults written to ${OUT}`);
  } finally {
    await stopChild(server);
    if (activeServer === server) activeServer = null;
  }
}

main().catch((error) => {
  if (!shutdownSignal) {
    console.error(`Load test failed: ${error.message}`);
    process.exitCode = 1;
  }
}).finally(() => {
  process.off('SIGINT', handleSigint);
  process.off('SIGTERM', handleSigterm);
});
