#!/usr/bin/env bash
# Voices reel narration through OpenRouter's speech endpoint with the kept OpenRouter key, which only infinitary-secrets-axi injects.
# Run from the checkout root through infinitary-secrets-axi inject: reel-voice.sh <jobs.json> <absolute output folder>.
# Keep this file fixed: its content is the fingerprint an Always allow covers.
set -euo pipefail
: "${OPENROUTER_API_KEY:?OpenRouter key must be injected}"
exec /usr/bin/python3 scripts/reels/openrouter-speech.py "$@"
