# Inicia o Portal de Pedidos. Na primeira vez (ou se a chave salva estiver invalida),
# pede a chave e o codigo de acesso e cria o .env.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$envFile = Join-Path $PSScriptRoot ".env"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js nao encontrado. Instale em https://nodejs.org (versao 18 ou mais nova) e rode de novo." -ForegroundColor Red
  Read-Host "Pressione Enter para sair"; exit 1
}

function Get-EnvValue($name) {
  if (-not (Test-Path $envFile)) { return "" }
  $line = Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -match "^$name=" } | Select-Object -First 1
  if (-not $line) { return "" }
  return ($line -split "=", 2)[1].Trim()
}

function Get-PaperclipUrl {
  $url = Get-EnvValue "PAPERCLIP_URL"
  if (-not $url) { $url = "http://localhost:3100" }
  return ($url.TrimEnd("/") -replace "/api$", "")
}

# A chave so e valida se tiver formato plausivel e o Paperclip aceitar.
function Test-PortalKey($key) {
  if (-not $key -or $key.Length -lt 20 -or $key -match "[\x00-\x20]") { return $false }
  try {
    Invoke-RestMethod -Uri "$(Get-PaperclipUrl)/api/agents/me" -Headers @{ Authorization = "Bearer $key" } -TimeoutSec 10 | Out-Null
    return $true
  } catch { return $false }
}

$needsSetup = -not (Test-Path $envFile)
if (-not $needsSetup) {
  $savedKey = Get-EnvValue "PAPERCLIP_PORTAL_API_KEY"
  if (-not (Get-EnvValue "PORTAL_ACCESS_CODE") -or -not (Test-PortalKey $savedKey)) {
    Write-Host "A chave salva nao funciona. Vamos configurar de novo." -ForegroundColor Yellow
    $needsSetup = $true
  }
}

if ($needsSetup) {
  Write-Host ""
  Write-Host "Configuracao do Portal de Pedidos" -ForegroundColor Cyan
  $key = ""
  while (-not $key) {
    Write-Host "1. No Paperclip, copie a chave de API do agente Portal de Pedidos (botao Copiar ou Ctrl+C)."
    Read-Host "2. Volte aqui e aperte Enter (nao precisa colar nada)" | Out-Null
    $candidate = ((Get-Clipboard -Raw) | Out-String).Trim()
    if (Test-PortalKey $candidate) {
      $key = $candidate
      Set-Clipboard -Value " "
      Write-Host "Chave conferida com o Paperclip." -ForegroundColor Green
    } else {
      Write-Host "O que esta copiado nao e uma chave valida do Portal de Pedidos. Copie a chave de novo e tente outra vez." -ForegroundColor Red
      Write-Host "(Se voce nao tem mais a chave, crie uma nova na pagina de chaves de API do agente.)"
    }
  }
  $code = Get-EnvValue "PORTAL_ACCESS_CODE"
  if ($code) {
    $answer = (Read-Host "Manter o codigo de acesso atual dos colaboradores? (S/n)").Trim()
    if ($answer -match "^[nN]") { $code = "" }
  }
  while (-not $code) {
    $code = (Read-Host "Escolha o codigo de acesso que seus colaboradores vao digitar").Trim()
  }
  $lines = Get-Content (Join-Path $PSScriptRoot ".env.example") -Encoding UTF8 | ForEach-Object {
    if ($_ -match '^PAPERCLIP_PORTAL_API_KEY=') { "PAPERCLIP_PORTAL_API_KEY=$key" }
    elseif ($_ -match '^PORTAL_ACCESS_CODE=') { "PORTAL_ACCESS_CODE=$code" }
    else { $_ }
  }
  [IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding $false))
  Write-Host "Configuracao salva. Para refazer, apague o arquivo .env desta pasta." -ForegroundColor Green
}

# Se um portal antigo ainda estiver aberto, fecha para usar a configuracao nova.
$old = Get-NetTCPConnection -LocalPort 3200 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } |
  Where-Object { $_.ProcessName -eq "node" }
if ($old) {
  Write-Host "Fechando o portal que estava aberto..." -ForegroundColor Yellow
  $old | Stop-Process -Force
  Start-Sleep 1
}

# Dependencias (so o nodemailer, para os e-mails do Portal do PO). Instala na primeira vez.
if (-not (Test-Path (Join-Path $PSScriptRoot "node_modules"))) {
  Write-Host "Instalando dependencias (primeira vez)..." -ForegroundColor Cyan
  npm ci --omit=dev
  if ($LASTEXITCODE -ne 0) { Write-Host "Nao foi possivel instalar as dependencias. O portal sobe, mas os e-mails reais ficam desligados." -ForegroundColor Yellow }
}

Start-Job { Start-Sleep 2; Start-Process "http://localhost:3200" } | Out-Null
Write-Host "Deixe esta janela aberta enquanto o portal estiver em uso." -ForegroundColor Yellow
node server.js
Read-Host "O portal parou. Pressione Enter para sair"
