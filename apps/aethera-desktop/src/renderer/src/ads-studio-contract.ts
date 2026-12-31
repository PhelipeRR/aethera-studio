/** Ads Studio data contract; the renderer cannot provide filesystem paths or executable code. */
export const ADS_FORMATS = {
  '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080], '16:9': [1920, 1080],
} as const;
export type AdsFormat = keyof typeof ADS_FORMATS;
export type AdsStyle = 'saas' | 'feature' | 'kinetic';
export type AdsQuality = 'preview' | 'master';
export type AdsBrief = {
  product: string; audience: string; hook: string; feature: string; benefit: string; cta: string;
  format: AdsFormat; duration: 15 | 30 | 45 | 60; style: AdsStyle; background: string; accent: string;
};
export type AdsScene = { id: string; kind: 'title' | 'photo'; text: string; startFrame: number; durationInFrames: number };
export type AdsAsset = { filename: string; relativePath: string; sha256: string; source: 'user-supplied'; rightsConfirmed: true };
export type AdsArtifact = { quality: AdsQuality; path: string; sha256: string; width: number; height: number; fps: number; duration: number; hasAudio: boolean; approvedHash: string; reviewedPreviewSha?: string };
export type AdsProject = {
  id: string; brief: AdsBrief; scenes: AdsScene[]; asset: AdsAsset | null; approvedHash: string | null;
  status: 'draft' | 'approved' | 'rendering' | 'completed' | 'failed' | 'cancelled';
  progress: number; error: string | null; artifacts: AdsArtifact[]; updatedAt: string;
};
export type AdsCapability = { enabled: boolean; available: boolean; engine: 'remotion'; message: string; skills: Array<{ name: string; source: string }> };
export type AdsBridge = {
  capabilities: () => Promise<AdsCapability>;
  list: () => Promise<AdsProject[]>;
  create: (brief: AdsBrief) => Promise<AdsProject>;
  update: (id: string, brief: AdsBrief) => Promise<AdsProject>;
  pickAsset: (id: string, rightsConfirmed: boolean) => Promise<AdsProject | null>;
  approve: (id: string) => Promise<AdsProject>;
  render: (id: string, quality: AdsQuality, reviewedPreviewSha?: string) => Promise<AdsProject>;
  cancel: (id: string) => Promise<void>;
  export: (id: string, quality: AdsQuality) => Promise<string | null>;
};

function text(value: unknown, name: string, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit || /[\u0000-\u001f<>]/u.test(value))
    throw new Error(`Campo inválido: ${name} (máximo ${limit} caracteres, sem marcação).`);
  return value.trim();
}
export function validateAdsBrief(input: unknown): AdsBrief {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Briefing inválido.');
  const b = input as Record<string, unknown>;
  if (typeof b.format !== 'string' || !Object.hasOwn(ADS_FORMATS, b.format)) throw new Error('Formato inválido.');
  if (b.duration !== 15 && b.duration !== 30 && b.duration !== 45 && b.duration !== 60) throw new Error('Duração inválida.');
  if (b.style !== 'saas' && b.style !== 'feature' && b.style !== 'kinetic') throw new Error('Estilo inválido.');
  const hex = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  if (!hex(b.background) || !hex(b.accent)) throw new Error('Cores inválidas.');
  return {
    product: text(b.product, 'produto', 60), audience: text(b.audience, 'público', 100),
    hook: text(b.hook, 'gancho', 80), feature: text(b.feature, 'funcionalidade', 80),
    benefit: text(b.benefit, 'benefício', 80), cta: text(b.cta, 'CTA', 80),
    format: b.format as AdsFormat, duration: b.duration, style: b.style,
    background: b.background as string, accent: b.accent as string,
  };
}

/** No invented offer, feature, or testimonial: every line is supplied and approved by the user. */
export function planAdsScenes(input: AdsBrief, hasAsset: boolean): AdsScene[] {
  const b = validateAdsBrief(input);
  const total = b.duration * 30;
  const bounds = [0, Math.round(total * .15), Math.round(total * .40), Math.round(total * .65), Math.round(total * .80), total];
  const texts = [b.hook, b.product, b.feature, b.benefit, b.cta];
  return texts.map((value, index) => ({
    id: `scene-${index + 1}`, kind: index === 2 && hasAsset && b.style !== 'kinetic' ? 'photo' : 'title',
    text: value, startFrame: bounds[index]!, durationInFrames: bounds[index + 1]! - bounds[index]!,
  }));
}

/** Builds only the existing renderer's allowlisted Motion V2 data contract. */
export function adsMotionSpec(project: Pick<AdsProject, 'brief' | 'scenes' | 'asset'>, quality: AdsQuality) {
  if (quality !== 'preview' && quality !== 'master') throw new Error('Qualidade inválida.');
  const b = validateAdsBrief(project.brief);
  const [w, h] = ADS_FORMATS[b.format];
  const scale = quality === 'preview' ? (b.format === '4:5' ? 544 / 1080 : .5) : 1;
  const scenes = planAdsScenes(b, Boolean(project.asset));
  return {
    schemaVersion: 2 as const, templateId: 'velix-base' as const, templateVersion: 1 as const,
    width: Math.round(w * scale), height: Math.round(h * scale), fps: 30,
    scenes: scenes.map((s, i) => {
      const timing = { id: s.id, durationInFrames: s.durationInFrames, transition: i === 0 ? 'cut' as const : 'fade' as const };
      if (s.kind === 'photo' && project.asset) return { ...timing, kind: 'photo' as const, assetRef: project.asset.relativePath, caption: s.text, motion: 'zoom-in' as const };
      return { ...timing, kind: 'title' as const, text: s.text };
    }),
    captions: [], narration: null,
    style: { background: { kind: 'solid' as const, color: b.background }, accent: b.accent, font: 'inter' as const,
      preset: b.style === 'feature' ? 'editorial' as const : b.style === 'kinetic' ? 'swiss-motion-graphics' as const : 'dark-tech-keynote' as const },
    licenses: project.asset ? [{ assetRef: project.asset.relativePath, source: project.asset.filename, license: 'User confirmed authorized use', credit: null }] : [],
  };
}
