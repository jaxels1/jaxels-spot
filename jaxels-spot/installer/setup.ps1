# jaxels for the Echo Spot: first-boot setup and checks, run from the PC over USB after LineageOS + the jaxels zip
# have booted once. It needs USB debugging on (Settings > About > tap Build number 7 times > System > Developer options).
#
#   powershell -ExecutionPolicy Bypass -File installer\setup.ps1            setup and checks
#   powershell -ExecutionPolicy Bypass -File installer\setup.ps1 -Buttons   also shows what each button sends (press them)
#
# What it changes on the Spot: makes jaxels the home app, grants it the microphone and camera, and keeps the screen on
# while plugged in. Everything else it only reads.
param([switch]$Buttons)
$ErrorActionPreference = 'Stop'
$pkg = 'com.jaxels.spot'

function Invoke-Adb {
  param([Parameter(ValueFromRemainingArguments)] $Rest)
  $ErrorActionPreference = 'Continue'  # adb prints progress on stderr; that is not a failure
  $out = & adb @Rest 2>&1 | ForEach-Object { "$_" }
  return ($out | Out-String).Trim()
}
function Write-Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "  ok   $text" -ForegroundColor Green }
function Write-Warn($text) { Write-Host "  !    $text" -ForegroundColor Yellow }

if (-not (Get-Command adb -ErrorAction SilentlyContinue)) { throw 'adb is not on PATH. Install Android platform-tools first.' }

Write-Step 'Device'
$devices = (Invoke-Adb devices) -split "`n" | Where-Object { $_ -match "`tdevice$" }
if ($devices.Count -ne 1) { throw "Expected exactly one device in 'adb devices' (found $($devices.Count)). Plug in the Spot and allow USB debugging on its screen." }
$device = Invoke-Adb shell getprop ro.product.device
$sdk = Invoke-Adb shell getprop ro.build.version.sdk
$lineage = Invoke-Adb shell getprop ro.lineage.version
Write-Host "  device $device, Android SDK $sdk, LineageOS $lineage"
if ($sdk -ne '30') { throw 'This is not Android 11 (LineageOS 18.1).' }
if ($device -ne 'rook') { Write-Warn "This does not report itself as an Echo Spot (rook)." }

Write-Step 'jaxels launcher'
$info = Invoke-Adb shell dumpsys package $pkg
if ($info -notmatch 'versionName=') { throw 'jaxels is not installed. Flash the jaxels zip in TWRP first.' }
$version = [regex]::Match($info, 'versionName=(\S+)').Groups[1].Value
$code = [regex]::Match($info, 'codePath=(\S+)').Groups[1].Value
Write-Ok "jaxels $version at $code"
if ($info -match 'PRIVILEGED') { Write-Ok 'installed as a privileged system app' } else { Write-Warn 'not privileged: self-updates and the power menu will not work' }
foreach ($p in 'INSTALL_PACKAGES', 'REBOOT', 'SHUTDOWN', 'STATUS_BAR', 'WRITE_SECURE_SETTINGS') {
  if ($info -match "android.permission.$p`: granted=true") { Write-Ok "$p granted" } else { Write-Warn "$p not granted" }
}

Write-Step 'Home app'
Invoke-Adb shell cmd role add-role-holder android.app.role.HOME $pkg 0 | Out-Null
$roles = Invoke-Adb shell dumpsys role
if ($roles -match "android.app.role.HOME[\s\S]{0,200}?holders=$pkg") { Write-Ok 'jaxels is the home app' }
else { Write-Warn 'could not confirm the home role; press Home on the Spot and pick jaxels, Always' }

Write-Step 'Microphone, camera, Wi-Fi list, screen'
# Location: Android shows the Wi-Fi networks nearby (the settings page's Wi-Fi picker) only to apps that have it.
foreach ($p in 'RECORD_AUDIO', 'CAMERA', 'ACCESS_FINE_LOCATION') { Invoke-Adb shell pm grant $pkg "android.permission.$p" | Out-Null }
Invoke-Adb shell settings put global stay_on_while_plugged_in 7 | Out-Null
Write-Ok 'microphone, camera and location (for the Wi-Fi list) granted; screen stays on while plugged in'

Write-Step 'Brain'
Invoke-Adb shell am start -a android.intent.action.MAIN -c android.intent.category.HOME | Out-Null
Start-Sleep -Seconds 4
$state = Invoke-Adb shell "printf 'GET /api/state HTTP/1.0\r\nHost: localhost:8080\r\n\r\n' | toybox nc -w 3 127.0.0.1 8080 | head -1"
if ($state -match 'HTTP/1\.[01] 200') { Write-Ok 'the brain answers on the Spot (port 8080)' }
else { Write-Warn 'the brain is not answering yet (first start unpacks it; wait a minute and run this again)' }
$log = Invoke-Adb logcat -d -s jaxels:V
$log -split "`n" | Select-Object -Last 12 | ForEach-Object { Write-Host "  $_" }

Write-Step 'Wi-Fi address (for pairing a phone or PC browser)'
$ip = [regex]::Match((Invoke-Adb shell ip -4 addr show wlan0), 'inet (\d+\.\d+\.\d+\.\d+)').Groups[1].Value
if ($ip) { Write-Ok "http://$($ip):8080 (pair from jaxels' quick settings: swipe down, Settings)" } else { Write-Warn 'Wi-Fi is not connected yet' }

Write-Step 'Speaker'
$root = Invoke-Adb root
if ($root -match 'cannot run as root|disabled') { Write-Warn 'adb root is off (Developer options > Rooted debugging), skipping the speaker amp check' }
else {
  Invoke-Adb wait-for-device | Out-Null
  $amp = Invoke-Adb shell tinymix "'Ext_Speaker_Amp_Switch'"
  if ($amp) { Write-Host "  Ext_Speaker_Amp_Switch: $amp" } else { Write-Warn 'tinymix is not available' }
  Invoke-Adb unroot | Out-Null
  Invoke-Adb wait-for-device | Out-Null
}

if ($Buttons) {
  Write-Step 'Buttons: press volume up, volume down, then the mute button (tap, then hold 3 s), within 15 seconds'
  $events = Invoke-Adb shell timeout 15 getevent -l
  $events -split "`n" | Where-Object { $_ -match 'EV_KEY' } | ForEach-Object { Write-Host "  $_" }
  Write-Host '  The mute button should show as KEY_POWER on the keypad device: the jaxels zip maps it to F12.'
}

Write-Host "`nDone." -ForegroundColor Cyan
