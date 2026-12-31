# Kairenzu Ads Studio — implementação inicial / ADR-ADS-001

Data: 2026-12-31. Base auditada: main `cf9331166723c7344f663880e8aabfe73bf5a073`.
Status: primeiro lote funcional de código, **não homologado no Electron**. Não fazer merge ou deploy antes dos gates abaixo.

## Auditoria (F00, parcial)

- O projeto real é `PhelipeRR/aethera-studio`, com Electron em `apps/aethera-desktop`. A entrada ativa é `src/renderer/src/main.tsx` (HashRouter + AetheraShell), não o App.tsx legado.
- Existem MotionVelix v2.7.3 e Remotion Skills 4.0.545 nos diretórios `.agents/skills` e `.claude/skills`. A raiz já declara Remotion/bundler/renderer/player.
- `packages/workspace/src/velix-motion.ts` fornece renderer com contrato validado, worker, scheduler compartilhado, cancelamento e FFprobe; `packages/shared/src/motion.ts` define cenas permitidas, inclusive foto.
- `packages/workspace/src/skills.ts` já contém scanner de skills sem execução. Reaproveitado por Ads. O kit standalone MotionVelix precisa de auditoria antes de execução (scripts de setup, HTML, browser com flags de segurança reduzidas); não é executado por este lote.
- `aethera-ipc.ts` já resolve o runtime Motion, ferramentas e browser do Electron; `mogrt-studio-ipc.ts` é referência para IPC com diálogo nativo.
- O workspace ativo da raiz isolou desktop e pacotes internos; o ambiente de implementação atual dispõe de Node 24.24.0 e FFmpeg/FFprobe 7.1.6, mas não possui checkout completo ou dependências Remotion/Electron. `git ls-remote https://github.com/PhelipeRR/aethera-studio.git HEAD` falhou por cadeia TLS autoassinada. Não desativamos TLS; leitura/escrita via conector GitHub.
- O único workflow existente é Fly Deploy, disparado em main/master. Nenhuma alteração de workflow; PR draft, sem merge/deploy.
- Licença comercial do runtime/ativos e disponibilidade do browser Windows precisam de confirmação antes da homologação. HyperFrames não foi localizado como dependência validada.

## Decisão de arquitetura

Usar o contrato Motion V2 existente e `renderMotionProject` (Remotion) em vez de adicionar engine ou instalar pacotes. O Ads Studio possui domínio, IPC e UI próprios, armazenamento por projeto no userData e IDs gerados internamente. Não modifica o banco, os jobs, os roteiros ou o Autopilot editorial do Recap. O render usa o scheduler exclusivo compartilhado do workspace. Não executar código gerado ou templates fornecidos pelo usuário.

Rollback: variável `NB_ADS_DISABLED=1` bloqueia o domínio; Recap continua disponível. O menu mostra a rota Ads e a página exibe estado desativado quando aplicável. Se o runtime não estiver instalado, briefing e storyboard continuam disponíveis; render apresenta erro explícito. Não baixar/instalar skills automaticamente.

## Implementado neste lote

- Rota `/aethera/ads`: lista de projetos, briefing, cinco cenas determinísticas, formato, duração, estilo, cores, upload de uma captura PNG/JPEG por diálogo nativo e revisão.
- Estilos iniciais SaaS, Feature Spotlight, Kinetic Typography. Não implementar Sketch to Product por aproximação enganosa: template dedicado segue pendente.
- 9:16, 4:5, 1:1, 16:9, 15/30/45/60 s, 30 fps, preview de dimensão reduzida (paridade de pixels e proporção exata), master 1080p.
- Persistência de projetos e artefatos, aprovação vinculada a hash do briefing/cenas/asset, aprovação invalidada por edição. Master exige hash da prévia revisada; registra hash no artefato. O usuário é responsável pela veracidade do briefing e direitos das capturas.
- Importação só via diálogo, assinatura de imagem, limite 20 MB, cópia e SHA-256, autorização explícita. Sem URL arbitrária, sem acesso a navegador pessoal. Scanner read-only de MotionVelix, Remotion e HyperFrames nas raízes disponíveis.
- Render efetivo mediante runtime existente; inspeção FFprobe de dimensões, FPS e duração, hash do arquivo, cancelamento, diagnóstico de interrupção, exportação via diálogo, nenhuma publicação. Áudio original/autorizado permanece pendente; este lote é silencioso.

## Evidências locais

- `node --import /tmp/ads-node-test-hook.mjs --test apps/aethera-desktop/test/ads-studio.test.ts`: **5/5 aprovados** em 184 ms. O hook local redirecionou imports Vitest para node:test e resolveu extensão .js → .ts, por ausência das dependências; os testes do repositório são escritos no padrão Vitest existente.
- Casos: validação de input, dimensões e timing para as 16 combinações formato/duração, aprovação/preview/master/revisão/export/confinamento, direitos e integridade de asset, cancelamento e recuperação.
- Renderizador substituído por test double no teste unitário de serviço. **Não comprova MP4 real nem qualidade visual.** Build/typecheck Electron, regressão completa e PoC Remotion/HyperFrames não foram executados por indisponibilidade de checkout/dependências/runtime Windows.

## Gates e backlog do plano mestre

| Fase | Status | Próxima evidência obrigatória |
|---|---|---|
| 00 | Parcial | Checkout completo, confirmar licença e baseline de build/testes Desktop/Recap, revisão de segurança MotionVelix. |
| 01 | Bloqueada no ambiente atual | PoC Remotion real (5s), FFprobe, frames e benchmark; avaliar HyperFrames separadamente. |
| 02 | Código inicial | Testes de IPC/feature flag, recuperação após restart real e integração com gestão de jobs e storage existente. |
| 03 | Código inicial | Exercitar UI em Electron, evoluir Brand Kits reutilizáveis e editor por cenas. |
| 04 | Parcial | Registry read-only e storyboard determinístico prontos; seleção de skills verificadas e análise de referência/IA pendentes. |
| 05 | Parcial | Capturas manuais autorizadas; Playwright autenticado com demo e controles SSRF ainda pendentes. |
| 06 | Código inicial | Rodar templates com o runtime real, conferir legibilidade/safe area; SketchReveal dedicado pendente. |
| 07 | Pendente | Sound design autorizado, TTS/legendas e editor avançado. |
| 08 | Parcial | QA técnico integrado; revisão visual, manifesto completo e piloto Kairenzu Soluções real pendentes. |
| 09 | Pendente | Campanhas, variantes A/B, idiomas e packaging. |
| 10 | Pendente | Segundo adapter, 3D, híbrido e publicação com aprovação. |

## Validação na máquina do projeto

1. Obter branch do PR e preparar dependências existentes seguindo runbook. Confirmar autorização/licenciamento de Remotion e ativos.
2. Executar `npm run typecheck:desktop`, build Electron isolado e `npx vitest run apps/aethera-desktop/test/ads-studio.test.ts` mais suíte Recap/Motion já existente; comparar baseline.
3. Abrir Ads Studio; usar produto próprio e captura fictícia autorizada, criar storyboard e aprovar. Renderizar prévia real e revisar. Renderizar master e inspecionar todas as cenas e FFprobe.
4. Validar erro de runtime, cancelamento, recarga, reabertura, revisão invalidada e exportação de vídeo.
5. Produzir piloto oficial 15s da Kairenzu Soluções com telas reais, CTA verificável, qualidade visual e assets autorizados; completar F05–F08. Não copiar referência externa nem sua trilha.
