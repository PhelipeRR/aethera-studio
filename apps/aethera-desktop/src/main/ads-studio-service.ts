import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { adsMotionSpec, planAdsScenes, validateAdsBrief, type AdsArtifact, type AdsProject, type AdsQuality } from '../renderer/src/ads-studio-contract.js';

type RenderRequest = {
  root: string; project: ReturnType<typeof adsMotionSpec>; outputRelativePath: string;
  signal: AbortSignal; onProgress: (progress: number) => void;
};
type RenderResult = { width: number; height: number; fps: number; duration: number; hasAudio: boolean };
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const hash = (p: AdsProject) => digest(JSON.stringify({ brief: p.brief, scenes: p.scenes, asset: p.asset }));
const now = () => new Date().toISOString();

/** Separate on-disk project records; no migration or changes to Recap's jobs. */
export function createAdsStudioService(options: { root: string; render: (request: RenderRequest) => Promise<RenderResult> }) {
  const { root, render } = options;
  let active: { id: string; controller: AbortController; progress: number } | null = null;
  let busy = false;
  function directory(id: string) {
    if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('Projeto inválido.');
    return join(root, id);
  }
  async function save(p: AdsProject) {
    const dir = directory(p.id);
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `project-${randomUUID()}.tmp`);
    p.updatedAt = now();
    await writeFile(tmp, JSON.stringify(p, null, 2), { flag: 'wx' });
    await rename(tmp, join(dir, 'project.json'));
    return p;
  }
  async function load(id: string): Promise<AdsProject> {
    const p = JSON.parse(await readFile(join(directory(id), 'project.json'), 'utf8')) as AdsProject;
    if (p.id !== id) throw new Error('Identidade do projeto inválida.');
    if (p.status === 'rendering') {
      if (active?.id === id) return { ...p, progress: active.progress };
      return { ...p, status: 'failed', error: 'Render interrompido. Revise e tente novamente.' };
    }
    return p;
  }
  async function locked<T>(fn: () => Promise<T>): Promise<T> {
    if (busy || active) throw new Error('Outra operação Ads está em andamento.');
    busy = true;
    try { return await fn(); } finally { busy = false; }
  }
  function invalidate(p: AdsProject) {
    return { ...p, scenes: planAdsScenes(p.brief, Boolean(p.asset)), approvedHash: null, status: 'draft' as const, progress: 0, error: null, artifacts: [] };
  }
  async function checkedAsset(p: AdsProject) {
    if (!p.asset) return;
    if (!/^assets\/[0-9a-f-]+\.(png|jpg|jpeg)$/.test(p.asset.relativePath)) throw new Error('Asset inválido.');
    if (digest(await readFile(join(directory(p.id), p.asset.relativePath))) !== p.asset.sha256)
      throw new Error('O asset foi alterado. Importe e aprove novamente.');
  }
  return {
    async list() {
      await mkdir(root, { recursive: true });
      const entries = await readdir(root, { withFileTypes: true });
      const result: AdsProject[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !idPattern.test(entry.name)) continue;
        try { result.push(await load(entry.name)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }
      return result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    create(input: unknown) {
      return locked(async () => {
        const brief = validateAdsBrief(input);
        return save({ id: randomUUID(), brief, scenes: planAdsScenes(brief, false), asset: null, approvedHash: null,
          status: 'draft', error: null, progress: 0, artifacts: [], updatedAt: now() });
      });
    },
    update(id: string, input: unknown) {
      return locked(async () => save(invalidate({ ...await load(id), brief: validateAdsBrief(input) })));
    },
    /** Absolute source is solely from a native main-process dialog, never renderer input. */
    importAsset(id: string, source: string, rightsConfirmed: boolean) {
      return locked(async () => {
        if (rightsConfirmed !== true) throw new Error('Confirme os direitos de uso antes de importar.');
        const p = await load(id);
        const ext = extname(source).toLowerCase();
        if (!['.png', '.jpg', '.jpeg'].includes(ext)) throw new Error('Escolha PNG ou JPEG.');
        const s = await stat(source);
        if (!s.isFile() || s.size < 8 || s.size > 20 * 1024 * 1024) throw new Error('Imagem inválida ou acima de 20 MB.');
        const bytes = await readFile(source);
        const png = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
        const jpg = bytes.subarray(0, 3).equals(Buffer.from([255,216,255]));
        if (ext === '.png' ? !png : !jpg) throw new Error('A imagem não corresponde ao formato.');
        const relativePath = `assets/${randomUUID()}${ext}`;
        await mkdir(join(directory(id), 'assets'), { recursive: true });
        await writeFile(join(directory(id), relativePath), bytes, { flag: 'wx' });
        return save(invalidate({ ...p, asset: { filename: basename(source).slice(0, 120), relativePath, sha256: digest(bytes), source: 'user-supplied', rightsConfirmed: true } }));
      });
    },
    approve(id: string) {
      return locked(async () => {
        const p = await load(id);
        if (p.brief.style !== 'kinetic' && !p.asset) throw new Error('Importe uma captura real do produto ou escolha o estilo tipográfico.');
        await checkedAsset(p);
        return save({ ...p, approvedHash: hash(p), status: 'approved', error: null });
      });
    },
    async render(id: string, quality: AdsQuality, reviewedPreviewSha?: unknown) {
      if (quality !== 'preview' && quality !== 'master') throw new Error('Qualidade inválida.');
      if (active || busy) throw new Error('Outra operação Ads está em andamento.');
      busy = true;
      let p: AdsProject;
      try {
        p = await load(id);
        if (!p.approvedHash || p.approvedHash !== hash(p)) throw new Error('Aprove o storyboard atual antes do render.');
        await checkedAsset(p);
        if (quality === 'master') {
          const preview = p.artifacts.find(a => a.quality === 'preview' && a.approvedHash === p.approvedHash);
          if (!preview || reviewedPreviewSha !== preview.sha256 || digest(await readFile(preview.path)) !== preview.sha256)
            throw new Error('Gere e revise a prévia atual primeiro.');
        }
        active = { id, controller: new AbortController(), progress: 0 };
      } finally { busy = false; }
      const run = active!;
      const approvedHash = p.approvedHash!;
      const outputRelativePath = `output/${quality}-${randomUUID()}.mp4`;
      const project = adsMotionSpec(p, quality);
      try {
        await save({ ...p, status: 'rendering', progress: 0, error: null });
        const result = await render({ root: directory(id), project, outputRelativePath, signal: run.controller.signal,
          onProgress: progress => { if (Number.isFinite(progress)) run.progress = Math.min(99, Math.max(0, Math.round(progress * 100))); } });
        if (run.controller.signal.aborted) throw new Error('Render cancelado.');
        if (result.width !== project.width || result.height !== project.height || result.fps !== 30 ||
            !Number.isFinite(result.duration) || Math.abs(result.duration - p.brief.duration) > 1 / 30 + .001) throw new Error('QA técnico: dimensões, FPS ou duração divergentes.');
        const path = join(directory(id), outputRelativePath);
        const contents = await readFile(path);
        if (!contents.length) throw new Error('Render vazio.');
        const artifact: AdsArtifact = { ...result, quality, path, sha256: digest(contents), approvedHash, ...(quality === 'master' && typeof reviewedPreviewSha === 'string' ? { reviewedPreviewSha } : {}) };
        const artifacts = [...p.artifacts.filter(a => quality === 'master' && a.quality !== quality), artifact];
        return await save({ ...p, status: 'completed', progress: 100, artifacts, error: null });
      } catch (error) {
        return await save({ ...p, status: run.controller.signal.aborted ? 'cancelled' : 'failed', progress: 0,
          error: error instanceof Error ? error.message.slice(0, 600) : 'Falha de render.' });
      } finally { active = null; }
    },
    cancel(id: string) { if (active?.id === id) active.controller.abort(); },
    async export(id: string, quality: AdsQuality, destination: string) {
      const p = await load(id);
      const artifact = p.artifacts.find(a => a.quality === quality && a.approvedHash === p.approvedHash);
      if (!artifact) throw new Error('Render válido não encontrado.');
      if (!artifact.path.startsWith(join(directory(id), 'output') + (process.platform === 'win32' ? '\\' : '/'))) throw new Error('Caminho de render inválido.');
      if (digest(await readFile(artifact.path)) !== artifact.sha256) throw new Error('Render alterado.');
      await copyFile(artifact.path, destination);
      return destination;
    },
  };
}
