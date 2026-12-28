const { spawn } = require('node:child_process');
const path = require('node:path');

const frontend = path.join(__dirname, 'frontend');
const env = {
  ...process.env,
  NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000',
  NEXT_PUBLIC_API_BASE_URL: 'http://127.0.0.1:18233',
  NEXT_PUBLIC_LEGACY_SITE_URL: 'http://127.0.0.1:18233',
  ITCLUB_E2E_BASE_URL: 'http://127.0.0.1:3000',
  ITCLUB_LEGACY_SITE_URL: 'http://127.0.0.1:18233',
};
const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function main() {
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1', '--port', '3000'], {
    cwd: frontend,
    env,
    stdio: 'inherit',
  });
  let serverExitCode = null;
  server.once('exit', (code) => { serverExitCode = code ?? 1; });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (serverExitCode !== null) throw new Error(`Next dev server exited with code ${serverExitCode}.`);
      try {
        const response = await fetch('http://127.0.0.1:3000/code-lab');
        ready = response.status === 200;
        if (ready) break;
      } catch {}
      await delay(500);
    }
    if (!ready) throw new Error('Next dev server did not become ready at /code-lab.');

    const test = spawn(process.execPath, [
      'node_modules/playwright/cli.js', 'test', 'e2e/code-lab.spec.ts',
      '--grep-invert', 'serves Monaco|serves only', '--workers=1', '--trace=off',
    ], { cwd: frontend, env, stdio: 'inherit' });
    const testCode = await new Promise((resolve, reject) => {
      test.once('error', reject);
      test.once('exit', (code) => resolve(code ?? 1));
    });
    process.exitCode = testCode;
  } finally {
    if (server.exitCode === null) {
      server.kill();
      await new Promise((resolve) => server.once('exit', resolve));
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});