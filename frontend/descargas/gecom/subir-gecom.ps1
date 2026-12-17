# Este archivo va SOLO con caracteres ASCII (sin acentos): PowerShell 5 lee mal los acentos de un .ps1 bajado de internet.
<#
subir-gecom.ps1 - copia diaria del GECOM al sistema de Nova (15/12/2026).

QUE HACE
  Copia los archivos de cuenta corriente del GECOM a una carpeta temporal de ESTA PC, los
  comprime y los manda al sistema. SOLO LEE la carpeta del GECOM: no escribe, no borra y no
  cambia nada ahi. Si el GECOM esta abierto, no molesta.

COMO SE USA
  Lo corre sola la tarea programada que deja instalar-tarea.ps1. A mano, para probar:
      powershell -ExecutionPolicy Bypass -File subir-gecom.ps1

  Lee su configuracion de gecom-config.json, al lado de este archivo:
      { "carpeta": "\\\\servidor\\gecom\\nova2026", "url": "https://.../api/integraciones/gecom", "token": "..." }

  Deja lo que paso en gecom-subida.log (se queda con las ultimas 200 lineas).
#>
$ErrorActionPreference = 'Stop'
$aca = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $aca 'gecom-subida.log'
function Anotar($txt) {
  $linea = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $txt
  Add-Content -Path $log -Value $linea -Encoding UTF8
  Write-Host $linea
}

$tmp = $null
try {
  $cfg = Get-Content (Join-Path $aca 'gecom-config.json') -Raw | ConvertFrom-Json
  $carpeta = $cfg.carpeta.TrimEnd('\')
  if (-not (Test-Path $carpeta)) { throw "No se puede abrir la carpeta del GECOM: $carpeta" }

  # El GECOM abre una base nueva cada ano (nova2026, nova2027...). Si al lado de la carpeta
  # configurada hay una de un ano mas nuevo que ya tiene datos, se usa esa.
  $nombre = Split-Path $carpeta -Leaf
  if ($nombre -match '^(.*?)(20\d\d)$') {
    $prefijo = $Matches[1]; $anio = [int]$Matches[2]; $padre = Split-Path $carpeta -Parent
    $nuevas = @(Get-ChildItem $padre -Directory | Where-Object { $_.Name -match ('^' + [regex]::Escape($prefijo) + '(20\d\d)$') -and [int]$Matches[1] -gt $anio -and (Test-Path (Join-Path $_.FullName 'cuenta.fac')) } | Sort-Object Name)
    if ($nuevas.Count -gt 0) { $carpeta = $nuevas[-1].FullName; Anotar "Hay una base mas nueva: se usa $carpeta" }
  }

  $tmp = Join-Path $env:TEMP ('gecom-nova-' + [guid]::NewGuid().ToString('N'))
  $datos = Join-Path $tmp 'datos'
  New-Item -ItemType Directory -Path $datos -Force | Out-Null
  $n = 0
  foreach ($patron in 'ac1h????.fac', 'ac1d????.fac', 'cuenta.fac', 'compensa.fac', 'agenda.fac', 'zdtablacampo.dat') {
    foreach ($f in Get-ChildItem -Path $carpeta -Filter $patron -File) { Copy-Item $f.FullName -Destination $datos; $n++ }
  }
  if ($n -eq 0 -or -not (Test-Path (Join-Path $datos 'cuenta.fac'))) { throw "En $carpeta no estan los archivos del GECOM (cuenta.fac, ac1h....fac). Es la carpeta correcta?" }

  $zip = Join-Path $tmp 'gecom.zip'
  # ZipFile de .NET 4.5 y no Compress-Archive: tiene que andar en PowerShell 3 (Windows Server 2012).
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory($datos, $zip)
  $mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)

  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $r = Invoke-RestMethod -Uri $cfg.url -Method Post -InFile $zip -ContentType 'application/zip' -TimeoutSec 600 `
        -Headers @{ 'X-Gecom-Token' = $cfg.token; 'X-Gecom-Origen' = $env:COMPUTERNAME }
  Anotar "OK  $n archivos, $mb MB. Sistema: $($r.mensaje)"
  $salida = 0
} catch {
  $detalle = $_.Exception.Message
  try { if ($_.ErrorDetails.Message) { $detalle = ($_.ErrorDetails.Message | ConvertFrom-Json).mensaje } } catch { }
  Anotar "ERROR  $detalle"
  $salida = 1
} finally {
  if ($tmp -and (Test-Path $tmp)) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  if (Test-Path $log) { $ult = Get-Content $log -Tail 200; Set-Content -Path $log -Value $ult -Encoding UTF8 }
}
exit $salida
