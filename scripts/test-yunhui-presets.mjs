import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const workspace = path.resolve(import.meta.dirname, '..');
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'yunhui-presets-test-')));
const bundle = path.join(scratch, 'presets.mjs');
let passed = 0;

await build({
  stdin: {
    contents: `
      export * from './src/core/presets/providers.ts';
      export * from './src/core/releaseSources.ts';
    `,
    resolveDir: workspace,
    loader: 'ts',
  },
  outfile: bundle,
  bundle: true,
  platform: 'node',
  format: 'esm',
  logLevel: 'silent',
});

const mod = await import(pathToFileURL(bundle).href);
const pkg = JSON.parse(fs.readFileSync(path.join(workspace, 'package.json'), 'utf8'));
const seed = JSON.parse(fs.readFileSync(path.join(workspace, 'server/seed-catalog.json'), 'utf8'));

function test(label, fn) {
  fn();
  passed++;
  console.log(`PASS ${label}`);
}

const EXPECTED_MODELS = [
  'gpt-6.3-astra',
  'gpt-6.2-astra',
  'gpt-6-astra',
  'gpt-6.2-sol',
  'codex-auto-review',
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
  'gpt-image-2.5',
  'gpt-image-2',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-5',
  'claude-sonnet-4-6',
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'deepseek-chat',
  'deepseek-reasoner',
  'deepseek-v4.1-flash',
  'kimi-k3',
  'glm-5.3',
  'qwen3.8-max',
];

const IMAGE_MODELS = [
  'gpt-image-2.6-flare',
  'gpt-image-2.6-sunburst',
  'gpt-image-2.5',
  'gpt-image-2',
];

try {
  test('YUNHUI_PUBLIC_GROUPS defines exact 7 active public groups with gpt-6.3-astra default', () => {
    assert.equal(mod.YUNHUI_PUBLIC_GROUPS.length, 7);
    assert.equal(mod.YUNHUI_DEFAULT_MODEL, 'gpt-6.3-astra');
    assert.equal(mod.YUNHUI_PUBLIC_GROUPS[0].defaultModel, 'gpt-6.3-astra');
    assert.equal(mod.YUNHUI_PUBLIC_GROUPS[0].models[0].id, 'gpt-6.3-astra');
    const allIds = mod.YUNHUI_PUBLIC_GROUPS.flatMap((group) => group.models.map((m) => m.id));
    assert.deepEqual(allIds, EXPECTED_MODELS);
    assert.equal(new Set(allIds).size, EXPECTED_MODELS.length);
  });

  test('native image models carry the 1K $0.06 / 2K $0.075 / 4K $0.09 pricing annotation', () => {
    const yunhui = mod.PROVIDER_PRESETS.find((preset) => preset.id === 'yunhui');
    assert(yunhui, 'Missing yunhui preset');
    for (const id of IMAGE_MODELS) {
      const model = yunhui.models.find((item) => item.id === id);
      assert(model, `Missing image model ${id}`);
      assert(model.displayName?.includes('1K $0.06 / 2K $0.075 / 4K $0.09'), `${id} missing image pricing label`);
    }
  });

  test('yunhui preset and server/seed-catalog.json stay aligned and exclude retired Group 8 Kiro/Seedance/Wanxiang/Grok references', () => {
    const preset = mod.PROVIDER_PRESETS.find((item) => item.id === 'yunhui');
    const seedEntry = seed.providers.find((item) => item.key === 'yunhui');
    assert(preset && seedEntry);
    assert.equal(preset.models[0].id, 'gpt-6.3-astra');
    assert.deepEqual(preset.models.map((m) => m.id), EXPECTED_MODELS);
    assert.deepEqual(seedEntry.models.map((m) => m.id), EXPECTED_MODELS);
    const serialized = JSON.stringify({ groups: mod.YUNHUI_PUBLIC_GROUPS, preset, seedEntry }).toLowerCase();
    for (const retired of ['kiro', 'seedance', 'wanxiang', '万相', 'grok', 'group 8', 'yunqiao', '云桥', '$10']) {
      assert(!serialized.includes(retired), `Found retired/forbidden reference: ${retired}`);
    }
  });

  test('package version is 0.6.13 and official yunhui release/update boundaries remain intact', () => {
    assert.equal(pkg.version, '0.6.13');
    assert.equal(mod.RELEASE_REPOSITORY, 'yunhui201/yunhui.me');
    assert.equal(mod.OFFICIAL_SITE_ORIGIN, 'https://yunhui.me');
    assert.equal(mod.OFFICIAL_UPDATE_URL, 'https://yunhui.me/pub.php?action=update');
  });

  console.log(`YunHui active presets & groups: ${passed} tests passed.`);
} finally {
  assert.equal(path.dirname(scratch), fs.realpathSync(os.tmpdir()));
  assert(path.basename(scratch).startsWith('yunhui-presets-test-'));
  fs.rmSync(scratch, { recursive: true, force: true });
}
