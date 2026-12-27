/** Deterministic security hardening tests for v0.6.14 (P0-7, P1-3, P1-4, P2-3, and server PHP static checks). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const workspace = path.resolve(import.meta.dirname, '..');
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yunhui-sec-hardening-')));
let passed = 0;
async function test(label, fn) {
  await fn();
  passed++;
  console.log(`PASS ${label}`);
}

try {
  const bundle = path.join(scratch, 'sec.cjs');
  await build({
    stdin: {
      contents: [
        "export * from './src/core/pathSecurity.ts';",
        "export * from './src/core/store/index.ts';",
        "export * from './src/core/actions.ts';",
        "export * from './src/core/cloud.ts';",
      ].join('\n'),
      resolveDir: workspace,
      loader: 'ts',
    },
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent',
  });
  const m = createRequire(import.meta.url)(bundle);

  /* ---------------- P0-7: app.openPath sandboxing ---------------- */
  const homeDir = path.join(scratch, 'home');
  const storeDir = path.join(scratch, 'store');
  const userDataDir = path.join(scratch, 'userData');
  const codexDir = path.join(homeDir, '.codex');
  const claudeDir = path.join(homeDir, '.claude');
  const skillDir = path.join(codexDir, 'skills', 'demo-skill');
  const outsideDir = path.join(scratch, 'outside');
  const prefixSiblingDir = path.join(homeDir, '.codex-evil');
  for (const dir of [storeDir, userDataDir, codexDir, claudeDir, skillDir, outsideDir, prefixSiblingDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const agentsMd = path.join(codexDir, 'AGENTS.md');
  const fakeExe = path.join(codexDir, 'malicious.exe');
  const fakeBat = path.join(storeDir, 'run.bat');
  const outsideFile = path.join(outsideDir, 'secret.txt');
  const siblingFile = path.join(prefixSiblingDir, 'trap.txt');
  fs.writeFileSync(agentsMd, '# rules\n');
  fs.writeFileSync(fakeExe, 'MZ');
  fs.writeFileSync(fakeBat, '@echo off\n');
  fs.writeFileSync(outsideFile, 'outside');
  fs.writeFileSync(siblingFile, 'sibling');

  const roots = m.defaultSafeOpenRoots({ storeDir, userDataDir, homeDir, codexHomeDir: codexDir });

  await test('P0-7: rejects non-string, empty, NUL, control chars, UNC, device and relative paths', async () => {
    const badInputs = [
      null,
      undefined,
      123,
      {},
      '',
      '   ',
      `${codexDir}\0evil`,
      `${codexDir}\n`,
      `${codexDir}\r`,
      '\\\\evil.example\\share\\payload.exe',
      '//evil.example/share/payload.exe',
      '\\\\?\\C:\\Windows\\System32',
      '\\\\.\\pipe\\docker_engine',
      'C:\\\\Windows\\System32',
      'C:relative.txt',
      'relative/path',
      '../outside/secret.txt',
    ];
    for (const input of badInputs) {
      assert.throws(() => m.resolveSafeOpenPath(input, roots), /路径|共享|设备/);
    }
  });

  await test('P0-7/R2: rejects mixed-slash UNC, NT object prefixes and Windows NTFS ADS before realpath', async () => {
    const uncAndNtInputs = [
      '\\/evil.example/share/a',
      '/\\evil.example\\share\\a',
      '\\??\\C:\\Windows',
      '/??/C:/Windows',
    ];
    for (const input of uncAndNtInputs) {
      assert.equal(m.isUncOrDevicePath(input), true, `Expected isUncOrDevicePath true for ${input}`);
      assert.throws(
        () => m.resolveSafeOpenPath(input, roots),
        (err) => /网络共享或设备/.test(err.message) && !/不存在或无法访问/.test(err.message),
      );
    }
    if (process.platform === 'win32') {
      const adsInputs = [
        `${agentsMd}:evil`,
        `${agentsMd}:Zone.Identifier`,
        path.join(codexDir, 'file.md:stream'),
      ];
      for (const input of adsInputs) {
        assert.throws(
          () => m.resolveSafeOpenPath(input, roots),
          (err) => /NTFS 备用数据流/.test(err.message) && !/不存在或无法访问/.test(err.message),
        );
      }
    }
  });

  await test('P0-7: rejects paths outside whitelist and sibling prefix-confusion directories', async () => {
    assert.throws(() => m.resolveSafeOpenPath(outsideDir, roots), /安全限制/);
    assert.throws(() => m.resolveSafeOpenPath(outsideFile, roots), /安全限制/);
    assert.throws(() => m.resolveSafeOpenPath(prefixSiblingDir, roots), /安全限制/);
    assert.throws(() => m.resolveSafeOpenPath(siblingFile, roots), /安全限制/);
    assert.throws(() => m.resolveSafeOpenPath(path.join(codexDir, '..', '..', 'outside', 'secret.txt'), roots), /安全限制/);
  });

  await test('P0-7: rejects symlink inside managed root escaping to outside directory', async () => {
    const linkPath = path.join(codexDir, 'escape-link');
    let created = false;
    try {
      fs.symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
      created = true;
    } catch {
      /* Symlink creation may require privilege on some Windows setups. */
    }
    if (created) {
      assert.throws(() => m.resolveSafeOpenPath(linkPath, roots), /安全限制/);
      assert.throws(() => m.resolveSafeOpenPath(path.join(linkPath, 'secret.txt'), roots), /安全限制/);
    }
  });

  await test('P0-7: opens managed directories with openDirectory and locates managed files with showItemInFolder only', async () => {
    const openedDirs = [];
    const shownFiles = [];
    const handlers = {
      openDirectory: async (dir) => { openedDirs.push(dir); return ''; },
      showItemInFolder: (file) => { shownFiles.push(file); },
    };

    const dirRes = await m.openSafePath(skillDir, roots, handlers);
    assert.equal(dirRes.ok, true);
    assert.equal(dirRes.kind, 'directory');
    assert.equal(openedDirs.length, 1);
    assert.equal(shownFiles.length, 0);

    for (const file of [agentsMd, fakeExe, fakeBat]) {
      const fileRes = await m.openSafePath(file, roots, handlers);
      assert.equal(fileRes.ok, true);
      assert.equal(fileRes.kind, 'file');
    }
    assert.equal(openedDirs.length, 1, 'Files (including .exe/.bat) must never be passed to shell.openPath');
    assert.equal(shownFiles.length, 3);
  });

  /* ---------------- P1-3: openExternal & legacy inject.* removal ---------------- */
  await test('P1-3: allowedExternalUrl permits only https and ms-windows-store without credentials', () => {
    assert.equal(m.allowedExternalUrl('https://yunhui.me/docs'), 'https://yunhui.me/docs');
    assert.equal(m.allowedExternalUrl('https://github.com/yunhui201/yunhui.me/releases/latest'), 'https://github.com/yunhui201/yunhui.me/releases/latest');
    assert.equal(m.allowedExternalUrl('ms-windows-store://pdp/?productid=9NBLGGH4NNS1'), 'ms-windows-store://pdp/?productid=9NBLGGH4NNS1');

    for (const bad of [
      'http://yunhui.me',
      'http://127.0.0.1:3425',
      'file:///C:/Windows/win.ini',
      'javascript:alert(1)',
      'smb://attacker.test/share',
      'https://user:pass@yunhui.me',
      'https://yunhui.me/\nheader',
      '',
      null,
    ]) {
      assert.throws(() => m.allowedExternalUrl(bad), /不支持的外部链接/);
    }
  });

  await test('P1-3: legacy inject.run, inject.saveScript and inject.deleteScript actions are removed', async () => {
    const actionStore = new m.AuroraStore(path.join(scratch, 'actions-store'));
    const deps = {
      store: actionStore,
      dataDir: actionStore.dir,
      gatewayStatus: () => ({ running: false, host: '127.0.0.1', port: 3425, requests: 0, errors: 0 }),
      gatewayUrl: () => 'http://127.0.0.1:3425',
      platform: process.platform,
      version: '0.6.14',
    };
    assert.equal(await m.runAction(deps, 'inject.run', {}), null);
    assert.equal(await m.runAction(deps, 'inject.saveScript', { script: { name: 'bad', code: 'alert(1)' } }), null);
    assert.equal(await m.runAction(deps, 'inject.deleteScript', { id: 'inject:1' }), null);
  });

  /* ---------------- P1-4: safeStorage encryption adapter ---------------- */
  function createMockCipher(available = true) {
    let enabled = available;
    return {
      setAvailable(v) { enabled = v; },
      isAvailable: () => enabled,
      // Include a random salt per call to verify CAS/rollback works with randomized safeStorage ciphertexts.
      encrypt: (plain) => Buffer.from(JSON.stringify({ s: randomBytes(8).toString('hex'), v: plain }), 'utf8').toString('base64'),
      decrypt: (encoded) => {
        const parsed = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
        if (typeof parsed?.v !== 'string') throw new Error('corrupt');
        return parsed.v;
      },
    };
  }

  await test('P1-4: safeStorage adapter encrypts apiKeys[].key, gatewayToken and webdavPass with enc:v1: and reads transparently', () => {
    const dir = path.join(scratch, 'encrypted-store');
    const cipher = createMockCipher(true);
    const store = new m.AuroraStore(dir, { cipher });
    const savedSettings = store.saveSettings({ gatewayToken: 'tok-secret-value-123456', webdavPass: 'dav-pass-secret' });
    assert.equal(savedSettings.gatewayToken, 'tok-secret-value-123456');
    assert.equal(savedSettings.webdavPass, 'dav-pass-secret');

    const rawSettings = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.ok(rawSettings.gatewayToken.startsWith(m.SECRET_PREFIX));
    assert.ok(rawSettings.webdavPass.startsWith(m.SECRET_PREFIX));
    assert.ok(!rawSettings.gatewayToken.includes('tok-secret-value-123456'));
    assert.ok(!rawSettings.webdavPass.includes('dav-pass-secret'));

    const prov = store.saveProvider({
      name: 'Encrypted Provider',
      format: 'openai-chat',
      baseUrl: 'https://api.yunhui.me/v1',
      apiKeys: [
        { id: 'k1', label: 'Primary', key: 'sk-test-secret-key-999', enabled: true, weight: 1 },
        { id: 'k2', label: 'Empty', key: '', enabled: true, weight: 1 },
      ],
      models: [{ id: 'gpt-6.3-astra' }],
    });
    assert.equal(prov.apiKeys[0].key, 'sk-test-secret-key-999');

    const rawProviders = JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8'));
    assert.ok(rawProviders[0].apiKeys[0].key.startsWith(m.SECRET_PREFIX));
    assert.ok(!rawProviders[0].apiKeys[0].key.includes('sk-test-secret-key-999'));
    assert.equal(rawProviders[0].apiKeys[1].key, '');

    // Fresh store instance with the same cipher transparently decrypts on read and supports CAS delete.
    const reopened = new m.AuroraStore(dir, { cipher });
    assert.equal(reopened.getSettings().gatewayToken, 'tok-secret-value-123456');
    assert.equal(reopened.getSettings().webdavPass, 'dav-pass-secret');
    assert.equal(reopened.listProviders()[0].apiKeys[0].key, 'sk-test-secret-key-999');

    // exportAll stays plaintext for portable backup, while deleteProvider CAS succeeds with randomized IVs.
    const exported = reopened.exportAll();
    assert.equal(exported.settings.gatewayToken, 'tok-secret-value-123456');
    assert.equal(exported.providers[0].apiKeys[0].key, 'sk-test-secret-key-999');
    reopened.deleteProvider(prov.id);
    assert.equal(reopened.listProviders().length, 0);
  });

  await test('P1-4: legacy plaintext configs read transparently and migrate to enc:v1: on save/migrateSecrets', () => {
    const dir = path.join(scratch, 'legacy-migrate-store');
    const plainStore = new m.AuroraStore(dir, { cipher: null });
    plainStore.saveSettings({ gatewayToken: 'legacy-plain-token-1234', webdavPass: 'legacy-dav-pass' });
    plainStore.saveProvider({
      name: 'Legacy Plain',
      format: 'openai-chat',
      baseUrl: 'https://api.yunhui.me/v1',
      apiKeys: [{ id: 'lk1', label: 'Default', key: 'sk-legacy-plain-001', enabled: true, weight: 1 }],
      models: [{ id: 'gpt-6.3-astra' }],
    });

    const cipher = createMockCipher(true);
    const migrated = new m.AuroraStore(dir, { cipher });
    assert.equal(migrated.getSettings().gatewayToken, 'legacy-plain-token-1234');
    assert.equal(migrated.getSettings().webdavPass, 'legacy-dav-pass');
    assert.equal(migrated.listProviders()[0].apiKeys[0].key, 'sk-legacy-plain-001');

    migrated.migrateSecrets();
    const diskSettings = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    const diskProviders = JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8'));
    assert.ok(diskSettings.gatewayToken.startsWith(m.SECRET_PREFIX));
    assert.ok(diskSettings.webdavPass.startsWith(m.SECRET_PREFIX));
    assert.ok(diskProviders[0].apiKeys[0].key.startsWith(m.SECRET_PREFIX));

    // Reading encrypted files when cipher is unavailable fails closed instead of leaking ciphertext.
    const noCipher = new m.AuroraStore(dir, { cipher: null });
    assert.throws(() => noCipher.listProviders(), /加密/);
    assert.throws(() => noCipher.getSettings(), /加密/);
  });

  await test('P1-4: CLI/non-Electron environment degrades gracefully when cipher is null or unavailable', () => {
    const dir = path.join(scratch, 'cli-store');
    const unavailable = createMockCipher(false);
    const store = new m.AuroraStore(dir, { cipher: unavailable });
    store.saveSettings({ gatewayToken: 'cli-plain-token-123456', webdavPass: 'cli-webdav-pass' });
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.equal(raw.gatewayToken, 'cli-plain-token-123456');
    assert.equal(raw.webdavPass, 'cli-webdav-pass');
  });

  await test('P1-4/CI: secret codec caches unchanged encrypt/decrypt pairs to avoid repeated Keychain IPC on save and revision checks', () => {
    let encryptCalls = 0;
    let decryptCalls = 0;
    const baseCipher = createMockCipher(true);
    const countingCipher = {
      isAvailable: () => baseCipher.isAvailable(),
      encrypt: (plain) => { encryptCalls++; return baseCipher.encrypt(plain); },
      decrypt: (encoded) => { decryptCalls++; return baseCipher.decrypt(encoded); },
    };
    const dir = path.join(scratch, 'cipher-cache-store');
    const store = new m.AuroraStore(dir, { cipher: countingCipher });
    // Constructor already encrypted the generated default gatewayToken once.
    const afterInitEncrypt = encryptCalls;
    store.saveSettings({ gatewayToken: 'cached-gateway-token-1234', webdavPass: 'cached-webdav-pass' });
    assert.equal(encryptCalls, afterInitEncrypt + 2);
    const savedEncryptCount = encryptCalls;
    // Saving unrelated settings must NOT re-encrypt unchanged secrets.
    store.saveSettings({ theme: 'light' });
    store.saveSettings({ closeToTray: false });
    assert.equal(encryptCalls, savedEncryptCount);

    const prov = store.saveProvider({
      name: 'Cache Test Provider',
      format: 'openai-chat',
      baseUrl: 'https://api.yunhui.me/v1',
      apiKeys: [{ id: 'ck1', label: 'Primary', key: 'sk-cached-key-12345', enabled: true, weight: 1 }],
      models: [{ id: 'gpt-6.3-astra' }],
    });
    const afterProviderEncrypt = encryptCalls;
    // Updating non-secret provider fields must NOT re-encrypt unchanged API key.
    store.saveProvider({ id: prov.id, notes: 'updated note' });
    assert.equal(encryptCalls, afterProviderEncrypt);

    // Repeated revision checks (as run during agent.preview/agent.connect) must hit decrypt cache.
    const beforeRevDecrypt = decryptCalls;
    for (let i = 0; i < 6; i++) {
      store.providers.revision(store.providers.read());
      store.settings.revision(store.settings.read());
    }
    assert.equal(decryptCalls, beforeRevDecrypt);

    // Changing a secret encrypts only the new value, and invalidating cache forces real decrypt on next read.
    store.saveSettings({ webdavPass: 'rotated-webdav-pass' });
    assert.equal(encryptCalls, afterProviderEncrypt + 1);
    store.invalidateSecrets();
    assert.equal(store.getSettings().webdavPass, 'rotated-webdav-pass');
    assert.ok(decryptCalls >= beforeRevDecrypt + 2);
  });

  /* ---------------- P1-4: UpdateInfo sha256 passthrough ---------------- */
  await test('P1-4: websiteUpdate extracts valid sha256, ignores malformed values, and omits sha256 when no update', () => {
    const win = { platform: 'win', arch: 'x64' };
    const hash = 'A'.repeat(64);
    const base = {
      version: '0.7.0',
      platform: 'win',
      arch: 'x64',
      url: 'https://yunhui.me/releases/YunHuiAI-0.7.0-win-x64-setup.exe',
      notes: '正式版',
      mandatory: false,
      hasUpdate: true,
    };
    const withHash = m.websiteUpdate({ ...base, sha256: hash }, '0.6.14', win);
    assert.equal(withHash.sha256, hash.toLowerCase());

    const withBadHash = m.websiteUpdate({ ...base, sha256: 'not-a-valid-sha256' }, '0.6.14', win);
    assert.equal(withBadHash.sha256, undefined);

    const noUpdate = m.websiteUpdate({ ...base, sha256: hash }, '0.8.0', win);
    assert.equal(noUpdate.hasUpdate, false);
    assert.equal(noUpdate.sha256, undefined);

    const gh = m.githubUpdate({
      tag_name: 'v0.7.0',
      html_url: 'https://github.com/yunhui201/yunhui.me/releases/tag/v0.7.0',
      draft: false,
      prerelease: false,
      body: 'notes',
      published_at: '2026-12-01T00:00:00Z',
      assets: [{
        name: 'YunHuiAI-0.7.0-win-x64-setup.exe',
        state: 'uploaded',
        size: 50_000_000,
        digest: 'sha256:' + 'b'.repeat(64),
        browser_download_url: 'https://github.com/yunhui201/yunhui.me/releases/download/v0.7.0/YunHuiAI-0.7.0-win-x64-setup.exe',
      }],
    }, '0.6.14', win);
    assert.equal(gh.sha256, 'b'.repeat(64));
  });

  /* ---------------- P2-3: importAll disables external custom JS plugins ---------------- */
  await test('P2-3: importAll forces enabled=false on imported non-builtin custom JS plugins while preserving builtin plugins', () => {
    const dir = path.join(scratch, 'import-plugin-store');
    const cipher = createMockCipher(true);
    const store = new m.AuroraStore(dir, { cipher });
    const backup = store.exportAll();
    backup.plugins = [
      {
        id: 'system-prompt',
        name: '统一系统提示',
        enabled: true,
        builtin: true,
        options: { text: '始终使用简体中文回答。' },
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'plg_external_1',
        name: 'Shared JS Plugin',
        code: 'function onRequest(ir) { return ir; }',
        enabled: true,
        builtin: false,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'plg_external_no_flag',
        name: 'Shared JS Without Builtin Flag',
        code: 'function onRequest(ir) { return ir; }',
        enabled: true,
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    store.importAll(backup);
    const imported = store.listPlugins();
    const builtin = imported.find((p) => p.id === 'system-prompt');
    const ext1 = imported.find((p) => p.id === 'plg_external_1');
    const ext2 = imported.find((p) => p.id === 'plg_external_no_flag');
    assert.equal(builtin.enabled, true);
    assert.equal(builtin.builtin, true);
    assert.equal(ext1.enabled, false);
    assert.equal(ext1.builtin, false);
    assert.equal(ext2.enabled, false);
    assert.equal(ext2.builtin, false);

    // Unknown plugin claiming builtin=true must still be rejected.
    backup.plugins = [{ id: 'plg_fake_builtin', name: 'Fake', enabled: true, builtin: true, updatedAt: '2026-12-01T00:00:00.000Z' }];
    assert.throws(() => store.importAll(backup), /未知的内置插件/);
  });

  /* ---------------- P1-1 + P1-2 + P2-4: server/*.php static & structural checks ---------------- */
  await test('P1-1/P1-2/P2-4: server PHP files enforce XSS escaping, headers, proxy trust, isolated ping stats, login CSRF and session revocation', () => {
    const readServer = (name) => fs.readFileSync(path.join(workspace, 'server', name), 'utf8');
    const libPhp = readServer('lib.php');
    const indexPhp = readServer('index.php');
    const memberAdminPhp = readServer('member_admin.php');
    const syncAdminPhp = readServer('catalog_sync_admin.php');
    const pubPhp = readServer('pub.php');
    const apiPhp = readServer('api.php');

    // No brand pollution in modified PHP files
    for (const [name, content] of Object.entries({ libPhp, indexPhp, memberAdminPhp, syncAdminPhp, pubPhp, apiPhp })) {
      assert.ok(!/yunqiao|云桥/i.test(content), `Unexpected legacy brand in ${name}`);
    }

    // P1-1: normalize_provider key/color/icon validation + index.php escaping + admin security headers
    assert.ok(libPhp.includes('/^[a-zA-Z0-9._-]{1,120}$/D'));
    assert.ok(libPhp.includes('/^#[0-9a-fA-F]{3,8}$/D'));
    assert.ok(libPhp.includes('strip_tags(') && libPhp.includes('mb_substr($rawIcon, 0, 16'));
    assert.ok(libPhp.includes('X-Frame-Options: DENY'));
    assert.ok(libPhp.includes('X-Content-Type-Options: nosniff'));
    assert.ok(libPhp.includes('Referrer-Policy: same-origin'));
    assert.ok(libPhp.includes('Content-Security-Policy:'));
    assert.ok(indexPhp.includes('send_admin_security_headers(true)'));
    assert.ok(memberAdminPhp.includes('send_admin_security_headers(false)'));
    assert.ok(syncAdminPhp.includes('send_admin_security_headers(true)'));
    assert.ok(indexPhp.includes('const key = esc(p.key);'));
    assert.ok(indexPhp.includes('const icon = esc(p.icon||\'◆\');'));
    assert.ok(indexPhp.includes('const proto = esc(fmtProto(p.format));'));
    assert.ok(indexPhp.includes('const regionLabel = esc(regionMap[p.region]||p.region||\'-\');'));
    assert.ok(!indexPhp.includes('data-key="${p.key}"'));
    assert.ok(!indexPhp.includes('data-sel="${p.key}"'));

    // P1-2: trusted proxy HTTPS cookie & client_ip validation
    assert.ok(libPhp.includes('function is_trusted_proxy_ip(string $ip): bool'));
    assert.ok(libPhp.includes('function is_https_request(): bool'));
    assert.ok(libPhp.includes("'secure' => is_https_request()"));
    assert.ok(libPhp.includes('HTTP_X_FORWARDED_PROTO'));
    assert.ok(libPhp.includes('FILTER_VALIDATE_IP') && libPhp.includes('HTTP_X_REAL_IP'));

    // P2-4: pub.php ping isolated to stats.json + stats-write.lock; api.php login CSRF + password session revocation
    assert.ok(libPhp.includes("data_path('stats-write.lock')"));
    assert.ok(libPhp.includes("store_write('stats.json'"));
    assert.ok(pubPhp.includes('stats_record_ping(client_ip())'));
    assert.ok(!pubPhp.includes('config_update('), 'pub.php ping must not acquire config-write.lock via config_update');
    assert.ok(/if \(\$action === 'login'\) \{\s*check_csrf\(\);/.test(apiPhp), 'api.php login must enforce check_csrf()');
    assert.ok(apiPhp.includes('session_regenerate_id(true);') && apiPhp.includes('revoke_other_admin_sessions();'));
    assert.ok(apiPhp.includes("'stats' => stats_read($cfg)"));
  });

  console.log(`\nSecurity hardening: ${passed} checks passed.`);
} finally {
  assert(path.basename(scratch).startsWith('yunhui-sec-hardening-'));
  assert.equal(fs.realpathSync(path.dirname(scratch)), fs.realpathSync(os.tmpdir()));
  fs.rmSync(scratch, { recursive: true, force: true });
}
