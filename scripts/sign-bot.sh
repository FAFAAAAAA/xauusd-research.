#!/usr/bin/env bash
# Sign public/bot/snr_bot.py for the bot's auto-update (RSA-3072, PKCS#1 v1.5, SHA-256).
# The private key stays on the build machine (default ~/.config/udiq-bot-sign/bot_sign_key.pem) and is never committed.
set -euo pipefail
cd "$(dirname "$0")/.."
KEY="${BOT_SIGN_KEY:-$HOME/.config/udiq-bot-sign/bot_sign_key.pem}"
openssl dgst -sha256 -sign "$KEY" public/bot/snr_bot.py | base64 -w0 > public/bot/snr_bot.py.sig
echo "signed $(grep -o "^BOT_VERSION = '[^']*'" public/bot/snr_bot.py)"
