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

  await test('resolveWorkbenchUrl handles null, undefined and non-object inputs without TypeError', () => {
    assert.equal(api.resolveWorkbenchUrl(null), 'https://ai.yunhui.me');
    assert.equal(api.resolveWorkbenchUrl(undefined), 'https://ai.yunhui.me');
    assert.equal(api.resolveWorkbenchUrl(), 'https://ai.yunhui.me');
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

  await test('whitelist allows only https://ai.yunhui.me, https://api.yunhui.me and https://yunhui.me with safe paths and query params', async () => {
    const allowed = [
      'https://ai.yunhui.me',
      'https://ai.yunhui.me/?tab=image',
      'https://ai.yunhui.me/?returnTo=/chat',
      'https://ai.yunhui.me/?returnTo=https%3A%2F%2Fai.yunhui.me%2Fchat',
      'https://api.yunhui.me/dashboard',
      'https://yunhui.me/pricing',
    ];
    for (const url of allowed) {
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

  await test('plaintext JWT and sk- API keys are rejected in ticket, query, path, hash, percent-encoded and underscore-prefixed forms', async () => {
    const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturePayload123456';
    const encodedDotJwt = fakeJwt.replace(/\./g, '%2e');
    const doubleEncodedDotJwt = fakeJwt.replace(/\./g, '%252e');
    const fakeKey = 'sk-fixture-secret-key-9876543210';

    for (const badTicket of [
      fakeJwt,
      fakeKey,
      'SK-upper-fixture-key-1234',
      'abc_sk-1234567890abcdef',
      'prefix_eyJhbGciOiJIUzI1',
      'short',
      'ticket with spaces 12345',
      'ticket?inject=1234567890',
    ]) {
      opened.length = 0;
      await assert.rejects(() => api.memberAction(store, 'member.openWorkbench', { ticket: badTicket }));
      assert.equal(opened.length, 0, `bad ticket must not open: ${badTicket}`);
    }

    for (const badUrl of [
      `https://ai.yunhui.me/?jwt=${fakeJwt}`,
      'https://ai.yunhui.me/?token=abc123',
      `https://ai.yunhui.me/?api_key=${fakeKey}`,
      `https://ai.yunhui.me/?foo=${fakeKey}`,
      `https://ai.yunhui.me/#${fakeJwt}`,
      `https://api.yunhui.me/${fakeKey}`,
      'https://ai.yunhui.me/%73k-fixture123456',
      'https://ai.yunhui.me/#%73k-fixture123456',
      'https://ai.yunhui.me/%2573k-fixture123456',
      `https://ai.yunhui.me/?x=${encodedDotJwt}`,
      `https://ai.yunhui.me/?x=${doubleEncodedDotJwt}`,
      `https://ai.yunhui.me/?x=foo_${fakeKey}`,
      `https://ai.yunhui.me/?x=foo_${fakeJwt}`,
      `https://ai.yunhui.me/#foo_${fakeKey}`,
    ]) {
      opened.length = 0;
      await assert.rejects(() => api.memberAction(store, 'member.openWorkbench', { targetUrl: badUrl }));
      assert.equal(opened.length, 0, `secret URL must not open: ${badUrl}`);
    }
  });

  await test('URL hash fragments with sensitive parameters are strictly blocked', async () => {
    const blockedHashes = [
      'https://ai.yunhui.me/#token=abc123',
      'https://ai.yunhui.me/#access_token=abc123',
      'https://ai.yunhui.me/#api_key=abc123',
      'https://ai.yunhui.me/#jwt=abc123',
      'https://ai.yunhui.me/#refresh_token=abc123',
      'https://ai.yunhui.me/#id_token=abc123',
      'https://ai.yunhui.me/#auth_token=abc123',
      'https://ai.yunhui.me/#/callback?access_token=abc123',
      'https://ai.yunhui.me/#?token=abc123',
      'https://ai.yunhui.me/#%74oken=abc123',
      'https://ai.yunhui.me/#foo=1&api_key=abc123',
    ];
    for (const targetUrl of blockedHashes) {
      opened.length = 0;
      await assert.rejects(() => api.memberAction(store, 'member.openWorkbench', { targetUrl }));
      assert.equal(opened.length, 0, `hash sensitive URL must not open: ${targetUrl}`);
    }
  });

  await test('open-redirect parameters pointing outside YunHui whitelist are blocked', async () => {
    const blockedRedirects = [
      'https://ai.yunhui.me/?returnTo=https://evil.com',
      'https://ai.yunhui.me/?return_to=https://evil.com/phish',
      'https://ai.yunhui.me/?redirect=//evil.com',
      'https://ai.yunhui.me/?redirect=%2F%2Fevil.com',
      'https://ai.yunhui.me/?redirect_uri=http://ai.yunhui.me/cb',
      'https://ai.yunhui.me/?next=javascript:alert(1)',
      'https://ai.yunhui.me/?callback=javascript%3Aalert(1)',
      'https://ai.yunhui.me/?url=https://yunqiao.me',
      'https://ai.yunhui.me/?returnTo=/\\evil.com',
      'https://ai.yunhui.me/?returnTo=evil.com',
      'https://ai.yunhui.me/?returnTo=/chat?token=leak123',
      'https://ai.yunhui.me/#/sso?returnTo=https://evil.com',
    ];
    for (const targetUrl of blockedRedirects) {
      opened.length = 0;
      await assert.rejects(() => api.memberAction(store, 'member.openWorkbench', { targetUrl }));
      assert.equal(opened.length, 0, `open-redirect URL must not open: ${targetUrl}`);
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
