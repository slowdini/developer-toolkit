#!/bin/bash
# The bot's config and key store, for the bot's own scripts. Source it after common.sh;
# don't run it.

# Sets APP_SLUG, APP_ID, BOT_USER_ID, KEYCHAIN_SERVICE and OWNERS from the config file.
load_config() {
  [ -f "$DTK_CONFIG_DIR/config" ] \
    || die "the bot isn't set up yet: $DTK_CONFIG_DIR/config is missing. The set-up-github-bot skill creates it."
  # shellcheck source=/dev/null
  . "$DTK_CONFIG_DIR/config"
  APP_SLUG=${APP_SLUG:-}
  APP_ID=${APP_ID:-}
  BOT_USER_ID=${BOT_USER_ID:-}
  KEYCHAIN_SERVICE=${KEYCHAIN_SERVICE:-claude-github-bot}
  OWNERS=${OWNERS:-}
}

# --- Key store ---
# The App's private key is stored base64-encoded. The macOS Keychain is the only backend
# so far; another one is a new branch in each of these functions. DTK_KEYSTORE names the
# backend, and by default it follows the platform.

keystore_require() {
  case ${DTK_KEYSTORE:-auto} in
    keychain) ;;
    auto)
      [ "$(uname -s)" = Darwin ] \
        || die "only the macOS Keychain is supported as a key store so far"
      ;;
    *) die "unknown key store: $DTK_KEYSTORE" ;;
  esac
}

keystore_has() {
  security find-generic-password -s "$KEYCHAIN_SERVICE" -a private-key >/dev/null 2>&1
}

# Prints the base64-encoded key.
keystore_get() {
  security find-generic-password -s "$KEYCHAIN_SERVICE" -a private-key -w 2>/dev/null
}

# Stores the base64-encoded key it reads from stdin, replacing any earlier one.
keystore_put() {
  local value line
  value=$(cat)
  [ -n "$value" ] || die "no key to store"
  # The key goes to security on stdin, because a command line can be read by every user
  # on the machine. security reads at most 4095 characters of a line and stores a
  # cut-off key without complaint, so a longer line is refused here.
  line="add-generic-password -U -s $KEYCHAIN_SERVICE -a private-key -w $value"
  [ ${#line} -le 4000 ] || die "the key is too long to hand to the Keychain safely"
  printf '%s\n' "$line" | security -i >/dev/null || die "the key store didn't take the key"
  [ "$(keystore_get)" = "$value" ] || die "the key store didn't keep the key intact"
}

# --- Platform differences ---

# A file's modification time in seconds since the epoch. GNU stat takes -c, BSD stat -f.
file_mtime() {
  if stat -c %Y "$1" >/dev/null 2>&1; then
    stat -c %Y "$1"
  else
    stat -f %m "$1"
  fi
}
