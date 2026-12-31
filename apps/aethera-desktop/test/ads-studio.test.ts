import { test } from 'vitest';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ADS_FORMATS, adsMotionSpec, planAdsScenes, validateAdsBrief, type AdsBrief } from '../src/renderer/src/ads-studio-contract.js';
import { createAdsStudioService } from '../src/main/ads-studio-service.js';

const brief: AdsBrief = { product: 'Kairenzu', audience: 'Empresas', hook: 'Simplifique sua rotina', feature: 'Organize tarefas',
  benefit: 'Acesse o que importa', cta: 'Conheça o sistema', format: '9:16', duration: 15, style: 'kinetic', background: '#17132c', accent: '#a78bfa' };

test('brief validation rejects invalid shapes, markup, formats and inherited keys', () => {
  assert.deepEqual(validateAdsBrief(brief), brief);
  for (const invalid of [null, {}, { ...brief, hook: '<script>' }, { ...brief, format: '__proto__' }, { ...brief, duration: 300 }, { ...brief, background: 'red' }]) {
    assert.throws(() => validateAdsBrief(invalid));
  }
});
test('all format and duration timings are exact and preview dimensions encoder-safe', () => {
  for (const format of Object.keys(ADS_FORMATS) as AdsBrief['format'][]) for (const duration of [15,30,45,60] as const) {
    const b = { ...brief, format, duration };
    const scenes = planAdsScenes(b, false);
    assert.equal(scenes.reduce((sum, scene) => sum + scene.durationInFrames, 0), duration * 30);
    assert.equal(scenes[0]?.startFrame, 0);
    for (let i = 1; i < scenes.length; i++) assert.equal(scenes[i]?.startFrame, scenes[i-1]!.startFrame + scenes[i-1]!.durationInFrames);
    for (const quality of ['preview','master'] as const) {
      const motion = adsMotionSpec({ brief: b, scenes, asset: null }, quality);
      assert.equal(motion.height % 2, 0);
      assert.equal(motion.width % 2, 0);
      assert.equal(motion.width / motion.height, ADS_FORMATS[format][0] / ADS_FORMATS[format][1]);
    }
  }
});
test('service enforces approval, preview review, persistence, QA, revision and confinement', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ads-test-'));
  try {
    // Test double at the existing renderer seam; not evidence of a real video render.
    const render: Parameters<typeof createAdsStudioService>[0]['render'] = async r => {
      const path = join(r.root, r.outputRelativePath);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, 'unit-test artifact');
      r.onProgress(.7);
      return { width: r.project.width, height: r.project.height, fps: 30, duration: 15, hasAudio: false };
    };
    const service = createAdsStudioService({ root, render });
    const p = await service.create(brief);
    await assert.rejects(service.render(p.id, 'preview'), /Aprove/);
    await assert.rejects(service.update('../etc', brief), /inválido/);
    await service.approve(p.id);
    await assert.rejects(service.render(p.id, 'master'), /prévia/);
    const preview = await service.render(p.id, 'preview');
    assert.equal(preview.status, 'completed');
    const sha = preview.artifacts[0]!.sha256;
    await assert.rejects(service.render(p.id, 'master', 'wrong'), /prévia/);
    const master = await service.render(p.id, 'master', sha);
    assert.equal(master.artifacts.length, 2);
    const restarted = createAdsStudioService({ root, render });
    assert.equal((await restarted.list())[0]?.artifacts.length, 2);
    const destination = join(root, 'export.mp4');
    await restarted.export(p.id, 'master', destination);
    assert.equal(await readFile(destination, 'utf8'), 'unit-test artifact');
    const revised = await service.update(p.id, { ...brief, cta: 'Veja os recursos' });
    assert.equal(revised.approvedHash, null);
    assert.equal(revised.artifacts.length, 0);
    await assert.rejects(service.render(p.id, 'preview'), /Aprove/);
    await service.approve(p.id);
    const bad = createAdsStudioService({ root, render: async r => ({ ...await render(r), duration: 100 }) });
    assert.equal((await bad.render(p.id, 'preview')).status, 'failed');
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('product styles require an authorized capture and reject invalid files or modified assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ads-assets-'));
  try {
    const service = createAdsStudioService({ root, render: async () => { throw new Error('not used'); } });
    const p = await service.create({ ...brief, style: 'saas' });
    await assert.rejects(service.approve(p.id), /captura/);
    const img = join(root, 'capture.png');
    await writeFile(img, 'fakepng');
    await assert.rejects(service.importAsset(p.id, img, true), /Imagem/);
    await assert.rejects(service.importAsset(p.id, img, false), /direitos/);
    await writeFile(img, Buffer.from([137,80,78,71,13,10,26,10,1]));
    const withImage = await service.importAsset(p.id, img, true);
    assert.equal(withImage.scenes[2]?.kind, 'photo');
    await writeFile(join(root, p.id, withImage.asset!.relativePath), 'tampered');
    await assert.rejects(service.approve(p.id), /alterado/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('cancelled and interrupted operations never claim completion', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ads-cancel-'));
  try {
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const service = createAdsStudioService({ root, render: async r => {
      entered();
      await new Promise<void>(resolve => r.signal.addEventListener('abort', () => resolve(), { once: true }));
      throw new Error('cancelled');
    } });
    const p = await service.create(brief);
    await service.approve(p.id);
    const rendering = service.render(p.id, 'preview');
    await started;
    assert.equal((await service.list())[0]?.status, 'rendering');
    await assert.rejects(service.update(p.id, brief), /andamento/);
    service.cancel(p.id);
    assert.equal((await rendering).status, 'cancelled');
    const path = join(root, p.id, 'project.json');
    const saved = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...saved, status: 'rendering' }));
    const restarted = createAdsStudioService({ root, render: async () => { throw new Error('not used'); } });
    assert.equal((await restarted.list())[0]?.status, 'failed');
    assert.equal((await restarted.list())[0]?.artifacts.length, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});
