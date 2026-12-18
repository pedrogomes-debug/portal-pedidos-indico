# Inicia o Indico Hub. Na primeira vez (ou se a chave salva estiver invalida),
# pede a chave do Paperclip e o e-mail do administrador e cria o .env.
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
  if (-not (Get-EnvValue "HUB_ADMIN_EMAIL") -or -not (Test-PortalKey $savedKey)) {
    Write-Host "A chave salva nao funciona. Vamos configurar de novo." -ForegroundColor Yellow
    $needsSetup = $true
  }
}

if ($needsSetup) {
  Write-Host ""
  Write-Host "Configuracao do Indico Hub" -ForegroundColor Cyan
  $key = ""
  while (-not $key) {
    Write-Host "1. No Paperclip, copie a chave de API do agente do Hub (um agente que NAO seja o Yoda; botao Copiar ou Ctrl+C)."
    Read-Host "2. Volte aqui e aperte Enter (nao precisa colar nada)" | Out-Null
    $candidate = ((Get-Clipboard -Raw) | Out-String).Trim()
    if (Test-PortalKey $candidate) {
      $key = $candidate
      Set-Clipboard -Value " "
      Write-Host "Chave conferida com o Paperclip." -ForegroundColor Green
    } else {
      Write-Host "O que esta copiado nao e uma chave valida do Paperclip. Copie a chave de novo e tente outra vez." -ForegroundColor Red
      Write-Host "(Se voce nao tem mais a chave, crie uma nova na pagina de chaves de API do agente.)"
    }
  }
  $adminEmail = Get-EnvValue "HUB_ADMIN_EMAIL"
  if ($adminEmail) {
    $answer = (Read-Host "Manter $adminEmail como administrador do Hub? (S/n)").Trim()
    if ($answer -match "^[nN]") { $adminEmail = "" }
  }
  while (-not ($adminEmail -match "^[^@\s]+@[^@\s]+\.[^@\s]+$")) {
    $adminEmail = (Read-Host "Seu e-mail (voce sera o administrador do Hub e recebera o convite para criar a senha)").Trim().ToLower()
  }
  $adminName = (Read-Host "Seu nome (opcional)").Trim()
  # Mantem o que ja estava configurado no .env antigo.
  $keep = @{}
  foreach ($k in "PAPERCLIP_COMPANY_ID","YODA_AGENT_ID","PAPERCLIP_URL","PO_EMAIL","PO_NAME","DISPARADOR_URL","DISPARADOR_API_KEY","DISPARADOR_AUTH","DISPARADOR_FROM","PORTAL_PUBLIC_URL","TRUST_PROXY") {
    $v = Get-EnvValue $k; if ($v) { $keep[$k] = $v }
  }
  $lines = Get-Content (Join-Path $PSScriptRoot ".env.example") -Encoding UTF8 | ForEach-Object {
    if ($_ -match '^PAPERCLIP_PORTAL_API_KEY=') { "PAPERCLIP_PORTAL_API_KEY=$key" }
    elseif ($_ -match '^HUB_ADMIN_EMAIL=') { "HUB_ADMIN_EMAIL=$adminEmail" }
    elseif ($_ -match '^HUB_ADMIN_NAME=') { "HUB_ADMIN_NAME=$adminName" }
    elseif ($_ -match '^([A-Z_]+)=' -and $keep.ContainsKey($Matches[1])) { "$($Matches[1])=$($keep[$Matches[1]])" }
    else { $_ }
  }
  Write-Host ""
  Write-Host "Depois de subir, preencha no .env o PAPERCLIP_COMPANY_ID e o YODA_AGENT_ID (se ainda nao estiverem) e DISPARADOR_URL/DISPARADOR_API_KEY para os e-mails sairem pelo disparador Indico." -ForegroundColor Yellow
  [IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding $false))
  Write-Host "Configuracao salva. Para refazer, apague o arquivo .env desta pasta." -ForegroundColor Green
}

# Se um Hub antigo ainda estiver aberto, fecha para usar a configuracao nova.
$old = Get-NetTCPConnection -LocalPort 3200 -State Listen -ErrorAction SilentlyContinue |
  ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } |
  Where-Object { $_.ProcessName -eq "node" }
if ($old) {
  Write-Host "Fechando o Hub que estava aberto..." -ForegroundColor Yellow
  $old | Stop-Process -Force
  Start-Sleep 1
}

# Dependencias (nodemailer, para e-mails por SMTP, e as fontes). Instala na primeira vez.
if (-not (Test-Path (Join-Path $PSScriptRoot "node_modules"))) {
  Write-Host "Instalando dependencias (primeira vez)..." -ForegroundColor Cyan
  npm ci --omit=dev
  if ($LASTEXITCODE -ne 0) { Write-Host "Nao foi possivel instalar as dependencias. O Hub sobe, mas os e-mails por SMTP ficam desligados." -ForegroundColor Yellow }
}

Start-Job { Start-Sleep 2; Start-Process "http://localhost:3200" } | Out-Null
Write-Host "Deixe esta janela aberta enquanto o Hub estiver em uso. Sem e-mail configurado, o link do seu convite aparece aqui embaixo." -ForegroundColor Yellow
node server.js
Read-Host "O Hub parou. Pressione Enter para sair"
