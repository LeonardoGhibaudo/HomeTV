#!/usr/bin/env bash
set -euo pipefail

# HomeTV Local Verification Suite (macOS / Linux)
# Strictly local — never connects to or modifies 192.168.1.148.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
EXPECTED_UPDATE_TV_SHA256="98c1ea842ca6087dcb8764a1a16946b648305fb5382f2eda38cea8b82fc6b763"

SCREENSHOT_DIR=""
SKIP_UI=0

usage() {
  cat <<'EOF'
Usage: scripts/verify-local.sh [options]

Options:
  --screenshot-dir <dir>   Directory for 1920x1080 headless UI screenshots
  --skip-ui                Skip headless Chrome 1920x1080 UI verification
  -h, --help               Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --screenshot-dir)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --screenshot-dir requires a path argument" >&2
        exit 2
      fi
      SCREENSHOT_DIR="$2"
      shift 2
      ;;
    --skip-ui)
      SKIP_UI=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

log_step() {
  printf '\n==> %s\n' "$1"
}

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

compute_sha256() {
  local file="$1"
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  elif command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  else
    fail "Neither shasum nor sha256sum is available to verify update_tv.sh"
  fi
}

log_step "1. Verifying update_tv.sh integrity (SHA-256)"
UPDATE_TV_PATH="${REPO_ROOT}/update_tv.sh"
[[ -f "$UPDATE_TV_PATH" ]] || fail "Missing ${UPDATE_TV_PATH}"
ACTUAL_SHA256="$(compute_sha256 "$UPDATE_TV_PATH")"
if [[ "$ACTUAL_SHA256" != "$EXPECTED_UPDATE_TV_SHA256" ]]; then
  fail "update_tv.sh SHA-256 mismatch! expected=${EXPECTED_UPDATE_TV_SHA256} actual=${ACTUAL_SHA256}"
fi
echo "OK: update_tv.sh SHA-256 matches ${EXPECTED_UPDATE_TV_SHA256}"

log_step "2. Validating M1 Openbox XML & Debian/Watchdog shell scripts"
OPENBOX_XML="${REPO_ROOT}/scripts/openbox-rc.template.xml"
WATCHDOG_SH="${REPO_ROOT}/scripts/hometv-watchdog.sh"
SETUP_DEBIAN_SH="${REPO_ROOT}/scripts/setup-debian.sh"

for req_file in "$OPENBOX_XML" "$WATCHDOG_SH" "$SETUP_DEBIAN_SH"; do
  [[ -f "$req_file" ]] || fail "Required M1 artifact missing: ${req_file}"
done

command -v xmllint >/dev/null 2>&1 || fail "xmllint not found in PATH"
xmllint --noout "$OPENBOX_XML"
echo "OK: xmllint --noout ${OPENBOX_XML}"

sh -n "$WATCHDOG_SH"
echo "OK: sh -n ${WATCHDOG_SH}"

bash -n "$SETUP_DEBIAN_SH"
echo "OK: bash -n ${SETUP_DEBIAN_SH}"

bash "$SETUP_DEBIAN_SH" --dry-run
echo "OK: bash ${SETUP_DEBIAN_SH} --dry-run"

TMP_SETUP_DIR="$(mktemp -d)"
cleanup_tmp_setup() {
  if [[ -n "${TMP_SETUP_DIR:-}" && -d "${TMP_SETUP_DIR}" ]]; then
    rm -rf "$TMP_SETUP_DIR"
  fi
}
trap cleanup_tmp_setup EXIT

TMP_SETUP_BIN="${TMP_SETUP_DIR}/bin"
TMP_SETUP_HOME="${TMP_SETUP_DIR}/home"
mkdir -p "$TMP_SETUP_BIN" "$TMP_SETUP_HOME"

cat > "${TMP_SETUP_BIN}/apt-get" <<'EOF'
#!/usr/bin/env sh
exit 0
EOF
cat > "${TMP_SETUP_BIN}/sudo" <<'EOF'
#!/usr/bin/env sh
exit 0
EOF
cat > "${TMP_SETUP_BIN}/getent" <<'EOF'
#!/usr/bin/env sh
exit 1
EOF
cat > "${TMP_SETUP_BIN}/id" <<'EOF'
#!/usr/bin/env sh
if [ "${1:-}" = "-u" ]; then
  printf '1000\n'
  exit 0
fi
exit 1
EOF
chmod 0755 "${TMP_SETUP_BIN}/apt-get" "${TMP_SETUP_BIN}/sudo" "${TMP_SETUP_BIN}/getent" "${TMP_SETUP_BIN}/id"

HOME="$TMP_SETUP_HOME" USER="hometvtest" SUDO_USER="" PATH="${TMP_SETUP_BIN}:${PATH}" \
  bash "$SETUP_DEBIAN_SH" --user hometvtest --appimage /opt/hometv/launcher.AppImage >/dev/null

GENERATED_WD="${TMP_SETUP_HOME}/.config/hometv/hometv-watchdog.sh"
[[ -f "$GENERATED_WD" ]] || fail "setup-debian.sh did not generate ${GENERATED_WD}"

sh -n "$GENERATED_WD" || fail "Generated hometv-watchdog.sh failed sh -n"

TARGET_LINE="$(grep -E '^TARGET=' "$GENERATED_WD" || true)"
[[ -n "$TARGET_LINE" ]] || fail "Generated hometv-watchdog.sh is missing TARGET= line"
if [[ "$TARGET_LINE" == *'\'* || "$TARGET_LINE" == *'\{'* || "$TARGET_LINE" == *'\}'* ]]; then
  fail "Generated hometv-watchdog.sh contains escaped braces/backslash in TARGET=: ${TARGET_LINE}"
fi

RESOLVED_TARGET="$(env -u HOMETV_APPIMAGE_PATH sh -c "${TARGET_LINE}; printf '%s' \"\$TARGET\"" 2>/dev/null || true)"
if [[ "$RESOLVED_TARGET" != "/opt/hometv/launcher.AppImage" ]]; then
  fail "Generated hometv-watchdog.sh TARGET= resolved to '${RESOLVED_TARGET}' instead of '/opt/hometv/launcher.AppImage' (line: ${TARGET_LINE})"
fi
echo "OK: setup-debian.sh generates valid hometv-watchdog.sh (TARGET resolves to /opt/hometv/launcher.AppImage)"
cleanup_tmp_setup

log_step "3. Running Rust unit & integration tests (cargo test)"
cargo test --manifest-path "${REPO_ROOT}/src-tauri/Cargo.toml"

log_step "4. Building production frontend bundle (npm run build)"
npm --prefix "$REPO_ROOT" run build

if [[ "$SKIP_UI" -eq 0 ]]; then
  log_step "5. Running Headless Chrome 1920x1080 UI & Perf Verification"
  UI_RUNNER="${REPO_ROOT}/scripts/verify-ui-1080p.mjs"
  [[ -f "$UI_RUNNER" ]] || fail "Missing ${UI_RUNNER}"
  if [[ -n "$SCREENSHOT_DIR" ]]; then
    node "$UI_RUNNER" --screenshot-dir "$SCREENSHOT_DIR"
  else
    node "$UI_RUNNER"
  fi
fi

log_step "ALL LOCAL VERIFICATION CHECKS PASSED"
