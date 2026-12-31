import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { renderMotionProject, scanSkills } from '@neuralbridge/workspace';
import { motionProjectSchema } from '@neuralbridge/shared/motion';
import { createAdsStudioService } from './ads-studio-service.js';
import type { AdsCapability, AdsQuality } from '../renderer/src/ads-studio-contract.js';

type Runtime = { bundlePath: string; workerPath: string; browserExecutable: string; ffmpeg: string; ffprobe: string };
const exec = promisify(execFile);

/** Scoped IPC and native dialogs; reuse the existing Remotion worker and its exclusive scheduler. */
export function registerAdsStudioIpc(options: {
  userDataDir: string;
  ensureTrusted: (senderFrame: Electron.WebFrameMain | null) => void;
  runtime: () => Runtime | null;
}) {
  // Read-only discovery through the existing registry. Never execute setup/scripts or download skills.
  const skills = scanSkills([app.getAppPath(), process.cwd(), homedir()].flatMap(base =>
    ['.agents', '.claude', '.codex'].map(folder => join(base, folder, 'skills'))
  )).then(items => items.filter(s => s.valid && /^(motionvelix|remotion-|hyperframes)/i.test(s.name))
    .map(s => ({ name: s.name, source: s.source }))).catch(() => []);
  const enabled = () => process.env['NB_ADS_DISABLED'] !== '1';
  function runtime() {
    if (!enabled()) throw new Error('Ads Studio desativado.');
    const r = options.runtime();
    if (!r || ![r.bundlePath, r.workerPath, r.browserExecutable, r.ffmpeg, r.ffprobe].every(existsSync))
      throw new Error('Motor Remotion indisponível. Instale o runtime Motion existente nas configurações do estúdio.');
    return r;
  }
  const service = createAdsStudioService({
    root: join(options.userDataDir, 'ads-studio', 'projects'),
    render: async request => {
      const r = runtime();
      const result = await renderMotionProject({ ...request, project: motionProjectSchema.parse(request.project), ...r, runtime: process.execPath });
      const { stdout } = await exec(r.ffprobe, ['-v', 'error', '-of', 'json', '-show_streams', '-show_format', join(request.root, request.outputRelativePath)], {
        timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true,
      });
      const raw = JSON.parse(stdout) as { streams?: Array<{ codec_type: string; width?: number; height?: number; avg_frame_rate?: string }> };
      const video = raw.streams?.find(s => s.codec_type === 'video');
      if (!video || !result.hasVideo) throw new Error('QA técnico: stream de vídeo ausente.');
      const [a, b] = (video.avg_frame_rate ?? '0/1').split('/').map(Number);
      const fps = Number(a) / Number(b);
      if (!Number.isFinite(fps)) throw new Error('QA técnico: FPS inválido.');
      return { width: Number(video.width), height: Number(video.height), fps, duration: result.duration, hasAudio: result.hasAudio };
    },
  });
  function handle(channel: string, run: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown, allowDisabled = false) {
    ipcMain.handle(`ads:${channel}`, (event, ...args: unknown[]) => {
      options.ensureTrusted(event.senderFrame);
      if (!allowDisabled && !enabled()) throw new Error('Ads Studio desativado.');
      return run(event, ...args);
    });
  }
  function projectId(value: unknown): string {
    if (typeof value !== 'string') throw new Error('Projeto inválido.');
    return value;
  }
  function quality(value: unknown): AdsQuality {
    if (value !== 'preview' && value !== 'master') throw new Error('Qualidade inválida.');
    return value;
  }
  handle('capabilities', async (): Promise<AdsCapability> => {
    const discovered = await skills;
    try { runtime(); return { enabled: true, available: true, engine: 'remotion', skills: discovered, message: 'Runtime Remotion detectado.' }; }
    catch (error) { return { enabled: enabled(), available: false, engine: 'remotion', skills: discovered, message: error instanceof Error ? error.message : 'Runtime indisponível.' }; }
  }, true);
  handle('list', () => service.list());
  handle('create', (_event, brief) => service.create(brief));
  handle('update', (_event, id, brief) => service.update(projectId(id), brief));
  handle('approve', (_event, id) => service.approve(projectId(id)));
  handle('render', (_event, id, q, reviewed) => { runtime(); return service.render(projectId(id), quality(q), reviewed); });
  handle('cancel', (_event, id) => service.cancel(projectId(id)));
  handle('pick-asset', async (event, id, rights) => {
    if (rights !== true) throw new Error('Confirme os direitos de uso.');
    const owner = BrowserWindow.fromWebContents(event.sender);
    const opts: Electron.OpenDialogOptions = { title: 'Selecionar captura autorizada do produto', properties: ['openFile'], filters: [{ name: 'Imagem', extensions: ['png', 'jpg', 'jpeg'] }] };
    const picked = owner ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts);
    if (picked.canceled || !picked.filePaths[0]) return null;
    return service.importAsset(projectId(id), picked.filePaths[0], true);
  });
  handle('export', async (event, id, q) => {
    const kind = quality(q);
    const owner = BrowserWindow.fromWebContents(event.sender);
    const opts: Electron.SaveDialogOptions = { title: 'Exportar anúncio', defaultPath: join(app.getPath('videos'), `anuncio-${kind}.mp4`), filters: [{ name: 'MP4', extensions: ['mp4'] }] };
    const picked = owner ? await dialog.showSaveDialog(owner, opts) : await dialog.showSaveDialog(opts);
    if (picked.canceled || !picked.filePath) return null;
    return service.export(projectId(id), kind, picked.filePath);
  });
}
