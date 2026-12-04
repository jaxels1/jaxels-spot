#!/sbin/sh
#
# ADDOND_VERSION=2
#
# /system/addon.d/50-jaxels.sh
# Keeps jaxels (launcher, permissions, boot animation, button map) in place across LineageOS updates.
# The jaxels installer fills in the file list below with what it installed.
#

. /tmp/backuptool.functions

list_files() {
  : # the installer puts the list of installed files here
}

case "$1" in
  backup)
    list_files | while read FILE DUMMY; do
      backup_file $S/"$FILE"
    done
  ;;
  restore)
    list_files | while read FILE REPLACEMENT; do
      R=""
      [ -n "$REPLACEMENT" ] && R="$S/$REPLACEMENT"
      [ -f "$C/$S/$FILE" ] && restore_file $S/"$FILE" "$R"
    done
  ;;
  pre-backup|post-backup|pre-restore|post-restore)
  ;;
esac
