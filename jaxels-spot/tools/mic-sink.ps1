# Microphone mode's player on the PC (started by relay.mjs): plays the Spot's microphone, raw 16-bit mono PCM on
# stdin, into a Windows playback device, normally "CABLE Input" of VB-Audio Virtual Cable. Programs on the PC then use
# "CABLE Output" (renamed "Spot Mic" on the PC, Dec 6 2026) as their microphone. Uses Windows' own audio APIs (mic-sink.cs): nothing to install but VB-Cable.
# It cleans the sound up first, like a call app: noise suppression, echo suppression (what this PC's speakers play is
# taken back out of the Spot's microphone) and an even level. It adds about 11 ms of delay. See mic-sink.cs.
#   -Find      prints the full name of the device and exits (exit code 3 when there is none)
#   -Raw       plays the microphone as it comes, without the clean-up
#   -NoEcho    no echo suppression (and no listening to the speakers)
#   -NoPlay    cleans up and measures only, playing nothing (for checks)
#   -Save      with -NoPlay: writes the cleaned-up sound to this file (raw PCM, for checks)
#   -EchoFile  for checks: what "the speakers played" (raw PCM, lined up with the input) instead of the real speakers
# At most about 160 ms waits to be played: when more comes in, the newest is dropped, so the delay never grows.
param([string]$Device = 'CABLE Input', [int]$Rate = 48000, [switch]$Find, [switch]$Raw, [switch]$NoEcho, [switch]$NoPlay,
  [string]$Save = '', [string]$EchoFile = '')
$ErrorActionPreference = 'Stop'
Add-Type -Path (Join-Path $PSScriptRoot 'mic-sink.cs')
$name = $null
$id = [JaxelsMicSink]::Find($Device, [ref]$name)
if ($id -lt 0) { [Console]::Out.WriteLine("no device named $Device"); exit 3 }
if ($Find) { [Console]::Out.WriteLine($name); exit 0 }
[Console]::Out.WriteLine("ready $name")
[Console]::Out.Flush()
$echoFrom = if ($NoEcho) { '' } elseif ($EchoFile) { $EchoFile } else { 'live' }
$saving = if ($Save) { [IO.File]::Create($Save) } else { $null }
try { $result = [JaxelsMicSink]::Play($id, $Rate, [Console]::OpenStandardInput(), -not $Raw, -not $NoPlay, $saving, $echoFrom) }
finally { if ($saving) { $saving.Dispose() } }
[Console]::Out.WriteLine($result)
