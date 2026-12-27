import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const workspace = path.resolve(import.meta.dirname, '..');
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yunhui-workbench-test-')));
const require = createRequire(import.meta.url);
const bundle = path.join(scratch, 'workbench.cjs');
let passed = 0;

await build({
  stdin: {
    contents: `
      export * from './src/core/workbench.ts';
      export { memberAction, openWorkbench } from './src/main/member.ts';
      export { AuroraStore } from './src/core/store/index.ts';
    `,
    resolveDir: workspace,
    loader: 'ts',
  },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  logLevel: 'silent',
  plugins: [
    {
      name: 'isolated-electron',
      setup(builder) {
        builder.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'workbench-test' }));
        builder.onLoad({ filter: /.*/, namespace: 'workbench-test' }, () => ({
          contents: `
            export const app = globalThis.__workbenchElectron.app;
            export const safeStorage = globalThis.__workbenchElectron.safeStorage;
            export const shell = globalThis.__workbenchElectron.shell;
          `,
          loader: 'js',
        }));
      },
    },
  ],
});

const opened = [];
globalThis.__workbenchElectron = {
  app: { getPath: () => scratch },
  safeStorage: { isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'basic_text' },
  shell: { openExternal: async (url) => { opened.push(url); } },
};

const api = require(bundle);
const store = new api.AuroraStore(path.join(scratch, 'data'));

async function test(label, fn) {
  await fn();
  passed++;
  console.log(`PASS ${label}`);
}

try {
  await test('default member.openWorkbench degrades safely to https://ai.yunhui.me without login or safeStorage', async () => {
    opened.length = 0;
    const res = await api.memberAction(store, 'member.openWorkbench', {});
    assert.deepEqual(res, { ok: true, url: 'https://ai.yunhui.me/', mode: 'direct' });
    assert.deepEqual(opened, ['https://ai.yunhui.me/']);
  });

  await test('member.openWorkbench supports valid one-time SSO ticket on ai.yunhui.me/sso', async () => {
    opened.length = 0;
    const ticket = 'one_time_ticket_9f8e7d6c5b4a3210';
    const res = await api.memberAction(store, 'member.openWorkbench', { ticket });
    assert.deepEqual(res, {
      ok: true,
      url: `https://ai.yunhui.me/sso?ticket=${ticket}`,
      mode: 'sso-ticket',
    });
    assert.deepEqual(opened, [`https://ai.yunhui.me/sso?ticket=${ticket}`]);
  });

  await test('whitelist allows only https://ai.yunhui.me, https://api.yunhui.me and https://yunhui.me', async () => {
    for (const url of ['https://ai.yunhui.me', 'https://api.yunhui.me/dashboard', 'https://yunhui.me/pricing']) {
      opened.length = 0;
      const res = await api.memberAction(store, 'member.openWorkbench', { targetUrl: url });
      assert.equal(res.ok, true);
      assert.equal(opened.length, 1);
      assert.equal(new URL(opened[0]).origin, new URL(url).origin);
    }
  });

  await test('protocol injection and non-whitelisted domains are strictly rejected before shell.openExternal', async () => {
    const blocked = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(document.cookie)',
      'file:///C:/Windows/win.ini',
      'file:///etc/passwd',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'http://ai.yunhui.me',
      'http://api.yunhui.me',
      'ms-windows-store://pdp/?productid=123',
      'https://evil.example',
      'https://ai.yunhui.me.evil.example',
      'https://evil.yunhui.me',
      'https://yunqiao.me',
      'https://user:pass@ai.yunhui.me',
      'https://ai.yunhui.me@evil.example',
      'https://ai.yunhui.me:8443',
      'https://ai.yunhui.me\\@evil.example',
      'https://ai.yunhui.me\n',
      'not-a-url',
    ];
    for (const targetUrl of blocked) {
      opened.length = 0;
      await assert.rejects(() => api.memberAction(store, 'member.openWorkbench', { targetUrl }));
      assert.equal(opened.length, 0, `shell.openExternal must not be called for ${targetUrl}`);
    }
  });

  await test('plaintext JWT and sk- API keys are rejected in both ticket and targetUrl', async () => {
    const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturePayload123456';
    const fakeKey = 'sk-fixture-secret-key-9876543210';
    for (const badTicket of [fakeJwt, fakeKey, 'SK-upper-fixture-key-1234', 'short', 'ticket with spaces 12345', 'ticket?inject=1234567890']) {
      opened.length = 0;
      await assert.rejects(() => api.memberAction(store, 'member.openWorkbench', { ticket: badTicket }));
      assert.equal(opened.length, 0);
    }
    for (const badUrl of [
      `https://ai.yunhui.me/?jwt=${fakeJwt}`,
      `https://ai.yunhui.me/?token=abc123`,
      `https://ai.yunhui.me/?api_key=${fakeKey}`,
      `https://ai.yunhui.me/?foo=${fakeKey}`,
      `https://ai.yunhui.me/#${fakeJwt}`,
      `https://api.yunhui.me/${fakeKey}`,
    ]) {
      opened.length = 0;
      await assert.rejects(() => api.memberAction(store, 'member.openWorkbench', { targetUrl: badUrl }));
      assert.equal(opened.length, 0);
    }
  });

  await test('SSO ticket cannot be paired with a non-workbench targetUrl', async () => {
    opened.length = 0;
    await assert.rejects(() =>
      api.memberAction(store, 'member.openWorkbench', {
        targetUrl: 'https://api.yunhui.me',
        ticket: 'one_time_ticket_9f8e7d6c5b4a3210',
      }),
    );
    assert.equal(opened.length, 0);
  });

  console.log(`Workbench security & SSO extension: ${passed} tests passed.`);
} finally {
  delete globalThis.__workbenchElectron;
  assert.equal(path.dirname(scratch), fs.realpathSync(os.tmpdir()));
  assert(path.basename(scratch).startsWith('yunhui-workbench-test-'));
  fs.rmSync(scratch, { recursive: true, force: true });
}
