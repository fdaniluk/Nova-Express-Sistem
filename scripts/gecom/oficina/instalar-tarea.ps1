<#
instalar-tarea.ps1 — deja instalada, UNA sola vez, la copia diaria del GECOM en la PC de la oficina.

    powershell -ExecutionPolicy Bypass -File instalar-tarea.ps1 -Carpeta "\\servidor\gecom\nova2026" -Url "https://.../api/integraciones/gecom" -Token "..." [-Hora "13:00"]

Guarda la configuración en C:\NovaGecom, copia ahí subir-gecom.ps1, crea la tarea programada
"Nova - Copia del GECOM" (todos los días a la hora indicada, con el usuario que la instala) y
hace una primera subida de prueba para ver que anda. Para sacarla:
    schtasks /Delete /TN "Nova - Copia del GECOM" /F
#>
param(
  [Parameter(Mandatory = $true)][string]$Carpeta,
  [Parameter(Mandatory = $true)][string]$Url,
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$Hora = '13:00'
)
$ErrorActionPreference = 'Stop'
$destino = 'C:\NovaGecom'
New-Item -ItemType Directory -Path $destino -Force | Out-Null
Copy-Item (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) 'subir-gecom.ps1') -Destination $destino -Force
@{ carpeta = $Carpeta; url = $Url; token = $Token } | ConvertTo-Json | Set-Content -Path (Join-Path $destino 'gecom-config.json') -Encoding UTF8

$accion = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$destino\subir-gecom.ps1`""
schtasks /Create /TN "Nova - Copia del GECOM" /TR $accion /SC DAILY /ST $Hora /F | Out-Null
Write-Host "Tarea instalada: todos los días a las $Hora."
Write-Host "Primera subida de prueba..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$destino\subir-gecom.ps1"
