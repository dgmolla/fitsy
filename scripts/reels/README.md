# Reel helpers

Small helpers for Fitsy's narrated short-form reels.
The render pipeline itself lives outside the repo; these are the parts that touch kept secrets.

| Script | What it does | Run it through |
|--------|--------------|----------------|
| `dish-candidates.mjs` | loads tsx, then `dish-candidates.ts`, which lists DEV restaurants near a point with each active dish's Fitsy macro estimate and photo link, read-only, into `<folder>/dish-candidates.json`; `assertDevDatabase` refuses any database URL whose route is not the DEV project | `scripts/secrets/reel-dish-candidates.sh <lat> <lng> <miles> <absolute folder>` with the kept DEV read-only URL |
| `openrouter-speech.py` | sends each job in a jobs file to OpenRouter's speech endpoint and saves the audio, word timings and a status file with the key's usage before and after | `scripts/secrets/reel-voice.sh <jobs.json> <absolute folder>` with the kept OpenRouter key |

Both run only through `infinitary-secrets-axi inject` from the checkout root, and neither prints its secret.
A secrets run reads file arguments from private copies, so each names an absolute output folder to keep its files.
Keep the wrappers in `scripts/secrets/` fixed: their content is the fingerprint an Always allow covers.
