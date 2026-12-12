#!/bin/sh
# Runs the packaged TWRP installer and uninstaller against fake system trees (no device, no root) and checks the result.
# Usage: sh tools/test_installer.sh   (after tools/make_flash_zip.py)
# With JAXELS_TEST_BLUETOOTH_APK=<Bluetooth.apk> and JAXELS_TEST_BLUETOOTH_VENDOR=<libbt-vendor.so> (both pulled from the
# Spot) it also checks the Bluetooth patches on the real files.
set -u
cd "$(dirname "$0")/.."
FLASH=$(ls dist/jaxels-spot-flash-*.zip | sort -V | tail -1); UNINSTALL=dist/jaxels-spot-uninstall.zip
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
unzip -q -o "$FLASH" -d "$WORK/flash"; unzip -q -o "$UNINSTALL" -d "$WORK/uninstall"
F="$WORK/flash/files"
failures=0
check() { if eval "$2"; then echo "  ok   $1"; else echo "  FAIL $1"; failures=$((failures + 1)); fi; }
run() { # $1 root, $2 installer dir, $3 zip
  JAXELS_TEST_ROOT="$1" sh "$2/META-INF/com/google/android/update-binary" 3 1 "$3" > "$1.log" 2>&1; code=$?
  [ -e "$1.first.log" ] || cp "$1.log" "$1.first.log"; return $code
}

echo "system-as-root, vendor partition, product inside system, existing key map and boot animations"
T="$WORK/sar"; S="$T/system_root/system"
mkdir -p "$S/media" "$S/product/media" "$S/etc/permissions" "$T/vendor/etc" "$T/vendor/usr/keylayout" "$T/tmp" "$T/data/app/~~x/com.jaxels.spot-1"
printf 'ro.build.version.sdk=30\nro.product.device=rook\n' > "$S/build.prop"
echo ORIGINAL-SYSTEM > "$S/media/bootanimation.zip"; echo ORIGINAL-PRODUCT > "$S/product/media/bootanimation.zip"
printf 'key 114   VOLUME_DOWN\nkey 115   VOLUME_UP\nkey 116   POWER\n' > "$T/vendor/usr/keylayout/mtk-kpd.kl"
mkdir -p "$S/app/Bluetooth"; echo SOME-OTHER-BLUETOOTH-APP > "$S/app/Bluetooth/Bluetooth.apk"
run "$T" "$WORK/flash" "$FLASH"; check "installer exits cleanly" "[ $? = 0 ]"
check "a different Bluetooth app is left alone" "grep -qx SOME-OTHER-BLUETOOTH-APP '$S/app/Bluetooth/Bluetooth.apk' && [ ! -e '$S/etc/permissions/android.hardware.bluetooth_le.xml' ] && grep -q 'different Bluetooth files' '$T.log'"
check "launcher APK in priv-app" "cmp -s '$F/JaxelsSpot.apk' '$S/priv-app/JaxelsSpot/JaxelsSpot.apk'"
check "Node runtime in priv-app lib/arm" "[ -f '$S/priv-app/JaxelsSpot/lib/arm/libjxnode.so' ] && [ \$(ls '$S/priv-app/JaxelsSpot/lib/arm' | wc -l) = \$(ls '$F/lib' | wc -l) ]"
check "privapp whitelist" "grep -q 'android.permission.INSTALL_PACKAGES' '$S/etc/permissions/privapp-permissions-com.jaxels.spot.xml'"
check "default permissions" "grep -q RECORD_AUDIO '$S/etc/default-permissions/default-permissions-com.jaxels.spot.xml'"
check "sysconfig" "grep -q allow-in-power-save '$S/etc/sysconfig/jaxels-spot.xml'"
check "system boot animation replaced" "cmp -s '$F/bootanimation.zip' '$S/media/bootanimation.zip'"
check "product boot animation replaced" "cmp -s '$F/bootanimation.zip' '$S/product/media/bootanimation.zip'"
check "mute key remapped in vendor key map" "grep -q '^key 116   F12               WAKE\$' '$T/vendor/usr/keylayout/mtk-kpd.kl'"
check "volume keys untouched" "grep -q '^key 114   VOLUME_DOWN\$' '$T/vendor/usr/keylayout/mtk-kpd.kl' && grep -q '^key 115   VOLUME_UP\$' '$T/vendor/usr/keylayout/mtk-kpd.kl'"
A="$S/addon.d/50-jaxels.sh"
check "addon.d script parses" "sh -n '$A'"
LIST=$(sed -n '/^list_files() {$/,/^}$/p' "$A"; echo list_files); LIST=$( (eval "$LIST") )
for f in priv-app/JaxelsSpot/JaxelsSpot.apk priv-app/JaxelsSpot/lib/arm/libjxnode.so media/bootanimation.zip \
         product/media/bootanimation.zip etc/permissions/privapp-permissions-com.jaxels.spot.xml etc/sysconfig/jaxels-spot.xml; do
  check "addon.d keeps $f" "echo \"\$LIST\" | grep -qx '$f'"
done
cp "$S/etc/jaxels-backup/restore.list" "$WORK/restore.before"
run "$T" "$WORK/flash" "$FLASH"; check "reflash exits cleanly" "[ $? = 0 ]"
check "reflash keeps the first backups" "cmp -s '$WORK/restore.before' '$S/etc/jaxels-backup/restore.list'"
check "reflash keeps one remap line" "[ \$(grep -c '^key 116' '$T/vendor/usr/keylayout/mtk-kpd.kl') = 1 ]"
run "$T" "$WORK/uninstall" "$UNINSTALL"; check "uninstaller exits cleanly" "[ $? = 0 ]"
check "launcher removed" "[ ! -e '$S/priv-app/JaxelsSpot' ]"
check "whitelist removed" "[ ! -e '$S/etc/permissions/privapp-permissions-com.jaxels.spot.xml' ] && [ ! -e '$S/etc/sysconfig/jaxels-spot.xml' ]"
check "original boot animations back" "grep -qx ORIGINAL-SYSTEM '$S/media/bootanimation.zip' && grep -qx ORIGINAL-PRODUCT '$S/product/media/bootanimation.zip'"
check "power key back" "grep -q '^key 116   POWER\$' '$T/vendor/usr/keylayout/mtk-kpd.kl'"
check "backup and addon.d gone" "[ ! -e '$S/etc/jaxels-backup' ] && [ ! -e '$A' ]"
check "self-installed update removed from /data" "[ ! -e '$T/data/app/~~x/com.jaxels.spot-1' ]"

if [ -n "${JAXELS_TEST_BLUETOOTH_APK:-}" ] && [ -n "${JAXELS_TEST_BLUETOOTH_VENDOR:-}" ]; then
  echo "the Spot's real Bluetooth app and vendor library"
  P="$F/bluetooth.patch"; V="$F/bluetooth-vendor.patch"
  tree() { # $1 = name: a fresh rook system with the real Bluetooth files
    T="$WORK/$1"; S="$T/system"
    mkdir -p "$S/etc/permissions" "$S/app/Bluetooth" "$S/vendor/etc" "$S/vendor/lib" "$T/tmp" "$T/bin"
    printf 'ro.build.version.sdk=30\nro.product.device=rook\n' > "$S/build.prop"
    cp "$JAXELS_TEST_BLUETOOTH_APK" "$S/app/Bluetooth/Bluetooth.apk"; cp "$JAXELS_TEST_BLUETOOTH_VENDOR" "$S/vendor/lib/libbt-vendor.so"
  }
  sum() { sha256sum "$S/app/Bluetooth/Bluetooth.apk" | cut -d' ' -f1; }
  vsum() { sha256sum "$S/vendor/lib/libbt-vendor.so" | cut -d' ' -f1; }
  patched="[ \"\$(sum)\" = \"\$(sed -n 's/^to //p' '$P')\" ] && [ \"\$(vsum)\" = \"\$(sed -n 's/^to //p' '$V')\" ]"
  originals="cmp -s '$JAXELS_TEST_BLUETOOTH_APK' \"\$S/app/Bluetooth/Bluetooth.apk\" && cmp -s '$JAXELS_TEST_BLUETOOTH_VENDOR' \"\$S/vendor/lib/libbt-vendor.so\""
  tree bt
  check "starts as the original files" "[ \"\$(sum)\" = \"\$(sed -n 's/^from //p' '$P')\" ] && [ \"\$(vsum)\" = \"\$(sed -n 's/^from //p' '$V')\" ]"
  run "$T" "$WORK/flash" "$FLASH"; check "installer exits cleanly" "[ $? = 0 ]"
  check "Bluetooth app and vendor library (sleep mode off) patched" "$patched"
  check "bluetooth_le feature declared" "grep -q 'android.hardware.bluetooth_le' '$S/etc/permissions/android.hardware.bluetooth_le.xml'"
  check "no copy left in /tmp" "[ ! -e '$T/tmp/jaxels' ]"
  LIST=$(sed -n '/^list_files() {$/,/^}$/p' "$S/addon.d/50-jaxels.sh"; echo list_files); LIST=$( (eval "$LIST") )
  check "addon.d keeps neither the feature nor the patched files" "! echo \"\$LIST\" | grep -q -i bluetooth"
  run "$T" "$WORK/flash" "$FLASH"; check "reflash exits cleanly" "[ $? = 0 ]"
  check "reflash keeps them patched once" "$patched"
  run "$T" "$WORK/uninstall" "$UNINSTALL"; check "uninstaller exits cleanly" "[ $? = 0 ]"
  check "original files back" "$originals"
  check "feature removed" "[ ! -e '$S/etc/permissions/android.hardware.bluetooth_le.xml' ]"

  echo "  an earlier flash with only the app patch (this Spot after the first try)"
  tree bt1
  ( cd "$S" && sed -n 's/^at //p' "$P" | while read -r off old new; do printf "$new" | dd bs=1 seek="$off" 1<>app/Bluetooth/Bluetooth.apk 2>/dev/null; done )
  mkdir -p "$S/etc/jaxels-backup"; grep -v '^path ' "$P" > "$S/etc/jaxels-backup/bluetooth.patch"
  echo SYS:etc/permissions/android.hardware.bluetooth_le.xml > "$S/etc/jaxels-backup/remove.list"; echo FEATURE > "$S/etc/permissions/android.hardware.bluetooth_le.xml"
  check "starts with only the app patched" "[ \"\$(sum)\" = \"\$(sed -n 's/^to //p' '$P')\" ] && cmp -s '$JAXELS_TEST_BLUETOOTH_VENDOR' '$S/vendor/lib/libbt-vendor.so'"
  run "$T" "$WORK/flash" "$FLASH"; check "installer exits cleanly" "[ $? = 0 ]"
  check "both patched now" "$patched"
  run "$T" "$WORK/uninstall" "$UNINSTALL"; check "uninstaller puts both back" "$originals"

  echo "  a broken write is rolled back"
  tree bt2
  printf '#!/bin/sh\necho CORRUPT\n' > "$T/bin/dd"; chmod +x "$T/bin/dd"
  PATH="$T/bin:$PATH" run "$T" "$WORK/flash" "$FLASH"; check "installer exits cleanly" "[ $? = 0 ]"
  check "both files untouched after a failed write" "$originals"
  check "no feature without the patches" "[ ! -e '$S/etc/permissions/android.hardware.bluetooth_le.xml' ] && grep -q 'did not check out' '$T.log'"

  echo "  a vendor library from another build"
  tree bt3; echo OTHER-BUILD >> "$S/vendor/lib/libbt-vendor.so"
  run "$T" "$WORK/flash" "$FLASH"; check "installer exits cleanly" "[ $? = 0 ]"
  check "the app is left alone too" "cmp -s '$JAXELS_TEST_BLUETOOTH_APK' '$S/app/Bluetooth/Bluetooth.apk' && [ ! -e '$S/etc/permissions/android.hardware.bluetooth_le.xml' ] && grep -q 'different Bluetooth files' '$T.log'"
fi

echo "plain /system, no vendor partition, no key map, no boot animation"
T="$WORK/plain"; S="$T/system"
mkdir -p "$S/etc" "$T/tmp"; printf 'ro.build.version.sdk=30\nro.product.device=rook\n' > "$S/build.prop"
run "$T" "$WORK/flash" "$FLASH"; check "installer exits cleanly" "[ $? = 0 ]"
check "boot animation added to system" "cmp -s '$F/bootanimation.zip' '$S/media/bootanimation.zip'"
check "key map added to system" "cmp -s '$F/mtk-kpd.kl' '$S/usr/keylayout/mtk-kpd.kl'"
run "$T" "$WORK/uninstall" "$UNINSTALL"; check "uninstaller exits cleanly" "[ $? = 0 ]"
check "added files removed" "[ ! -e '$S/media/bootanimation.zip' ] && [ ! -e '$S/usr/keylayout/mtk-kpd.kl' ] && [ ! -e '$S/priv-app/JaxelsSpot' ]"

echo "wrong Android version"
T="$WORK/old"; S="$T/system"
mkdir -p "$S/etc" "$T/tmp"; printf 'ro.build.version.sdk=29\n' > "$S/build.prop"
run "$T" "$WORK/flash" "$FLASH"; code=$?
check "installer refuses" "[ $code != 0 ] && grep -q 'needs LineageOS 18.1' '$T.log'"
check "nothing written" "[ ! -e '$S/priv-app' ] && [ ! -e '$S/etc/jaxels-backup' ]"

echo "installer output (system-as-root run):"; sed -n "s/^ui_print //p" "$WORK/sar.first.log" | sed '/^$/d' | head -20
[ "$failures" = 0 ] && echo "all installer checks passed" || { echo "$failures installer checks failed"; exit 1; }
