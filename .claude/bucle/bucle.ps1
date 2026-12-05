<#
.SYNOPSIS
  Bucle autónomo de sv-cortito (estilo «Ralph» de Matt Pocock): cada iteración es una sesión
  nueva de Claude Code que trabaja un ticket de la versión y termina.

.EXAMPLE
  ./.claude/bucle/bucle.ps1 -Version v2 -Una          # una iteración, para mirarla entera
  ./.claude/bucle/bucle.ps1 -Version v2 -Max 10       # hasta 10 tickets o hasta que acabe
#>
param(
  [Parameter(Mandatory)] [ValidatePattern('^v\d+$')] [string] $Version,
  [int] $Max = 10,
  [switch] $Una
)

$ErrorActionPreference = 'Stop'
$root = git rev-parse --show-toplevel
Set-Location $root

# Sin docker no se puede verificar nada: mejor no empezar.
docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker no está arrancado: abre Docker Desktop y vuelve a lanzar el bucle.' }

# Los permisos del bucle viven en .claude/settings.json (lo crea y revisa Santiago, ADR 0007).
if (-not (Test-Path '.claude/settings.json')) { throw 'Falta .claude/settings.json con los permisos del bucle (ver ADR 0007).' }

$prompt = (Get-Content -Raw -Encoding utf8 '.claude/bucle/iteracion.md').Replace('{{VERSION}}', $Version)
$logs = Join-Path $root '.claude/bucle/logs'
New-Item -ItemType Directory -Force $logs | Out-Null
if ($Una) { $Max = 1 }

for ($i = 1; $i -le $Max; $i++) {
  $log = Join-Path $logs ("{0}-{1:yyyyMMdd-HHmmss}-{2:00}.log" -f $Version, (Get-Date), $i)
  Write-Host "`n=== Iteración $i de $Max · $Version · log: $log ===" -ForegroundColor Cyan

  # dontAsk: lo que no esté permitido en .claude/settings.json se deniega sin preguntar.
  # stream-json escribe un evento JSON por línea según ocurre: si la iteración se corta, el log
  # conserva lo hecho hasta ahí (con text solo había salida al final).
  $text = ''
  $prompt | claude -p --permission-mode dontAsk --output-format stream-json --verbose 2>&1 | ForEach-Object {
    $line = "$_"
    Add-Content -Path $log -Value $line -Encoding utf8
    try { $evt = $line | ConvertFrom-Json -ErrorAction Stop } catch { Write-Host $line; return }
    if ($evt.type -eq 'assistant') {
      foreach ($c in $evt.message.content) {
        if ($c.type -eq 'tool_use') { Write-Host "  · $($c.name)" -ForegroundColor DarkGray }
        elseif ($c.type -eq 'text' -and -not $evt.parent_tool_use_id) { Write-Host $c.text }
      }
    }
    # El marcador se busca solo en el resultado final, no en lo que se diga por el camino.
    if ($evt.type -eq 'result') {
      $text = "$($evt.result)"
      # Lo que dontAsk denegó: pista directa de qué falta (o sobra) en .claude/settings.json.
      foreach ($d in $evt.permission_denials) { Write-Host "  Denegado: $($d.tool_name) $($d.tool_input | ConvertTo-Json -Compress)" -ForegroundColor Yellow }
    }
  }

  if ($text -match '<promise>COMPLETE</promise>') { Write-Host "Versión $Version terminada: revisa el PR." -ForegroundColor Green; exit 0 }
  if ($text -match '<promise>BLOCKED</promise>')  { Write-Host 'Bloqueado: necesita una decisión tuya (mira el log y los issues ready-for-human).' -ForegroundColor Yellow; exit 2 }
  if ($text -notmatch '<promise>CONTINUE</promise>') { Write-Host 'La iteración terminó sin marcador: revisa el log antes de seguir.' -ForegroundColor Red; exit 1 }
}

Write-Host "Tope de $Max iteraciones alcanzado; vuelve a lanzarlo para seguir." -ForegroundColor Yellow
