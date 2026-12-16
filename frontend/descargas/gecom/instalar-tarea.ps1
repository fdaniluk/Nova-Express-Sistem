# Este archivo va SOLO con caracteres ASCII (sin acentos): PowerShell 5 lee mal los acentos de un .ps1 bajado de internet.
<#
instalar-tarea.ps1 - deja instalada, UNA sola vez, la copia diaria del GECOM en una PC de la oficina.

Se baja y se corre con un solo renglon pegado en PowerShell (lo arma Claude con la carpeta y el token):

    [Net.ServicePointManager]::SecurityProtocol='Tls12'; (New-Object Net.WebClient).DownloadFile('https://sistema.novaexpress.com.ar/descargas/gecom/instalar-tarea.ps1', "$env:TEMP\nova-gecom.ps1"); powershell -ExecutionPolicy Bypass -File $env:TEMP\nova-gecom.ps1 -Carpeta "\\servidor\gecom\nova2026" -Token "..."

Que hace: crea C:\NovaGecom, baja ahi subir-gecom.ps1, guarda la configuracion, crea la tarea
programada "Nova - Copia del GECOM" (todos los dias a la hora indicada, con el usuario que la
instala) y hace una primera subida de prueba. No instala ningun programa y SOLO LEE el GECOM.
Para sacarla:   schtasks /Delete /TN "Nova - Copia del GECOM" /F
#>
param(
  [Parameter(Mandatory = $true)][string]$Carpeta,
  [Parameter(Mandatory = $true)][string]$Token,
  [string]$Hora = '22:00',
  [string]$Sistema = 'https://sistema.novaexpress.com.ar'
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 3) {
  Write-Host "Esta PC tiene PowerShell $($PSVersionTable.PSVersion) y hace falta la 3 o mas nueva (Windows 8 / Server 2012 en adelante). Avisale a Claude: hay que instalarla en otra PC o adaptarla." -ForegroundColor Red
  exit 1
}
if (-not (Test-Path $Carpeta)) { Write-Host "No se puede abrir la carpeta $Carpeta desde esta PC." -ForegroundColor Red; exit 1 }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Sistema = $Sistema.TrimEnd('/')
$destino = 'C:\NovaGecom'
New-Item -ItemType Directory -Path $destino -Force | Out-Null
(New-Object Net.WebClient).DownloadFile("$Sistema/descargas/gecom/subir-gecom.ps1", (Join-Path $destino 'subir-gecom.ps1'))
@{ carpeta = $Carpeta; url = "$Sistema/api/integraciones/gecom"; token = $Token } | ConvertTo-Json | Set-Content -Path (Join-Path $destino 'gecom-config.json') -Encoding UTF8

$accion = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$destino\subir-gecom.ps1`""
# Carpeta en un disco de ESTA PC: la tarea corre como SYSTEM, asi anda aunque nadie tenga la sesion
# abierta. Carpeta de red (\\servidor\...): corre con el usuario que instala (SYSTEM no ve la red).
if ($Carpeta -match '^[A-Za-z]:\\') {
  schtasks /Create /TN "Nova - Copia del GECOM" /TR $accion /SC DAILY /ST $Hora /RU SYSTEM /RL HIGHEST /F | Out-Null
} else {
  schtasks /Create /TN "Nova - Copia del GECOM" /TR $accion /SC DAILY /ST $Hora /F | Out-Null
}
if ($LASTEXITCODE -ne 0) { Write-Host "No se pudo crear la tarea programada. Hay que abrir PowerShell como Administrador." -ForegroundColor Red; exit 1 }
Write-Host "Tarea instalada: todos los dias a las $Hora."
Write-Host "Primera subida de prueba..."
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$destino\subir-gecom.ps1"
if ($LASTEXITCODE -eq 0) { Write-Host "LISTO. La copia del GECOM quedo instalada." -ForegroundColor Green }
else { Write-Host "La tarea quedo instalada pero la primera subida fallo. Pasale a Claude el renglon de ERROR de arriba." -ForegroundColor Red }
