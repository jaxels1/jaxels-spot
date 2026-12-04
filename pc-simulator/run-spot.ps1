# Starts jaxels so a paired Echo Spot can reach it over Wi-Fi. This PC keeps using http://localhost:8080 as before.
# Windows may ask whether Node.js can use private networks the first time: allow it, or the Spot cannot connect.
$ErrorActionPreference = 'Stop'
$env:JAXELS_HOST = '0.0.0.0'
& (Join-Path $PSScriptRoot 'run-pc.ps1')
exit $LASTEXITCODE
