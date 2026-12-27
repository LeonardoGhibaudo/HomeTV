#!/bin/bash
IP="192.168.1.148"
USER="poro"
FILE="$1"

scp "$FILE" "${USER}@${IP}:/home/${USER}/launcher.AppImage.new" && \
ssh "${USER}@${IP}" "mv /home/${USER}/launcher.AppImage.new /home/${USER}/launcher.AppImage && chmod +x /home/${USER}/launcher.AppImage && pkill -f launcher.AppImage || true" && \
ssh "${USER}@${IP}" "DISPLAY=:0 nohup /home/${USER}/launcher.AppImage >/dev/null 2>&1 &"