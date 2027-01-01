# Kairenzu Recap — implantação web privada (lote 1)

## Escopo e arquitetura

O modo é opt-in, não SaaS: um usuário administrador, sem novos membros, dois processos no PC e Cloudflare Access à frente de toda a aplicação (inclusive HTML, API e mídia). O BFF valida um JWT RS256 assinado com JWKS do tenant, issuer, AUD, identidade, validade e origem; continua exigindo sessão interna e CSRF para APIs. Os cookies internos são Secure/HttpOnly/SameSite=Strict no modo privado. O Remote Host fica em 127.0.0.1; o BFF usa exclusivamente URL e segredo configurados no servidor, sem cadastrar, trocar ou revogar computadores pelo navegador. Nenhuma porta deve ser aberta no roteador.

```text
Navegador -> Cloudflare Access (somente proprietário) -> Tunnel
          -> 127.0.0.1:3000 (Web/BFF) -> 127.0.0.1:4848 (Remote Host)
          -> runtime/agents/arquivos/FFmpeg no computador
```

É necessário manter o computador ligado. O acesso privado não depende de Vercel/Fly nem de um banco na nuvem. Se o modo estiver desabilitado, a configuração existente permanece. Não misture o banco privado com uma instância pública/concomitante.

## Preparação Windows (somente depois de homologar a branch)

1. Use Node 22+ e FFmpeg e o checkout local autorizado. Preserve um backup consistente do SQLite e dos projetos; não execute reset nem migração destrutiva. Rode `npm ci`, `npm run typecheck:web`, `npm run test:web`, `npm run test:remote-host`, `npm run build:web`. Corrija qualquer falha antes de avançar.
2. Copie `deploy/private-web.env.example` para um arquivo **fora do Git**, por exemplo `C:\KairenzuRecap\secrets\private-web.env`. Restrinja ACL à sua conta de serviço. Use a conta de proprietário real, caminhos reais e três segredos independentes (cada um pode ser gerado localmente por `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`). Não envie os valores em chat, PR, logs ou capturas. Não troque a chave de um banco existente.
3. O banco web privado deve ser novo ou conter exclusivamente o administrador configurado; outras contas fazem a aplicação falhar ao iniciar sem removê-las. O Remote Host pode apontar para dados existentes somente após backup e validação dos caminhos. A sessão inicial exige o token de bootstrap e o e-mail exato.
4. Valide o arquivo sem iniciar nada: `powershell -File scripts/start-private-web.ps1 -EnvFile C:\KairenzuRecap\secrets\private-web.env -CheckOnly`. Inicie removendo `-CheckOnly`. O supervisor para apenas os processos que iniciou quando um deles falha; não registra serviços permanentes nem altera configurações do Windows. Configure a execução supervisionada ao fazer logon (ou serviço com conta dedicada) somente depois dos testes. Não use `npm start` de sintaxe POSIX diretamente no PowerShell.
5. Antes de publicar, escolha o hostname definitivo (proposta: recap.kairenzu.com.br); configure Cloudflare Access self-hosted, domínio exato, política Allow somente para o e-mail do proprietário, autenticação forte/MFA no IdP, sem Bypass ou políticas Everyone. Copie do painel o AUD do aplicativo e o issuer do tenant para o arquivo privado. A criação/alteração real do domínio, túnel e Access exige aprovação separada. Não exponha 4848. Configure apenas o novo hostname para serviço HTTP `127.0.0.1:3000`, preservando Host original e X-Forwarded-Proto HTTPS; habilite validação Access no cloudflared (tenant e AUD) quando suportado pela configuração. Não altere os outros túneis. Desabilite cache Cloudflare para esse hostname.
6. Vá ao hostname (não ao IP local), autentique-se no Access e depois no Studio. A seção de computadores exibe a máquina local provisionada pelo servidor; ações de escrita de configuração são negadas. Teste status e reconexão. Use uma conta de teste não autorizada para confirmar a negação.

Referência oficial: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/

## Homologação obrigatória

- Sem JWT, JWT adulterado, expirado, de outro aplicativo ou usuário, Host/Origin incorretos: 403; sem sessão interna: 401; sem CSRF: negar mutações. Confirmar cookies Secure e respostas privadas/no-store, inclusive mídia.
- Confirmar listeners somente em 127.0.0.1, acesso por celular fora da rede, bloqueio de outros e-mails e recuperação de sessão.
- PC offline: não fingir disponibilidade; retomar acesso quando ligar. Verificar jobs/sincronização, cancelamento, aprovação, SSE e Range com artefato real.
- Validar agente local existente (Kairenzu AI/Ollama/Antigravity conforme configuração real do PC) sem fallback pago, processamento e render Recap. O modo privado não altera o catálogo de providers nem garante execução offline: revisar suas configurações.
- Validar web Ads Studio com criação, preview, render 9:16 e exportação; **o adapter desktop IPC/headless de Ads ainda não faz parte deste lote**.
- Testar backup/restauração, quota, uploads seguros e execução supervisionada após reinício. Não publicar sem cumprir os gates.

## Estado e limitações

Este lote entrega isolamento, autenticação e conexão fixa sobre os endpoints REST/SSE/mídia preexistentes. Não altera DNS, credenciais, contas Access, serviços, modelos, projetos, deploy, nem arquivos reais do PC. Não conclui a implementação headless de Ads, o roteamento exclusivo local da IA, uploads retomáveis, políticas de armazenamento ou homologação completa. O teste unitário do perfil usa chaves RSA descartáveis e não solicita JWKS real. A suíte integrada depende das dependências instaladas no checkout do projeto.
