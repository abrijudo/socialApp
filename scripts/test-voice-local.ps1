param([Parameter(Mandatory=$true)][string]$LiveKitServer)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $LiveKitServer).Path
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('social-club-voice-qa-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $scratch | Out-Null
$env:DISCORD_QA_TEMP = $scratch
$probe = Join-Path $PSScriptRoot 'test-voice-local.cjs'
$lk = Start-Process -FilePath $exe -ArgumentList '--dev','--bind','127.0.0.1','--port','17880' -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $scratch 'livekit.log')
try {
  $ready = $false
  for ($i = 0; $i -lt 15; $i++) {
    if ($lk.HasExited) { break }
    try {
      Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:17880' -TimeoutSec 1 | Out-Null
      $ready = $true
      break
    } catch { Start-Sleep -Milliseconds 500 }
  }
  if (!$ready -or $lk.HasExited) { throw "LiveKit local no responde. Consulta $scratch\livekit.log" }
  node $probe
  if ($LASTEXITCODE -ne 0) { throw "La prueba falló. Consulta $scratch\livekit.log" }
} finally {
  if (!$lk.HasExited) { Stop-Process -Id $lk.Id }
  Remove-Item Env:DISCORD_QA_TEMP -ErrorAction SilentlyContinue
}

