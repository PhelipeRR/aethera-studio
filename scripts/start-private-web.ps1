# Starts only the two processes owned by this invocation. No install, DNS or tunnel changes.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$EnvFile,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$config = (Resolve-Path -LiteralPath $EnvFile).Path
$prefix = $repo.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
if ($config.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Guarde o arquivo de segredos fora do repositório.'
}
$node = (Get-Command node -CommandType Application).Source
$version = & $node -p "Number(process.versions.node.split('.')[0])"
if ($LASTEXITCODE -ne 0 -or [int]$version -lt 22) { throw 'Node.js 22+ obrigatório.' }
if (-not (Test-Path (Join-Path $repo 'node_modules/tsx'))) { throw 'Dependências ausentes. Execute npm ci no checkout autorizado.' }
if (-not (Test-Path (Join-Path $repo 'apps/aethera-web/dist/index.html'))) { throw 'Build ausente. Execute npm run build:web.' }
# Node validates the actual env file, without printing secrets.
Push-Location $repo
try {
    & $node "--env-file=$config" --import tsx --input-type=module -e "import { readPrivateMode } from './apps/aethera-web/server/private-mode.ts'; if (!readPrivateMode()) throw new Error('Modo privado obrigatório'); if (process.env.AETHERA_REMOTE_BIND_HOST !== '127.0.0.1' || process.env.AETHERA_REMOTE_ALLOW_NON_LOOPBACK === '1') throw new Error('Remote Host deve ser restrito a loopback'); if (!/^[a-f0-9]{64}$/i.test(process.env.AETHERA_CREDENTIAL_KEY || '')) throw new Error('Chave do vault inválida');"
    if ($LASTEXITCODE -ne 0) { throw 'Configuração privada inválida.' }
    if ($CheckOnly) { Write-Host 'Configuração e build encontrados. Nenhum processo iniciado.'; return }
    $children = @()
    try {
        $children += Start-Process -FilePath $node -ArgumentList @("--env-file=`"$config`"", '--import', 'tsx', 'apps/aethera-remote-host/src/server.ts') -WorkingDirectory $repo -NoNewWindow -PassThru
        Start-Sleep -Seconds 2
        if ($children[0].HasExited) { throw 'Remote Host encerrou durante a inicialização.' }
        $children += Start-Process -FilePath $node -ArgumentList @("--env-file=`"$config`"", '--import', 'tsx', 'apps/aethera-web/server.ts') -WorkingDirectory $repo -NoNewWindow -PassThru
        Write-Host 'Processos iniciados. Valide o acesso pelo domínio privado depois de configurar o Cloudflare Access. Ctrl+C encerra o supervisor.'
        while ($true) {
            foreach ($child in $children) {
                if ($child.HasExited) { throw "Processo local encerrou (PID $($child.Id)). Verifique o log antes de reiniciar." }
            }
            Start-Sleep -Seconds 2
        }
    } finally {
        foreach ($child in $children) {
            if (-not $child.HasExited) { Stop-Process -InputObject $child -ErrorAction SilentlyContinue }
        }
    }
} finally { Pop-Location }
