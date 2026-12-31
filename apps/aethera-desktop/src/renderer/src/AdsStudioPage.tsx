import { useEffect, useState } from 'react';
import { PageHeader } from '@/app/PageHeader';
import { Button } from '@/components/ui/button';
import { ADS_FORMATS, type AdsBridge, type AdsBrief, type AdsCapability, type AdsProject, type AdsQuality } from './ads-studio-contract';

const empty: AdsBrief = {
  product: '', audience: '', hook: '', feature: '', benefit: '', cta: '',
  format: '9:16', duration: 15, style: 'saas', background: '#17132c', accent: '#a78bfa',
};
const fields = [
  ['product', 'Produto'], ['audience', 'Público-alvo'], ['hook', 'Gancho'],
  ['feature', 'Funcionalidade real'], ['benefit', 'Benefício verificável'], ['cta', 'Chamada para ação'],
] as const;
const styles = { saas: 'SaaS · Dark Tech', feature: 'Feature Spotlight', kinetic: 'Tipografia animada' };
const labels = { draft: 'Rascunho', approved: 'Aprovado', rendering: 'Renderizando', completed: 'Render concluído', failed: 'Falha', cancelled: 'Cancelado' };
const inputClass = 'w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground';
const cardClass = 'min-w-0 space-y-4 rounded-[28px] bg-card p-5 text-card-foreground';
function api(): AdsBridge | undefined {
  return (window as unknown as { aetheraBridge?: { ads?: AdsBridge } }).aetheraBridge?.ads;
}
const fileUrl = (path: string) => `aethera-media://local?path=${encodeURIComponent(path)}`;

export function AdsStudioPage() {
  const [cap, setCap] = useState<AdsCapability | null>(null);
  const [projects, setProjects] = useState<AdsProject[]>([]);
  const [id, setId] = useState<string | null>(null);
  const [brief, setBrief] = useState<AdsBrief>(empty);
  const [rights, setRights] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bridge = api();
  const project = projects.find(p => p.id === id);
  const dirty = !project || JSON.stringify(brief) !== JSON.stringify(project.brief);
  const active = projects.some(p => p.status === 'rendering');
  const blocked = busy || active;
  const preview = project?.artifacts.find(a => a.quality === 'preview');
  const master = project?.artifacts.find(a => a.quality === 'master');

  useEffect(() => {
    if (!bridge) { setError('Abra o aplicativo desktop para acessar o Ads Studio.'); return; }
    let alive = true;
    const refresh = async () => {
      try {
        const status = await bridge.capabilities();
        if (!alive) return;
        setCap(status);
        if (status.enabled) { const list = await bridge.list(); if (alive) setProjects(list); }
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : String(e)); }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1200);
    return () => { alive = false; window.clearInterval(timer); };
  }, [bridge]);

  function select(p?: AdsProject) {
    setId(p?.id ?? null); setBrief(p?.brief ?? { ...empty }); setRights(false); setReviewed(false); setError('');
  }
  async function perform(action: () => Promise<AdsProject | null>) {
    if (!bridge) return;
    setBusy(true); setError('');
    try {
      const p = await action();
      if (p) {
        setProjects(old => [p, ...old.filter(x => x.id !== p.id)]);
        setId(p.id); setBrief(p.brief);
        if (p.error) setError(p.error);
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const change = <K extends keyof AdsBrief>(key: K, value: AdsBrief[K]) => {
    setBrief(old => ({ ...old, [key]: value })); setReviewed(false);
  };
  async function exportVideo(q: AdsQuality) {
    if (!bridge || !project) return;
    setBusy(true); setError('');
    try { await bridge.export(project.id, q); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-[1500px] space-y-5 p-4 lg:p-6">
    <PageHeader title="Kairenzu Ads Studio" description="Crie anúncios com motion design, revise a prévia e exporte o vídeo." />
    <div role="status" className="rounded-2xl border border-border bg-card p-3 text-sm">
      {cap ? cap.message : 'Verificando motor de renderização…'} · Remotion · Vídeo sem trilha nesta versão
      {cap && <p className="mt-2 text-xs text-muted-foreground">{cap.skills.length ? 'Skills detectadas: ' + [...new Set(cap.skills.map(s => s.name))].join(', ') : 'Nenhuma skill Motion encontrada nos diretórios locais consultados.'}</p>}
    </div>
    {error && <div role="alert" className="rounded-xl border border-red-400 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {cap?.enabled && <div className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)_minmax(0,1fr)]">
      <section className={cardClass}>
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Projetos</h2><Button disabled={blocked} size="sm" onClick={() => select()}>Novo</Button></div>
        {!projects.length && <p className="text-sm text-muted-foreground">Nenhum anúncio criado.</p>}
        <div className="space-y-2">{projects.map(p => <button type="button" key={p.id} disabled={blocked} onClick={() => select(p)}
          className={`w-full rounded-xl border p-3 text-left text-sm ${id === p.id ? 'border-primary bg-secondary' : 'border-border'}`}>
          <span className="block font-medium">{p.brief.product}</span><span className="text-xs text-muted-foreground">{labels[p.status]} · {p.brief.format}</span>
        </button>)}</div>
      </section>
      <section className={cardClass}>
        <div><h2 className="font-semibold">Briefing</h2><p className="text-xs text-muted-foreground">Use apenas ofertas e benefícios verificáveis.</p></div>
        <fieldset disabled={blocked} className="space-y-3">
          {fields.map(([key, label]) => <label key={key} className="block space-y-1 text-sm font-medium">{label}
            <input className={inputClass} value={brief[key]} onChange={e => change(key, e.target.value)} maxLength={key === 'product' ? 60 : key === 'audience' ? 100 : 80} />
          </label>)}
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 text-sm">Formato<select className={inputClass} value={brief.format} onChange={e => change('format', e.target.value as AdsBrief['format'])}>
              {Object.keys(ADS_FORMATS).map(f => <option key={f}>{f}</option>)}</select></label>
            <label className="space-y-1 text-sm">Duração<select className={inputClass} value={brief.duration} onChange={e => change('duration', Number(e.target.value) as AdsBrief['duration'])}>
              {[15,30,45,60].map(n => <option key={n} value={n}>{n}s</option>)}</select></label>
          </div>
          <label className="block space-y-1 text-sm">Estilo<select className={inputClass} value={brief.style} onChange={e => change('style', e.target.value as AdsBrief['style'])}>
            {Object.entries(styles).map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <div className="flex gap-5 text-sm"><label>Fundo <input type="color" value={brief.background} onChange={e => change('background', e.target.value)} /></label>
            <label>Destaque <input type="color" value={brief.accent} onChange={e => change('accent', e.target.value)} /></label></div>
          <Button disabled={blocked || !dirty || fields.some(([key]) => !brief[key].trim())} onClick={() => void perform(() => project ? bridge!.update(project.id, brief) : bridge!.create(brief))}>
            {project ? 'Salvar e refazer storyboard' : 'Criar storyboard'}
          </Button>
          {project && <div className="space-y-2 border-t border-border pt-3">
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} /> Tenho autorização para usar esta captura e ela não contém dados privados.</label>
            <Button variant="outline" disabled={!rights || dirty || blocked} onClick={() => void perform(() => bridge!.pickAsset(project.id, rights))}>Importar PNG/JPEG</Button>
            {project.asset && <p className="break-all text-xs text-muted-foreground">{project.asset.filename}</p>}
          </div>}
        </fieldset>
      </section>
      <section className={cardClass}>
        <h2 className="font-semibold">Storyboard e vídeo</h2>
        {!project && <p className="text-sm text-muted-foreground">Preencha o briefing para definir as cinco cenas.</p>}
        {project && <>
          <ol className="space-y-2">{project.scenes.map(s => <li key={s.id} className="rounded-xl bg-secondary p-3 text-sm">
            <div className="text-xs text-muted-foreground">{(s.startFrame / 30).toFixed(1)}–{((s.startFrame + s.durationInFrames) / 30).toFixed(1)}s · {s.kind === 'photo' ? 'Captura' : 'Título'}</div>{s.text}
          </li>)}</ol>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={blocked || dirty || !!project.approvedHash} onClick={() => void perform(() => bridge!.approve(project.id))}>Aprovar storyboard</Button>
            <Button disabled={blocked || dirty || !cap?.available || !project.approvedHash} onClick={() => { setReviewed(false); void perform(() => bridge!.render(project.id, 'preview')); }}>Renderizar prévia</Button>
          </div>
          <p className="text-sm" aria-live="polite">{labels[project.status]}{project.status === 'rendering' ? ` · ${project.progress}%` : ''}</p>
          {(project.status === 'rendering' || busy) && <Button variant="outline" onClick={() => void bridge!.cancel(project.id).catch(e => setError(String(e)))}>Cancelar render</Button>}
          {preview && !dirty && <div className="space-y-2">
            <video key={preview.sha256} controls preload="metadata" className="max-h-[440px] w-full rounded-xl bg-black" src={fileUrl(preview.path)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={blocked} checked={reviewed} onChange={e => setReviewed(e.target.checked)} /> Revisei a prévia, textos, direitos e CTA.</label>
            <Button disabled={blocked || !reviewed || !cap?.available} onClick={() => void perform(() => bridge!.render(project.id, 'master', preview.sha256))}>Renderizar master</Button>
            <Button variant="outline" disabled={blocked} onClick={() => void exportVideo('preview')}>Exportar prévia</Button>
          </div>}
          {master && !dirty && <div className="space-y-2"><video key={master.sha256} controls preload="metadata" className="max-h-[440px] w-full rounded-xl bg-black" src={fileUrl(master.path)} />
            <p className="text-xs text-muted-foreground">{master.width}×{master.height} · {master.fps} fps · {master.duration.toFixed(2)}s · QA técnico aprovado</p>
            <Button disabled={blocked} onClick={() => void exportVideo('master')}>Exportar MP4</Button>
          </div>}
        </>}
      </section>
    </div>}
  </div>;
}
