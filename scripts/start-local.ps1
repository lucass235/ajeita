$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
New-Item -ItemType Directory -Force logs | Out-Null
$launcherLog = Join-Path $root 'logs\launcher.log'
function Write-Launcher($text) {
  if ((Test-Path $launcherLog) -and (Get-Item $launcherLog).Length -gt 1MB) { Move-Item $launcherLog "$launcherLog.old" -Force }
  Add-Content -Path $launcherLog -Value "[$(Get-Date -Format s)] $text" -Encoding utf8
}

function Update-YtDlp {
  $marker = Join-Path $root 'logs\yt-dlp-updated.txt'
  if ((Test-Path $marker) -and ((Get-Date) - (Get-Item $marker).LastWriteTime).TotalHours -lt 24) { return }
  $py = Join-Path $root '.venv\Scripts\python.exe'
  Write-Launcher 'verificando atualizacao do yt-dlp'
  $out = & $py -m pip install --quiet --upgrade 'yt-dlp[default]' 'curl_cffi<0.18' 2>&1 | Out-String
  if ($LASTEXITCODE -eq 0) {
    Set-Content -Path $marker -Value (Get-Date -Format s)
    Write-Launcher ('yt-dlp ' + (& $py -m yt_dlp --version))
  } else {
    Write-Launcher ('falha ao atualizar yt-dlp: ' + $out.Trim())
  }
}

function Stop-OrphanedBrowser {
  $authPath = Join-Path $root 'data\whatsapp'
  $line = Get-Content (Join-Path $root '.env') -ErrorAction SilentlyContinue | Where-Object { $_ -match '^\s*AUTH_DATA_PATH\s*=' } | Select-Object -Last 1
  if ($line) { $authPath = ($line -replace '^\s*AUTH_DATA_PATH\s*=\s*', '').Trim().Trim('"').Trim("'") }
  if (-not [IO.Path]::IsPathRooted($authPath)) { $authPath = Join-Path $root $authPath }
  $profile = [IO.Path]::GetFullPath((Join-Path $authPath 'session-ajeita'))
  $pattern = '--user-data-dir=(?:"' + [regex]::Escape($profile) + '"|' + [regex]::Escape($profile) + '(?:\s|$))'
  $browsers = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'msedge.exe'" -ErrorAction SilentlyContinue
  foreach ($browser in $browsers) {
    if ($browser.CommandLine -match $pattern -and $browser.CommandLine -notmatch '--type=' -and
        -not (Get-CimInstance Win32_Process -Filter "ProcessId = $($browser.ParentProcessId)" -ErrorAction SilentlyContinue)) {
      Write-Launcher "encerrando navegador abandonado (PID $($browser.ProcessId))"
      Stop-Process -Id $browser.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
}

while ($true) {
  Update-YtDlp
  Stop-OrphanedBrowser
  Write-Launcher 'iniciando AJEITA'
  # -Wait no Start-Process aguarda tambem descendentes, incluindo um Chrome
  # travado. Aguarde apenas o Node para poder limpar o navegador abandonado.
  $p = Start-Process -FilePath node -ArgumentList 'src/bot.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $root 'logs\stdout.log') -RedirectStandardError (Join-Path $root 'logs\stderr.log')
  $p.WaitForExit()
  Write-Launcher "encerrado (codigo $($p.ExitCode)), reiniciando em 10s"
  Start-Sleep -Seconds 10
}
