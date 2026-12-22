# Dien cau hinh cho Dich AI (web\.env) roi khoi dong bang Docker.
# Chay trong thu muc C:\dich-thuat-ai:
#   powershell -ExecutionPolicy Bypass -File .\setup-env.ps1
# Chay lai bao nhieu lan cung duoc: bam Enter de giu gia tri dang co.
# (File chi dung chu khong dau de Windows PowerShell 5.1 doc dung.)

$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot
$envFile = Join-Path $PSScriptRoot 'web\.env'
if (-not (Test-Path $envFile)) { New-Item -ItemType File -Path $envFile | Out-Null }

$lines = [System.Collections.Generic.List[string]]::new()
[IO.File]::ReadAllLines($envFile) | ForEach-Object { $lines.Add($_) }

function Get-Value([string]$key) {
  foreach ($l in $lines) { if ($l -match "^$key=(.*)$") { return $Matches[1].Trim() } }
  return ''
}

function Set-Value([string]$key, [string]$value) {
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^$key=") { $lines[$i] = "$key=$value"; return }
  }
  $lines.Add("$key=$value")
}

function Has-Key([string]$key) {
  foreach ($l in $lines) { if ($l -match "^$key=") { return $true } }
  return $false
}

# Bo sung cac dong mac dinh con thieu (file .env tao tu ban cu co the khong co).
# Chi them khi CHUA CO dong do: dong co nhung de trong (VD chu dong xoa quyen admin) thi giu nguyen.
$defaults = [ordered]@{
  'AI_BASE_URL'  = 'https://par.airender.vn/v1'
}
foreach ($k in $defaults.Keys) {
  if (-not (Has-Key $k)) {
    Set-Value $k $defaults[$k]
    Write-Host "Them dong con thieu: $k=$($defaults[$k])" -ForegroundColor Yellow
  }
}

function Mask([string]$v) {
  if (-not $v) { return '(trong)' }
  if ($v.Length -le 6) { return '****' }
  return $v.Substring(0, 4) + '****'
}

# Hoi mot gia tri. -Secret: go khong hien len man hinh. Enter = giu gia tri cu.
function Ask([string]$key, [string]$label, [switch]$Secret) {
  $old = Get-Value $key
  $shown = if ($Secret) { Mask $old } elseif ($old) { $old } else { '(trong)' }
  $prompt = "$label [hien tai: $shown]"
  if ($Secret) {
    $sec = Read-Host -Prompt $prompt -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { $new = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  } else {
    $new = Read-Host -Prompt $prompt
  }
  $new = "$new".Trim()
  if ($new) { Set-Value $key $new }
}

# Dia chi web co the doi nen khong co gia tri san; da dien roi thi khong hoi lai (doi thi sua thang web/.env).
if (-not (Get-Value 'NEXTAUTH_URL')) {
  Write-Host ''
  Write-Host '== Dia chi web ==' -ForegroundColor Cyan
  Ask 'NEXTAUTH_URL' 'NEXTAUTH_URL (VD https://ten-mien-cua-ban)'
}

Write-Host ''
Write-Host '== Dang nhap Google ==' -ForegroundColor Cyan
Ask 'GOOGLE_CLIENT_ID' 'GOOGLE_CLIENT_ID'
Ask 'GOOGLE_CLIENT_SECRET' 'GOOGLE_CLIENT_SECRET' -Secret

# Chi hoi email quan tri khi ADMIN_EMAILS dang trong; Enter = de trong (khong ai vao duoc /admin).
if (-not (Get-Value 'ADMIN_EMAILS')) {
  Write-Host ''
  Write-Host '== Quan tri ==' -ForegroundColor Cyan
  Ask 'ADMIN_EMAILS' 'ADMIN_EMAILS (email quan tri, cach nhau dau phay)'
}

Write-Host ''
Write-Host '== Proxy AI ==' -ForegroundColor Cyan
Ask 'AI_API_KEY' 'AI_API_KEY (par_...)' -Secret

Write-Host ''
$sepay = Read-Host -Prompt 'Cau hinh nap tien SePay luon? (y/N)'
if ($sepay -match '^[yYcC]') {
  Write-Host '== SePay ==' -ForegroundColor Cyan
  Ask 'SEPAY_WEBHOOK_KEY' 'SEPAY_WEBHOOK_KEY (chuoi API Key dat tren my.sepay.vn)' -Secret
  Ask 'SEPAY_BANK' 'SEPAY_BANK (VD: MBBank, Vietcombank, ACB, TPBank)'
  Ask 'SEPAY_ACCOUNT_NUMBER' 'SEPAY_ACCOUNT_NUMBER (so tai khoan nhan tien)'
  Ask 'SEPAY_ACCOUNT_NAME' 'SEPAY_ACCOUNT_NAME (ten chu tai khoan, VD NGUYEN VAN A)'
}

# UTF-8 khong BOM: Docker doc file .env co BOM se hieu sai dong dau tien.
[IO.File]::WriteAllLines($envFile, $lines, (New-Object Text.UTF8Encoding $false))

Write-Host ''
Write-Host "Da luu $envFile" -ForegroundColor Green
$secrets = 'GOOGLE_CLIENT_SECRET', 'AI_API_KEY', 'SEPAY_WEBHOOK_KEY'
foreach ($k in 'NEXTAUTH_URL', 'ADMIN_EMAILS', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'AI_API_KEY', 'SEPAY_WEBHOOK_KEY', 'SEPAY_BANK', 'SEPAY_ACCOUNT_NUMBER', 'SEPAY_ACCOUNT_NAME') {
  $v = Get-Value $k
  $color = if ($v) { 'Gray' } else { 'Yellow' }
  $shown = if (-not $v) { '(trong)' } elseif ($secrets -contains $k) { Mask $v } else { $v }
  Write-Host ("  {0,-22} {1}" -f $k, $shown) -ForegroundColor $color
}

$missing = @('NEXTAUTH_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'AI_API_KEY') | Where-Object { -not (Get-Value $_) }
if ($missing) {
  Write-Host ''
  Write-Host ("Con thieu: " + ($missing -join ', ') + ". Chay lai script de dien.") -ForegroundColor Yellow
}

Write-Host ''
$run = Read-Host -Prompt 'Khoi dong / cap nhat web bang Docker ngay? (Y/n)'
if ($run -notmatch '^[nNkK]') {
  docker compose up -d --build
  if ($LASTEXITCODE -eq 0) {
    Write-Host ''
    Write-Host 'Xong. Mo thu: http://localhost:3100' -ForegroundColor Green
  }
}
