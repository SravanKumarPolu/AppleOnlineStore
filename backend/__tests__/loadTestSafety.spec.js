import { describe, it, expect } from '@jest/globals';
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_DIR = fileURLToPath(new URL('../', import.meta.url));
const LOAD_TEST = join(BACKEND_DIR, 'scripts', 'load-test.mjs');
const E2E_SERVER = join(BACKEND_DIR, 'scripts', 'e2e-server.mjs');

function runLoadTest(args, overrides = {}) {
  const result = spawnSync(process.execPath, [LOAD_TEST, ...args], {
    cwd: BACKEND_DIR,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: process.env.TMPDIR,
      ...overrides,
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  return `${result.stdout || ''}${result.stderr || ''}`;
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (exited) => {
      clearTimeout(timer);
      child.off('exit', onExit);
      child.off('error', onError);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const onError = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

describe('disposable load-test safety', () => {
  it('rejects remote target overrides and the former remote opt-in', () => {
    const output = runLoadTest(['--allow-remote'], {
      LOAD_TEST_BASE: 'http://169.254.169.254',
    });

    expect(output).toContain('Unsupported argument: --allow-remote');
    expect(output).not.toContain('169.254.169.254');
  });

  it.each([
    [['--max-vu', '0'], {}],
    [['--max-vu', '251'], {}],
    [['--duration', '301'], {}],
    [['--max-vu', '1'], { LOAD_TEST_PORT: '80' }],
  ])('refuses invalid load limits or target ports before starting', (args, env) => {
    const output = runLoadTest(args, env);
    expect(output).not.toContain('Booting backend');
    expect(output).toMatch(/must be|requires an integer/);
  });

  it('does not treat an unrelated listener on the target port as its backend', async () => {
    let readinessRequests = 0;
    const occupiedServer = createServer((req, res) => {
      if (req.url === '/health/ready') readinessRequests += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"status":"ready"}');
    });
    await new Promise((resolve) => occupiedServer.listen(0, '127.0.0.1', resolve));
    const port = occupiedServer.address().port;

    let child;
    try {
      const output = await new Promise((resolve, reject) => {
        child = spawn(process.execPath, [E2E_SERVER], {
          cwd: BACKEND_DIR,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            TMPDIR: process.env.TMPDIR,
            E2E_PORT: String(port),
            FRONTEND_URL: 'http://localhost:5173',
            ADMIN_URL: 'http://localhost:5174',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        const append = (chunk) => {
          output = `${output}${chunk.toString()}`.slice(-8192);
        };
        child.stdout.on('data', append);
        child.stderr.on('data', append);
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error('E2E server did not detect the occupied target port'));
        }, 60000);
        child.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.once('exit', (code) => {
          clearTimeout(timer);
          resolve({ code, output });
        });
      });

      expect(output.code).not.toBe(0);
      expect(output.output).toContain('EADDRINUSE');
      expect(readinessRequests).toBe(0);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      await new Promise((resolve) => occupiedServer.close(resolve));
    }
  }, 70000);

  it('cleans up the disposable backend when the load test receives SIGINT', async () => {
    const portServer = createServer();
    await new Promise((resolve) => portServer.listen(0, '127.0.0.1', resolve));
    const port = portServer.address().port;
    await new Promise((resolve) => portServer.close(resolve));

    const outputPath = join(tmpdir(), `novacart-load-test-${process.pid}-${Date.now()}.json`);
    const child = spawn(process.execPath, [LOAD_TEST, '--max-vu', '1', '--duration', '15'], {
      cwd: BACKEND_DIR,
      detached: process.platform !== 'win32',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        LOAD_TEST_PORT: String(port),
        LOAD_TEST_OUT: outputPath,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const append = (chunk) => {
      output = `${output}${chunk.toString()}`.slice(-8192);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Load test did not become ready. ${output}`)), 120000);
        const onData = () => {
          if (!output.includes('Backend ready (pid ')) return;
          clearTimeout(timer);
          child.stdout.off('data', onData);
          child.off('exit', onExit);
          child.off('error', onError);
          resolve();
        };
        const onExit = (code, signal) => {
          clearTimeout(timer);
          child.stdout.off('data', onData);
          child.off('error', onError);
          reject(new Error(`Load test exited before readiness (code ${code}, signal ${signal}). ${output}`));
        };
        const onError = (error) => {
          clearTimeout(timer);
          child.stdout.off('data', onData);
          child.off('exit', onExit);
          reject(error);
        };
        child.stdout.on('data', onData);
        child.once('exit', onExit);
        child.once('error', onError);
      });

      child.kill('SIGINT');
      expect(await waitForExit(child, 30000)).toBe(true);
      expect(child.exitCode).toBe(130);

      let probe;
      let lastError;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        probe = createServer();
        try {
          await new Promise((resolve, reject) => {
            probe.once('error', reject);
            probe.listen(port, '127.0.0.1', resolve);
          });
          break;
        } catch (error) {
          lastError = error;
          if (error.code !== 'EADDRINUSE') throw error;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      if (!probe?.listening) throw new Error(`Load-test backend still owns port ${port}. ${lastError?.message}`);
      await new Promise((resolve) => probe.close(resolve));
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGINT');
        if (!(await waitForExit(child, 20000))) {
          if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
          else child.kill('SIGKILL');
          await waitForExit(child, 2000);
        }
      }
      rmSync(outputPath, { force: true });
    }
  }, 180000);
});
