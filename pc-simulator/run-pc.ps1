$ErrorActionPreference = 'Stop'
$Node = Get-Command node -ErrorAction SilentlyContinue
if (-not $Node) { throw 'Install Node.js 24 LTS or newer, then open a new PowerShell window.' }
$NodeVersion = & $Node.Source --version
if ($LASTEXITCODE -ne 0 -or $NodeVersion -notmatch '^v[0-9]+\.') { throw 'Could not read the Node.js version.' }
$NodeMajor = ($NodeVersion -replace '^v', '').Split('.')[0]
if ([int]$NodeMajor -lt 24) { throw 'The simulator needs Node.js 24 or newer.' }
& $Node.Source (Join-Path $PSScriptRoot 'server.mjs')
exit $LASTEXITCODE
