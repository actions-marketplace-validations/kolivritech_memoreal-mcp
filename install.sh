#!/bin/bash
set -e

MEMOREAL_DIR="${MEMOREAL_DIR:-$HOME/.memoreal}"
MEMORIA_DIR="${MEMORIA_DIR:-$HOME/.memoria}"
BIN_DIR="$MEMOREAL_DIR/bin"
CONFIG_ENV="$MEMOREAL_DIR/config.env"
LEGACY_CONFIG_ENV="$MEMORIA_DIR/config.env"
SETTINGS_JSON="$HOME/.claude/settings.json"
COMMANDS_DIR="$HOME/.claude/commands"
OPENCODE_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
OPENCODE_JSON="$OPENCODE_DIR/opencode.json"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

LOCAL_FLAG=0
CLOUD_FLAG=0
for arg in "$@"; do
  case "$arg" in
    --local)
      LOCAL_FLAG=1
      ;;
    --cloud)
      CLOUD_FLAG=1
      ;;
  esac
done

is_placeholder_key() {
  local lower
  lower="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  case "$lower" in
    ""|mem_dev_your_key_here*|mem_dev_...*|your_api_key*|todo*|xxx*|replace_with_your_key*)
      return 0
      ;;
  esac
  if printf '%s' "$lower" | grep -Eq '^<[a-z0-9_.-]+>$'; then
    return 0
  fi
  return 1
}

has_jq() {
  [ "${MEMOREAL_NO_JQ:-0}" != "1" ] && [ "${MEMORIA_NO_JQ:-0}" != "1" ] && type jq >/dev/null 2>&1
}

# Preserve existing API key from ~/.memoreal/config.env or ~/.memoria/config.env
EXISTING_API_KEY=""
EXISTING_API_URL=""
EXISTING_URL=""
EXISTING_LOCAL_ONLY=""
for cfg in "$CONFIG_ENV" "$LEGACY_CONFIG_ENV"; do
  if [ -f "$cfg" ]; then
    if [ -z "$EXISTING_API_KEY" ]; then
      EXISTING_API_KEY="$(grep -E '^(MEMOREAL_API_KEY|MEMORIA_API_KEY|MEMOREAL_KEY|MEMORIA_KEY)=' "$cfg" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true)"
      if is_placeholder_key "$EXISTING_API_KEY"; then
        EXISTING_API_KEY=""
      fi
    fi
    if [ -z "$EXISTING_API_URL" ]; then
      EXISTING_API_URL="$(grep -E '^(MEMOREAL_API_URL|MEMORIA_API_URL)=' "$cfg" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true)"
      if [ -z "$EXISTING_API_URL" ]; then
        EXISTING_API_URL="$(grep -E '^(MEMOREAL_URL|MEMORIA_URL)=' "$cfg" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true)"
      fi
    fi
    if [ -z "$EXISTING_URL" ]; then
      EXISTING_URL="$(grep -E '^(MEMOREAL_URL|MEMORIA_URL)=' "$cfg" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true)"
    fi
    if [ -z "$EXISTING_LOCAL_ONLY" ]; then
      EXISTING_LOCAL_ONLY="$(grep -E '^(MEMOREAL_LOCAL_ONLY|MEMORIA_LOCAL_ONLY)=' "$cfg" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true)"
    fi
  fi
done

ENV_MEMOREAL_URL="${MEMOREAL_URL:-${MEMORIA_URL:-}}"
ENV_MEMOREAL_API_URL="${MEMOREAL_API_URL:-${MEMORIA_API_URL:-}}"

ENV_MEMOREAL_LO="$(printf '%s' "${MEMOREAL_LOCAL_ONLY:-}" | tr '[:upper:]' '[:lower:]')"
ENV_MEMORIA_LO="$(printf '%s' "${MEMORIA_LOCAL_ONLY:-}" | tr '[:upper:]' '[:lower:]')"
NORM_EXISTING_LO="$(printf '%s' "${EXISTING_LOCAL_ONLY:-}" | tr '[:upper:]' '[:lower:]')"

LOCAL_ONLY_MODE="0"
if [ "$CLOUD_FLAG" = "1" ] || [ "$ENV_MEMOREAL_LO" = "0" ] || [ "$ENV_MEMOREAL_LO" = "false" ] || [ "$ENV_MEMORIA_LO" = "0" ] || [ "$ENV_MEMORIA_LO" = "false" ]; then
  LOCAL_ONLY_MODE="0"
elif [ "$LOCAL_FLAG" = "1" ] || [ "$ENV_MEMOREAL_LO" = "1" ] || [ "$ENV_MEMOREAL_LO" = "true" ] || [ "$ENV_MEMORIA_LO" = "1" ] || [ "$ENV_MEMORIA_LO" = "true" ] || [ "$NORM_EXISTING_LO" = "1" ] || [ "$NORM_EXISTING_LO" = "true" ]; then
  LOCAL_ONLY_MODE="1"
fi

# Memoreal Cloud MCP and HTTP API endpoints:
MEMOREAL_URL="${MEMOREAL_URL:-${MEMORIA_URL:-https://memoreal.kolivri.com/v1/mcp}}"
DEFAULT_API_URL="${MEMOREAL_URL%/}"
DEFAULT_API_URL="${DEFAULT_API_URL%/v1/mcp}"
DEFAULT_API_URL="${DEFAULT_API_URL%/mcp}"
DEFAULT_API_URL="${DEFAULT_API_URL%/}"
MEMOREAL_API_URL="${MEMOREAL_API_URL:-${MEMORIA_API_URL:-${EXISTING_API_URL:-$DEFAULT_API_URL}}}"
MEMOREAL_API_KEY="${MEMOREAL_API_KEY:-${MEMORIA_API_KEY:-${MEMOREAL_KEY:-${MEMORIA_KEY:-$EXISTING_API_KEY}}}}"

is_local_url() {
  case "$1" in
    http://localhost*|http://127.0.0.1*) return 0 ;;
    *) return 1 ;;
  esac
}

strip_api_url_suffix() {
  local u="$1"
  u="${u%/}"
  u="${u%/v1/mcp}"
  u="${u%/mcp}"
  u="${u%/}"
  printf '%s' "$u"
}

if [ "$LOCAL_ONLY_MODE" = "1" ]; then
  if [ -n "$ENV_MEMOREAL_API_URL" ]; then
    MEMOREAL_API_URL="$(strip_api_url_suffix "$ENV_MEMOREAL_API_URL")"
    MEMOREAL_URL="${ENV_MEMOREAL_URL:-$MEMOREAL_API_URL/v1/mcp}"
  elif [ -n "$ENV_MEMOREAL_URL" ]; then
    MEMOREAL_URL="$ENV_MEMOREAL_URL"
    MEMOREAL_API_URL="$(strip_api_url_suffix "$MEMOREAL_URL")"
  elif [ -n "$EXISTING_URL" ] && is_local_url "$EXISTING_URL"; then
    MEMOREAL_URL="$EXISTING_URL"
    if [ -n "$EXISTING_API_URL" ] && is_local_url "$EXISTING_API_URL"; then
      MEMOREAL_API_URL="$(strip_api_url_suffix "$EXISTING_API_URL")"
    else
      MEMOREAL_API_URL="$(strip_api_url_suffix "$MEMOREAL_URL")"
    fi
  elif [ -n "$EXISTING_API_URL" ] && is_local_url "$EXISTING_API_URL"; then
    MEMOREAL_API_URL="$(strip_api_url_suffix "$EXISTING_API_URL")"
    MEMOREAL_URL="$MEMOREAL_API_URL/v1/mcp"
  else
    MEMOREAL_URL="http://127.0.0.1:3000/v1/mcp"
    MEMOREAL_API_URL="http://127.0.0.1:3000"
  fi
fi

# Validate URLs (require HTTPS for all remote hosts; allow HTTP only on local loopback for tests)
validate_url() {
  case "$1" in
    https://*[!A-Za-z0-9._:/-]*) return 1 ;;
    https://?*) return 0 ;;
    http://localhost*|http://127.0.0.1*) return 0 ;;
    *) return 1 ;;
  esac
}

if ! validate_url "$MEMOREAL_URL" || ! validate_url "$MEMOREAL_API_URL"; then
  echo "Error: MEMOREAL_URL and MEMOREAL_API_URL must use https:// (or http://localhost for local tests)." >&2
  exit 1
fi

if [ -n "$MEMOREAL_API_KEY" ]; then
  if printf '%s' "$MEMOREAL_API_KEY" | grep -Eq '[;&|`$()]'; then
    echo "Error: Invalid MEMOREAL_KEY format (only alphanumeric, '_', '.', '-' allowed)." >&2
    exit 1
  fi
  if is_placeholder_key "$MEMOREAL_API_KEY"; then
    MEMOREAL_API_KEY=""
  fi
  if [ -n "$MEMOREAL_API_KEY" ] && ! printf '%s' "$MEMOREAL_API_KEY" | grep -Eq '^[A-Za-z0-9_.-]+$'; then
    echo "Error: Invalid MEMOREAL_KEY format (only alphanumeric, '_', '.', '-' allowed)." >&2
    exit 1
  fi
fi

# Interactive 3-Option TTY Setup Wizard
if [ "$LOCAL_ONLY_MODE" != "1" ] && [ -t 0 ] && [ -t 1 ] && [ "${MEMOREAL_NONINTERACTIVE:-0}" != "1" ] && [ "${MEMORIA_NONINTERACTIVE:-0}" != "1" ] && [ -z "$MEMOREAL_API_KEY" ]; then
  echo ""
  echo "Memoreal Cloud Authentication"
  echo "----------------------------"
  echo "No API key configured. Choose an authentication method:"
  echo "  1) Connect via browser (recommended — 1-click device pairing)"
  echo "  2) Paste existing API key"
  echo "  3) Skip for now (configure later with /memoreal-connect)"
  echo ""
  printf "Select [1-3] (default: 1): "
  read -r AUTH_CHOICE || AUTH_CHOICE=""
  AUTH_CHOICE="${AUTH_CHOICE:-1}"

  case "$AUTH_CHOICE" in
    1)
      echo ""
      echo "Initiating device pairing with $MEMOREAL_API_URL..."
      CURL_FLAGS=(--connect-timeout 10 -m 30)
      case "$MEMOREAL_API_URL" in
        https://*)
          CURL_FLAGS=(--proto =https --tlsv1.2 --connect-timeout 10 -m 30)
          ;;
      esac

      START_RESP=""
      if command -v curl >/dev/null 2>&1; then
        START_RESP="$(curl -sS "${CURL_FLAGS[@]}" -X POST "$MEMOREAL_API_URL/v1/auth/device/start" \
          -H "Content-Type: application/json" \
          -d '{"client_name":"install.sh"}' 2>/dev/null || true)"
      fi

      DEVICE_INFO=""
      if [ -n "$START_RESP" ]; then
        if command -v node >/dev/null 2>&1; then
          DEVICE_INFO="$(node -e '
            try {
              const d = JSON.parse(process.argv[1]);
              if (d.device_code) {
                console.log([d.device_code, d.user_code || "", d.verification_uri_complete || d.verification_uri || "", d.interval || 5, d.expires_in || 300].join("\t"));
              }
            } catch(e) {}
          ' "$START_RESP" 2>/dev/null || true)"
        elif has_jq; then
          DEVICE_INFO="$(printf '%s' "$START_RESP" | jq -r '[.device_code, (.user_code // ""), (.verification_uri_complete // .verification_uri // ""), (.interval // 5), (.expires_in // 300)] | @tsv' 2>/dev/null || true)"
        fi
      fi

      if [ -n "$DEVICE_INFO" ]; then
        DEV_CODE="$(printf '%s' "$DEVICE_INFO" | cut -f1)"
        DEV_USER_CODE="$(printf '%s' "$DEVICE_INFO" | cut -f2)"
        DEV_URI="$(printf '%s' "$DEVICE_INFO" | cut -f3)"
        DEV_INTERVAL="$(printf '%s' "$DEVICE_INFO" | cut -f4)"
        DEV_EXPIRES="$(printf '%s' "$DEVICE_INFO" | cut -f5)"
        DEV_INTERVAL="${DEV_INTERVAL:-5}"
        DEV_EXPIRES="${DEV_EXPIRES:-300}"

        if [ -z "$DEV_CODE" ] || ! printf '%s' "$DEV_CODE" | grep -Eq '^[A-Za-z0-9_.-]+$'; then
          echo "  Invalid device authorization response. Skipping browser flow."
        else
          echo ""
          if [ -n "$DEV_USER_CODE" ]; then
            echo "  One-time code:  $DEV_USER_CODE"
          fi
          echo "  Authorize at:   $DEV_URI"
          echo ""

          if [ "${MEMOREAL_SKIP_BROWSER_OPEN:-0}" != "1" ] && [ "${MEMORIA_SKIP_BROWSER_OPEN:-0}" != "1" ]; then
            if printf '%s' "$DEV_URI" | grep -Eq '^(https://|http://localhost|http://127\.0\.0\.1)' && ! printf '%s' "$DEV_URI" | grep -Eq '[[:space:];&|`$()<>]'; then
              if [ "$(uname -s 2>/dev/null)" = "Darwin" ]; then
                open "$DEV_URI" 2>/dev/null || true
              elif command -v xdg-open >/dev/null 2>&1; then
                xdg-open "$DEV_URI" 2>/dev/null || true
              elif command -v rundll32.exe >/dev/null 2>&1; then
                rundll32.exe url.dll,FileProtocolHandler "$DEV_URI" 2>/dev/null || true
              fi
            fi
          fi

          echo "Waiting for authorization in browser (Ctrl+C to skip)..."
          ELAPSED=0
          while [ "$ELAPSED" -lt "$DEV_EXPIRES" ]; do
            sleep "$DEV_INTERVAL"
            ELAPSED=$((ELAPSED + DEV_INTERVAL))
            POLL_RESP="$(curl -sS "${CURL_FLAGS[@]}" -X POST "$MEMOREAL_API_URL/v1/auth/device/poll" \
              -H "Content-Type: application/json" \
              -d "{\"device_code\":\"$DEV_CODE\"}" 2>/dev/null || true)"

            POLL_KEY=""
            POLL_STATUS=""
            if [ -n "$POLL_RESP" ]; then
              if command -v node >/dev/null 2>&1; then
                POLL_KEY="$(node -e '
                  try {
                    const d = JSON.parse(process.argv[1]);
                    console.log(d.api_key || d.token || "");
                  } catch(e) {}
                ' "$POLL_RESP" 2>/dev/null || true)"
                POLL_STATUS="$(node -e '
                  try {
                    const d = JSON.parse(process.argv[1]);
                    console.log(d.error || d.status || "");
                  } catch(e) {}
                ' "$POLL_RESP" 2>/dev/null || true)"
              elif has_jq; then
                POLL_KEY="$(printf '%s' "$POLL_RESP" | jq -r '(.api_key // .token // empty)' 2>/dev/null || true)"
                POLL_STATUS="$(printf '%s' "$POLL_RESP" | jq -r '(.error // .status // empty)' 2>/dev/null || true)"
              fi
            fi

            POLL_STATUS_LOWER="$(printf '%s' "$POLL_STATUS" | tr '[:upper:]' '[:lower:]')"
            case "$POLL_STATUS_LOWER" in
              denied|expired|access_denied|expired_token)
                echo "  Device authorization $POLL_STATUS. Skipping."
                break
                ;;
            esac

            if [ -n "$POLL_KEY" ]; then
              if printf '%s' "$POLL_KEY" | grep -Eq '^[A-Za-z0-9_.-]+$' && ! is_placeholder_key "$POLL_KEY"; then
                MEMOREAL_API_KEY="$POLL_KEY"
                MEMORIA_API_KEY="$POLL_KEY"
                echo "  Successfully authorized via browser!"
                break
              fi
            fi
          done
        fi
      else
        echo "  Could not reach authorization endpoint. Skipping browser flow."
      fi
      ;;
    2)
      echo ""
      printf "Paste your API key (input hidden): "
      stty -echo 2>/dev/null || true
      read -r -s PASTED_KEY || PASTED_KEY=""
      stty echo 2>/dev/null || true
      printf "\n"
      PASTED_KEY="$(printf '%s' "$PASTED_KEY" | tr -d '\r\n ')"
      if [ -z "$PASTED_KEY" ]; then
        echo "Error: Invalid MEMOREAL_KEY format (only alphanumeric, '_', '.', '-' allowed)." >&2
        exit 1
      fi
      if printf '%s' "$PASTED_KEY" | grep -Eq '[;&|`$()]'; then
        echo "Error: Invalid MEMOREAL_KEY format (only alphanumeric, '_', '.', '-' allowed)." >&2
        exit 1
      fi
      if is_placeholder_key "$PASTED_KEY"; then
        echo "Error: Placeholder key detected. Please provide a valid API key." >&2
        exit 1
      fi
      if ! printf '%s' "$PASTED_KEY" | grep -Eq '^[A-Za-z0-9_.-]+$'; then
        echo "Error: Invalid MEMOREAL_KEY format (only alphanumeric, '_', '.', '-' allowed)." >&2
        exit 1
      fi
      MEMOREAL_API_KEY="$PASTED_KEY"
      MEMORIA_API_KEY="$PASTED_KEY"
      echo "API key set."
      ;;
    3|*)
      echo ""
      echo "Skipping authentication. You can run /memoreal-connect later."
      ;;
  esac
fi

MEMORIA_URL="$MEMOREAL_URL"
MEMORIA_API_URL="$MEMOREAL_API_URL"
MEMORIA_API_KEY="$MEMOREAL_API_KEY"

echo "Memoreal - Claude Code & OpenCode Cloud Plugin"
echo "=============================================="
echo ""
if [ "$LOCAL_ONLY_MODE" = "1" ]; then
  echo "Local API:  $MEMOREAL_API_URL (Local-Only Engine Mode)"
  echo "Local MCP:  $MEMOREAL_URL"
else
  echo "Cloud API:  $MEMOREAL_API_URL"
  echo "Cloud MCP:  $MEMOREAL_URL"
fi
if [ -n "$MEMOREAL_API_KEY" ]; then
  echo "API Key:    (configured — saved to config.env, mode 0600)"
elif [ "$LOCAL_ONLY_MODE" = "1" ]; then
  echo "API Key:    (not required in Local-Only Engine Mode)"
else
  echo "API Key:    (not set — In-Chat Setup Wizard will run in Claude Code / OpenCode)"
fi
echo ""

umask 077
mkdir -p "$MEMOREAL_DIR" "$BIN_DIR"
chmod 700 "$MEMOREAL_DIR" "$BIN_DIR" 2>/dev/null || true

# Maintain ~/.memoria symlink / directory for backward compatibility
if [ ! -e "$MEMORIA_DIR" ]; then
  ln -s "$MEMOREAL_DIR" "$MEMORIA_DIR" 2>/dev/null || mkdir -p "$MEMORIA_DIR"
fi
if [ -d "$MEMORIA_DIR" ] && [ ! -L "$MEMORIA_DIR" ]; then
  chmod 700 "$MEMORIA_DIR" 2>/dev/null || true
  mkdir -p "$MEMORIA_DIR/bin" 2>/dev/null || true
  chmod 700 "$MEMORIA_DIR/bin" 2>/dev/null || true
fi

# --- Persist cloud configuration for SessionStart hooks and slash commands ---
printf 'MEMOREAL_URL="%s"\nMEMOREAL_API_URL="%s"\nMEMOREAL_API_KEY="%s"\nMEMORIA_URL="%s"\nMEMORIA_API_URL="%s"\nMEMORIA_API_KEY="%s"\n' \
  "$MEMOREAL_URL" "$MEMOREAL_API_URL" "$MEMOREAL_API_KEY" \
  "$MEMORIA_URL" "$MEMORIA_API_URL" "$MEMORIA_API_KEY" > "$CONFIG_ENV"
if [ "$LOCAL_ONLY_MODE" = "1" ]; then
  printf 'MEMOREAL_LOCAL_ONLY="1"\nMEMORIA_LOCAL_ONLY="1"\n' >> "$CONFIG_ENV"
fi
chmod 600 "$CONFIG_ENV" 2>/dev/null || true
if [ ! -L "$LEGACY_CONFIG_ENV" ] && [ "$LEGACY_CONFIG_ENV" != "$CONFIG_ENV" ]; then
  mkdir -p "$MEMORIA_DIR" 2>/dev/null || true
  chmod 700 "$MEMORIA_DIR" 2>/dev/null || true
  cp "$CONFIG_ENV" "$LEGACY_CONFIG_ENV" 2>/dev/null || true
  chmod 600 "$LEGACY_CONFIG_ENV" 2>/dev/null || true
fi
echo "Saved cloud config to $CONFIG_ENV (mode 0600)"

# Clean up deprecated binary
if [ -f "$BIN_DIR/memoria-mcp" ]; then
  rm -f "$BIN_DIR/memoria-mcp"
  echo "  Removed deprecated memoria-mcp"
fi
if [ -f "$BIN_DIR/memoreal-mcp" ]; then
  rm -f "$BIN_DIR/memoreal-mcp"
fi

# --- Install memoreal-ns, memoria-ns, and hook helpers ---
if [ -f "$SCRIPT_DIR/bin/memoreal-ns" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-ns" "$BIN_DIR/memoreal-ns"
  chmod +x "$BIN_DIR/memoreal-ns"
fi
if [ -f "$SCRIPT_DIR/bin/memoria-ns" ]; then
  cp "$SCRIPT_DIR/bin/memoria-ns" "$BIN_DIR/memoria-ns"
  chmod +x "$BIN_DIR/memoria-ns"
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-ns.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-ns.mjs" "$BIN_DIR/memoreal-ns.mjs"
  chmod +x "$BIN_DIR/memoreal-ns.mjs" 2>/dev/null || true
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-sync.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-sync.mjs" "$BIN_DIR/memoreal-sync.mjs"
  chmod +x "$BIN_DIR/memoreal-sync.mjs" 2>/dev/null || true
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-sync-contract.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-sync-contract.mjs" "$BIN_DIR/memoreal-sync-contract.mjs"
  chmod +x "$BIN_DIR/memoreal-sync-contract.mjs" 2>/dev/null || true
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-ns.cmd" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-ns.cmd" "$BIN_DIR/memoreal-ns.cmd"
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-hook.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-hook.mjs" "$BIN_DIR/memoreal-hook.mjs"
  chmod +x "$BIN_DIR/memoreal-hook.mjs" 2>/dev/null || true
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-connect-helper.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-connect-helper.mjs" "$BIN_DIR/memoreal-connect-helper.mjs"
  chmod +x "$BIN_DIR/memoreal-connect-helper.mjs" 2>/dev/null || true
fi

# Also maintain $MEMORIA_DIR/bin if separate directory
if [ ! -L "$MEMORIA_DIR" ] && [ "$MEMORIA_DIR/bin" != "$BIN_DIR" ]; then
  mkdir -p "$MEMORIA_DIR/bin"
  chmod 700 "$MEMORIA_DIR/bin" 2>/dev/null || true
  for f in memoreal-ns memoria-ns memoreal-ns.mjs memoreal-ns.cmd memoreal-hook.mjs memoreal-connect-helper.mjs memoreal-sync-contract.mjs; do
    if [ -f "$SCRIPT_DIR/bin/$f" ]; then
      cp "$SCRIPT_DIR/bin/$f" "$MEMORIA_DIR/bin/$f"
      if [ "${f%.cmd}" = "$f" ]; then
        chmod +x "$MEMORIA_DIR/bin/$f" 2>/dev/null || true
      fi
    fi
  done
fi

mkdir -p "$OPENCODE_DIR/bin"
if [ -f "$SCRIPT_DIR/bin/memoreal-ns.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-ns.mjs" "$OPENCODE_DIR/bin/memoreal-ns.mjs"
  chmod +x "$OPENCODE_DIR/bin/memoreal-ns.mjs" 2>/dev/null || true
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-sync.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-sync.mjs" "$OPENCODE_DIR/bin/memoreal-sync.mjs"
  chmod +x "$OPENCODE_DIR/bin/memoreal-sync.mjs" 2>/dev/null || true
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-sync-contract.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-sync-contract.mjs" "$OPENCODE_DIR/bin/memoreal-sync-contract.mjs"
  chmod +x "$OPENCODE_DIR/bin/memoreal-sync-contract.mjs" 2>/dev/null || true
fi
if [ -f "$SCRIPT_DIR/bin/memoreal-connect-helper.mjs" ]; then
  cp "$SCRIPT_DIR/bin/memoreal-connect-helper.mjs" "$OPENCODE_DIR/bin/memoreal-connect-helper.mjs"
  chmod +x "$OPENCODE_DIR/bin/memoreal-connect-helper.mjs" 2>/dev/null || true
fi

# --- Register MCP server (HTTP transport, shared across all Claude Code sessions) ---
echo ""
echo "Registering Cloud MCP server..."

if [ "${MEMOREAL_SKIP_CLAUDE_CLI:-${MEMORIA_SKIP_CLAUDE_CLI:-0}}" != "1" ] && command -v claude >/dev/null 2>&1; then
  claude mcp remove -s user memoria 2>/dev/null || true
  claude mcp remove -s user memoreal 2>/dev/null || true
  if [ -n "$MEMOREAL_API_KEY" ]; then
    claude mcp add -s user --transport http memoreal "$MEMOREAL_URL" --header "Authorization: Bearer $MEMOREAL_API_KEY"
    claude mcp add -s user --transport http memoria "$MEMORIA_URL" --header "Authorization: Bearer $MEMORIA_API_KEY"
  else
    claude mcp add -s user --transport http memoreal "$MEMOREAL_URL"
    claude mcp add -s user --transport http memoria "$MEMORIA_URL"
  fi
  echo "  MCP registered (user scope, transport=http, url=$MEMOREAL_URL)"
else
  echo "  'claude' CLI skipped or not found. Register manually:"
  if [ -n "$MEMOREAL_API_KEY" ]; then
    echo "    claude mcp add -s user --transport http memoreal $MEMOREAL_URL --header \"Authorization: Bearer \$MEMOREAL_API_KEY\""
  else
    echo "    claude mcp add -s user --transport http memoreal $MEMOREAL_URL"
  fi
fi

# --- Install slash commands ---
echo ""
echo "Installing slash commands..."
mkdir -p "$COMMANDS_DIR" "$OPENCODE_DIR/commands"

for LEGACY_CMD in memoria-connect memoria-doctor memoria-sync memoria-sync-code memoria-wrap-up; do
  rm -f "$COMMANDS_DIR/$LEGACY_CMD.md" "$OPENCODE_DIR/commands/$LEGACY_CMD.md"
  rm -rf "$OPENCODE_DIR/skills/$LEGACY_CMD" "$HOME/.claude/skills/$LEGACY_CMD" "$HOME/.codex/skills/$LEGACY_CMD" "$HOME/.agents/skills/$LEGACY_CMD" "$HOME/.agents/skills/source-command-$LEGACY_CMD"
done

for SKILL_DIR in "$SCRIPT_DIR/skills"/*/; do
  SKILL_NAME="$(basename "$SKILL_DIR")"
  if [ -f "$SKILL_DIR/SKILL.md" ]; then
    cp "$SKILL_DIR/SKILL.md" "$COMMANDS_DIR/$SKILL_NAME.md"
    cp "$SKILL_DIR/SKILL.md" "$OPENCODE_DIR/commands/$SKILL_NAME.md"
    echo "  /$SKILL_NAME (Claude Code & OpenCode)"
  fi
done

# --- Install hooks ---
echo ""
echo "Installing hooks..."
HOOKS_JSON="$SCRIPT_DIR/hooks/hooks.json"

if [ -f "$HOOKS_JSON" ]; then
  if has_jq; then
    if [ -f "$SETTINGS_JSON" ]; then
      cp "$SETTINGS_JSON" "$SETTINGS_JSON.bak"
      jq --slurpfile plugin_hooks "$HOOKS_JSON" '
        .hooks //= {} |
        reduce ($plugin_hooks[0].hooks | to_entries[]) as $entry (
          .;
          .hooks[$entry.key] = (
            [(.hooks[$entry.key] // [])[] | select(
              (.hooks | tostring | test("\\[(memoreal|memoria)[\\]-]|post-tool-use")) | not
            )] + $entry.value
          )
        )
      ' "$SETTINGS_JSON.bak" > "$SETTINGS_JSON"
      echo "  Hooks merged into $SETTINGS_JSON"
    else
      mkdir -p "$(dirname "$SETTINGS_JSON")"
      jq --slurpfile plugin_hooks "$HOOKS_JSON" -n '{ hooks: $plugin_hooks[0].hooks }' > "$SETTINGS_JSON"
      echo "  Created $SETTINGS_JSON with hooks"
    fi
  elif command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs");
      const settingsFile = process.argv[1];
      const hooksFile = process.argv[2];
      let settings = {};
      if (fs.existsSync(settingsFile)) {
        try { settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")); } catch(e) {}
      } else {
        const path = require("path");
        fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
      }
      settings.hooks = settings.hooks || {};
      const pluginHooks = JSON.parse(fs.readFileSync(hooksFile, "utf8")).hooks || {};
      for (const [key, val] of Object.entries(pluginHooks)) {
        const existing = (settings.hooks[key] || []).filter(h => !/\[(memoreal|memoria)[\-]|post-tool-use/.test(JSON.stringify(h)));
        settings.hooks[key] = existing.concat(val);
      }
      fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2) + "\n");
    ' "$SETTINGS_JSON" "$HOOKS_JSON"
    echo "  Hooks merged into $SETTINGS_JSON"
  fi
fi

# --- Install CLAUDE.md and OpenCode AGENTS.md instructions ---
echo ""
echo "Installing memory instructions..."
GLOBAL_CLAUDE_MD="$HOME/.claude/CLAUDE.md"
OPENCODE_AGENTS_MD="$OPENCODE_DIR/AGENTS.md"
MEMOREAL_CLAUDE_MD="$SCRIPT_DIR/CLAUDE.md"

upsert_memoreal_instructions() {
  local TARGET_MD="$1"
  if [ -f "$TARGET_MD" ]; then
    cp "$TARGET_MD" "$TARGET_MD.bak"
    if grep -q '<!-- memoreal:start -->' "$TARGET_MD"; then
      sed '/<!-- memoreal:start -->/,/<!-- memoreal:end -->/d' "$TARGET_MD.bak" > "$TARGET_MD"
    elif grep -q '<!-- memoria:start -->' "$TARGET_MD"; then
      sed '/<!-- memoria:start -->/,/<!-- memoria:end -->/d' "$TARGET_MD.bak" > "$TARGET_MD"
    fi
    echo "" >> "$TARGET_MD"
    cat "$MEMOREAL_CLAUDE_MD" >> "$TARGET_MD"
    echo "  Updated $TARGET_MD"
  else
    mkdir -p "$(dirname "$TARGET_MD")"
    cp "$MEMOREAL_CLAUDE_MD" "$TARGET_MD"
    echo "  Created $TARGET_MD"
  fi
}

if [ -f "$MEMOREAL_CLAUDE_MD" ]; then
  upsert_memoreal_instructions "$GLOBAL_CLAUDE_MD"
  upsert_memoreal_instructions "$OPENCODE_AGENTS_MD"
  upsert_memoreal_instructions "$HOME/.codex/AGENTS.md"
fi

# --- Install OpenCode plugin & MCP config ---
echo ""
echo "Installing OpenCode plugin & MCP configuration..."
mkdir -p "$OPENCODE_DIR/plugins"
if [ -f "$SCRIPT_DIR/opencode/memoreal-hooks.js" ]; then
  cp "$SCRIPT_DIR/opencode/memoreal-hooks.js" "$OPENCODE_DIR/plugins/memoreal-hooks.js"
  echo "  Installed $OPENCODE_DIR/plugins/memoreal-hooks.js"
fi
if [ -f "$SCRIPT_DIR/opencode/memoria-hooks.js" ]; then
  cp "$SCRIPT_DIR/opencode/memoria-hooks.js" "$OPENCODE_DIR/plugins/memoria-hooks.js"
  echo "  Installed $OPENCODE_DIR/plugins/memoria-hooks.js"
fi

upsert_opencode_json() {
  mkdir -p "$(dirname "$OPENCODE_JSON")"
  if has_jq; then
    local tmp
    tmp="$(mktemp 2>/dev/null || echo "$OPENCODE_JSON.tmp")"
    if [ -f "$OPENCODE_JSON" ]; then
      cp "$OPENCODE_JSON" "$OPENCODE_JSON.bak"
      jq --arg url "$MEMOREAL_URL" --arg key "$MEMOREAL_API_KEY" --arg localOnly "$LOCAL_ONLY_MODE" '
        .mcp //= {} |
        .mcp.memoreal = (
          ((.mcp.memoreal // {}) + { "type": "remote", "url": $url, "enabled": true })
          | if ($key | length) > 0 then .headers = { "Authorization": ("Bearer " + $key) } else del(.headers) end
        ) |
        if ($localOnly != "1" and (.mcp.memoria // null) != null and (
          (((.mcp.memoria.url // "") | tostring) | test("^http://(localhost|127\\.0\\.0\\.1)")) or
          (((.mcp.memoria.command // "") | tostring) | contains(".memoria/bin/memoria")) or
          ([(.mcp.memoria.args // [])[] | tostring | contains(".memoria/bin/memoria")] | any)
        )) then
          .
        else
          .mcp.memoria = (
            ((.mcp.memoria // {}) + { "type": "remote", "url": $url, "enabled": true })
            | if ($key | length) > 0 then .headers = { "Authorization": ("Bearer " + $key) } else del(.headers) end
          )
        end
      ' "$OPENCODE_JSON.bak" > "$tmp" && mv "$tmp" "$OPENCODE_JSON"
    else
      jq -n --arg url "$MEMOREAL_URL" --arg key "$MEMOREAL_API_KEY" '{
        "$schema": "https://opencode.ai/config.json",
        "mcp": {
          "memoreal": ({ "type": "remote", "url": $url, "enabled": true } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end)),
          "memoria": ({ "type": "remote", "url": $url, "enabled": true } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end))
        }
      }' > "$tmp" && mv "$tmp" "$OPENCODE_JSON"
    fi
  elif command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs");
      const file = process.argv[1];
      const url = process.argv[2];
      const key = process.argv[3];
      const localOnly = process.argv[4] === "1";
      let doc = { "$schema": "https://opencode.ai/config.json", mcp: {} };
      if (fs.existsSync(file)) {
        try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch(e) {}
      }
      doc.mcp = doc.mcp || {};
      const base = { type: "remote", url, enabled: true };
      doc.mcp.memoreal = Object.assign({}, doc.mcp.memoreal || {}, base);
      if (key) {
        doc.mcp.memoreal.headers = { Authorization: "Bearer " + key };
      } else {
        delete doc.mcp.memoreal.headers;
      }
      function isLocalMemoria(e) {
        if (!e || typeof e !== "object") return false;
        const u = typeof e.url === "string" ? e.url : "";
        if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(u)) return true;
        const c = typeof e.command === "string" ? e.command : "";
        if (c.includes(".memoria/bin/memoria")) return true;
        if (Array.isArray(e.args) && e.args.some(a => String(a).includes(".memoria/bin/memoria"))) return true;
        return false;
      }
      if (localOnly || !isLocalMemoria(doc.mcp.memoria)) {
        doc.mcp.memoria = Object.assign({}, doc.mcp.memoria || {}, base);
        if (key) {
          doc.mcp.memoria.headers = { Authorization: "Bearer " + key };
        } else {
          delete doc.mcp.memoria.headers;
        }
      }
      fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
    ' "$OPENCODE_JSON" "$MEMOREAL_URL" "$MEMOREAL_API_KEY" "$LOCAL_ONLY_MODE"
  fi
  chmod 600 "$OPENCODE_JSON" 2>/dev/null || true
  echo "  Updated MCP servers in $OPENCODE_JSON"
}

upsert_mcp_servers_json() {
  local TARGET_JSON="$1"
  local LABEL="$2"
  mkdir -p "$(dirname "$TARGET_JSON")"
  if has_jq; then
    local tmp
    tmp="$(mktemp 2>/dev/null || echo "$TARGET_JSON.tmp")"
    if [ -f "$TARGET_JSON" ]; then
      cp "$TARGET_JSON" "$TARGET_JSON.bak"
      jq --arg url "$MEMOREAL_URL" --arg key "$MEMOREAL_API_KEY" --arg localOnly "$LOCAL_ONLY_MODE" '
        .mcpServers //= {} |
        .mcpServers.memoreal = (
          ((.mcpServers.memoreal // {}) + { "type": "http", "url": $url })
          | if ($key | length) > 0 then .headers = { "Authorization": ("Bearer " + $key) } else del(.headers) end
        ) |
        if ($localOnly != "1" and (.mcpServers.memoria // null) != null and (
          (((.mcpServers.memoria.url // "") | tostring) | test("^http://(localhost|127\\.0\\.0\\.1)")) or
          (((.mcpServers.memoria.command // "") | tostring) | contains(".memoria/bin/memoria")) or
          ([(.mcpServers.memoria.args // [])[] | tostring | contains(".memoria/bin/memoria")] | any)
        )) then
          .
        else
          .mcpServers.memoria = (
            ((.mcpServers.memoria // {}) + { "type": "http", "url": $url })
            | if ($key | length) > 0 then .headers = { "Authorization": ("Bearer " + $key) } else del(.headers) end
          )
        end
      ' "$TARGET_JSON.bak" > "$tmp" && mv "$tmp" "$TARGET_JSON"
      echo "  Updated $LABEL MCP config in $TARGET_JSON"
    else
      jq -n --arg url "$MEMOREAL_URL" --arg key "$MEMOREAL_API_KEY" '{
        "mcpServers": {
          "memoreal": ({ "type": "http", "url": $url } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end)),
          "memoria": ({ "type": "http", "url": $url } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end))
        }
      }' > "$tmp" && mv "$tmp" "$TARGET_JSON"
      echo "  Configured $LABEL MCP in $TARGET_JSON"
    fi
  elif command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs");
      const file = process.argv[1];
      const url = process.argv[2];
      const key = process.argv[3];
      const localOnly = process.argv[4] === "1";
      let doc = { mcpServers: {} };
      if (fs.existsSync(file)) {
        try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch(e) {}
      }
      doc.mcpServers = doc.mcpServers || {};
      const base = { type: "http", url };
      doc.mcpServers.memoreal = Object.assign({}, doc.mcpServers.memoreal || {}, base);
      if (key) {
        doc.mcpServers.memoreal.headers = { Authorization: "Bearer " + key };
      } else {
        delete doc.mcpServers.memoreal.headers;
      }
      function isLocalMemoria(e) {
        if (!e || typeof e !== "object") return false;
        const u = typeof e.url === "string" ? e.url : "";
        if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(u)) return true;
        const c = typeof e.command === "string" ? e.command : "";
        if (c.includes(".memoria/bin/memoria")) return true;
        if (Array.isArray(e.args) && e.args.some(a => String(a).includes(".memoria/bin/memoria"))) return true;
        return false;
      }
      if (localOnly || !isLocalMemoria(doc.mcpServers.memoria)) {
        doc.mcpServers.memoria = Object.assign({}, doc.mcpServers.memoria || {}, base);
        if (key) {
          doc.mcpServers.memoria.headers = { Authorization: "Bearer " + key };
        } else {
          delete doc.mcpServers.memoria.headers;
        }
      }
      fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
    ' "$TARGET_JSON" "$MEMOREAL_URL" "$MEMOREAL_API_KEY" "$LOCAL_ONLY_MODE"
    echo "  Configured $LABEL MCP in $TARGET_JSON"
  fi
  chmod 600 "$TARGET_JSON" 2>/dev/null || true
}

upsert_continue_json() {
  local TARGET_JSON="$1"
  local SERVER_NAME="$2"
  if [ "$LOCAL_ONLY_MODE" != "1" ] && [ "$SERVER_NAME" = "memoria" ] && [ -f "$TARGET_JSON" ]; then
    if grep -Eq 'http://(localhost|127\.0\.0\.1)' "$TARGET_JSON" 2>/dev/null; then
      echo "  Preserved local $SERVER_NAME MCP in $TARGET_JSON"
      return 0
    fi
  fi
  mkdir -p "$(dirname "$TARGET_JSON")"
  if has_jq; then
    local tmp
    tmp="$(mktemp 2>/dev/null || echo "$TARGET_JSON.tmp")"
    jq -n --arg name "$SERVER_NAME" --arg url "$MEMOREAL_URL" --arg key "$MEMOREAL_API_KEY" '{
      "name": $name,
      "type": "http",
      "url": $url,
      "mcpServers": {
        ($name): ({ "type": "http", "url": $url } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end))
      }
    } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end)' > "$tmp" && mv "$tmp" "$TARGET_JSON"
  elif command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs");
      const file = process.argv[1];
      const name = process.argv[2];
      const url = process.argv[3];
      const key = process.argv[4];
      const entry = { type: "http", url };
      if (key) entry.headers = { Authorization: "Bearer " + key };
      const doc = {
        name,
        type: "http",
        url,
        mcpServers: { [name]: entry }
      };
      if (key) doc.headers = { Authorization: "Bearer " + key };
      fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
    ' "$TARGET_JSON" "$SERVER_NAME" "$MEMOREAL_URL" "$MEMOREAL_API_KEY"
  fi
  chmod 600 "$TARGET_JSON" 2>/dev/null || true
  echo "  Configured Continue.dev ($SERVER_NAME) MCP in $TARGET_JSON"
}

upsert_zed_json() {
  local TARGET_JSON="$HOME/.config/zed/settings.json"
  mkdir -p "$(dirname "$TARGET_JSON")"
  if has_jq; then
    local tmp
    tmp="$(mktemp 2>/dev/null || echo "$TARGET_JSON.tmp")"
    if [ -f "$TARGET_JSON" ]; then
      cp "$TARGET_JSON" "$TARGET_JSON.bak"
      jq --arg url "$MEMOREAL_URL" --arg key "$MEMOREAL_API_KEY" --arg localOnly "$LOCAL_ONLY_MODE" '
        .context_servers //= {} |
        .context_servers.memoreal = (
          ((.context_servers.memoreal // {}) + { "url": $url })
          | if ($key | length) > 0 then .headers = { "Authorization": ("Bearer " + $key) } else del(.headers) end
        ) |
        if ($localOnly != "1" and (.context_servers.memoria // null) != null and (
          (((.context_servers.memoria.url // "") | tostring) | test("^http://(localhost|127\\.0\\.0\\.1)")) or
          (((.context_servers.memoria.command // "") | tostring) | contains(".memoria/bin/memoria")) or
          ([(.context_servers.memoria.args // [])[] | tostring | contains(".memoria/bin/memoria")] | any)
        )) then
          .
        else
          .context_servers.memoria = (
            ((.context_servers.memoria // {}) + { "url": $url })
            | if ($key | length) > 0 then .headers = { "Authorization": ("Bearer " + $key) } else del(.headers) end
          )
        end
      ' "$TARGET_JSON.bak" > "$tmp" 2>/dev/null && mv "$tmp" "$TARGET_JSON" || cp "$TARGET_JSON.bak" "$TARGET_JSON"
      echo "  Updated Zed MCP config in $TARGET_JSON"
    else
      jq -n --arg url "$MEMOREAL_URL" --arg key "$MEMOREAL_API_KEY" '{
        "context_servers": {
          "memoreal": ({ "url": $url } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end)),
          "memoria": ({ "url": $url } + (if ($key | length) > 0 then { "headers": { "Authorization": ("Bearer " + $key) } } else {} end))
        }
      }' > "$tmp" 2>/dev/null && mv "$tmp" "$TARGET_JSON"
      echo "  Configured Zed MCP in $TARGET_JSON"
    fi
  elif command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs");
      const file = process.argv[1];
      const url = process.argv[2];
      const key = process.argv[3];
      const localOnly = process.argv[4] === "1";
      let doc = { context_servers: {} };
      if (fs.existsSync(file)) {
        try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch(e) {}
      }
      doc.context_servers = doc.context_servers || {};
      const base = { url };
      doc.context_servers.memoreal = Object.assign({}, doc.context_servers.memoreal || {}, base);
      if (key) {
        doc.context_servers.memoreal.headers = { Authorization: "Bearer " + key };
      } else {
        delete doc.context_servers.memoreal.headers;
      }
      function isLocalMemoria(e) {
        if (!e || typeof e !== "object") return false;
        const u = typeof e.url === "string" ? e.url : "";
        if (/^http:\/\/(localhost|127\.0\.0\.1)/.test(u)) return true;
        const c = typeof e.command === "string" ? e.command : "";
        if (c.includes(".memoria/bin/memoria")) return true;
        if (Array.isArray(e.args) && e.args.some(a => String(a).includes(".memoria/bin/memoria"))) return true;
        return false;
      }
      if (localOnly || !isLocalMemoria(doc.context_servers.memoria)) {
        doc.context_servers.memoria = Object.assign({}, doc.context_servers.memoria || {}, base);
        if (key) {
          doc.context_servers.memoria.headers = { Authorization: "Bearer " + key };
        } else {
          delete doc.context_servers.memoria.headers;
        }
      }
      fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
    ' "$TARGET_JSON" "$MEMOREAL_URL" "$MEMOREAL_API_KEY" "$LOCAL_ONLY_MODE"
    echo "  Configured Zed MCP in $TARGET_JSON"
  fi
  chmod 600 "$TARGET_JSON" 2>/dev/null || true
}

upsert_opencode_json
upsert_mcp_servers_json "$HOME/.cursor/mcp.json" "Cursor"
upsert_mcp_servers_json "$HOME/.codeium/windsurf/mcp_config.json" "Windsurf"
upsert_mcp_servers_json "$HOME/.codex/mcp.json" "OpenAI Codex CLI"
upsert_mcp_servers_json "$HOME/.gemini/settings.json" "Gemini CLI"
upsert_mcp_servers_json "$HOME/.vscode/mcp.json" "VS Code / GitHub Copilot"
upsert_mcp_servers_json "$HOME/.cline/mcp_settings.json" "Cline"
upsert_mcp_servers_json "$HOME/.roo/mcp.json" "Roo Code"
upsert_mcp_servers_json "$HOME/.kilocode/mcp.json" "Kilo Code"
upsert_continue_json "$HOME/.continue/mcpServers/memoreal.json" "memoreal"
upsert_continue_json "$HOME/.continue/mcpServers/memoria.json" "memoria"
upsert_mcp_servers_json "$HOME/.config/goose/mcp.json" "Goose"
upsert_mcp_servers_json "$HOME/.config/amp/settings.json" "Amp"
upsert_zed_json

if [ "$(uname -s 2>/dev/null || echo '')" = "Darwin" ]; then
  upsert_mcp_servers_json "$HOME/Library/Application Support/Claude/claude_desktop_config.json" "Claude Desktop"
else
  upsert_mcp_servers_json "$HOME/.config/Claude/claude_desktop_config.json" "Claude Desktop"
fi

# --- Clean up stale config from old installs ---
STALE_MCP="$HOME/.claude/.mcp.json"
if [ -f "$STALE_MCP" ]; then
  if has_jq; then
    if jq -e '.mcpServers.memoria // .mcpServers.memoreal' "$STALE_MCP" >/dev/null 2>&1; then
      jq 'del(.mcpServers.memoria) | del(.mcpServers.memoreal) | if .mcpServers == {} then del(.mcpServers) else . end' "$STALE_MCP" > "$STALE_MCP.tmp"
      if [ "$(jq 'length' "$STALE_MCP.tmp" 2>/dev/null)" = "0" ]; then
        rm -f "$STALE_MCP" "$STALE_MCP.tmp"
      else
        mv "$STALE_MCP.tmp" "$STALE_MCP"
      fi
      echo "  Cleaned stale .mcp.json"
    fi
  elif command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs");
      const file = process.argv[1];
      try {
        const doc = JSON.parse(fs.readFileSync(file, "utf8"));
        if (doc.mcpServers && (doc.mcpServers.memoria || doc.mcpServers.memoreal)) {
          delete doc.mcpServers.memoria;
          delete doc.mcpServers.memoreal;
          if (Object.keys(doc.mcpServers).length === 0) delete doc.mcpServers;
          if (Object.keys(doc).length === 0) {
            fs.unlinkSync(file);
          } else {
            fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
          }
        }
      } catch(e) {}
    ' "$STALE_MCP"
  fi
fi

if [ -f "$SETTINGS_JSON" ]; then
  if has_jq; then
    if jq -e '.mcpServers.memoria' "$SETTINGS_JSON" >/dev/null 2>&1; then
      cp "$SETTINGS_JSON" "$SETTINGS_JSON.bak"
      jq 'del(.mcpServers.memoria)' "$SETTINGS_JSON.bak" > "$SETTINGS_JSON"
      echo "  Cleaned stale mcpServers from settings"
    fi
    if jq -e '.enabledPlugins["memoria@local-plugins"]' "$SETTINGS_JSON" >/dev/null 2>&1; then
      jq 'del(.enabledPlugins["memoria@local-plugins"])' "$SETTINGS_JSON" > "$SETTINGS_JSON.tmp" \
        && mv "$SETTINGS_JSON.tmp" "$SETTINGS_JSON"
    fi
  elif command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs");
      const file = process.argv[1];
      try {
        const doc = JSON.parse(fs.readFileSync(file, "utf8"));
        let modified = false;
        if (doc.mcpServers && doc.mcpServers.memoria) {
          delete doc.mcpServers.memoria;
          modified = true;
        }
        if (doc.enabledPlugins && doc.enabledPlugins["memoria@local-plugins"]) {
          delete doc.enabledPlugins["memoria@local-plugins"];
          modified = true;
        }
        if (modified) {
          fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
        }
      } catch(e) {}
    ' "$SETTINGS_JSON"
  fi
fi

# --- Done ---
echo ""
echo "============================="
echo "Plugin installed (Cloud API)."
echo ""
echo "  Cloud API: $MEMOREAL_API_URL"
echo "  Cloud MCP: $MEMOREAL_URL"
echo "  Clients:   Claude Code, Cursor, Windsurf, OpenCode, Claude Desktop, Codex CLI, Gemini CLI, VS Code, Zed, Cline, Roo Code, Kilo Code, Continue, Goose, Amp"
echo "  Config:    $CONFIG_ENV (fallback: $LEGACY_CONFIG_ENV)"
echo "  Hooks:     $SETTINGS_JSON & $OPENCODE_DIR/plugins/memoreal-hooks.js"
echo "  Commands:  /memoreal-connect, /memoreal-sync, /memoreal-sync-code, /memoreal-wrap-up, /memoreal-doctor"
if [ -z "$MEMOREAL_API_KEY" ]; then
  if [ "$LOCAL_ONLY_MODE" = "1" ]; then
    echo "  Local Mode: Connected to local engine ($MEMOREAL_API_URL) — zero Cloud sign-in required"
  else
    echo "  Wizard:    Unregistered — run /memoreal-connect or click the In-Chat Setup Wizard to activate 1,000 free calls"
  fi
fi
echo ""
echo "Restart your AI coding client to activate."
echo ""
