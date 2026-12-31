# scripts/content - social post renderer

`menu-posts.py` renders Fitsy's "how to order" Instagram posts from a JSON spec.
It needs Python 3 with Pillow.

```bash
python3 -I scripts/content/menu-posts.py <spec.json> <out folder> [--only id,id] [--reel-frames]
```

## Formats

- A `carousel` post is three 1080 x 1350 slides:
  1. Hook cover: dish photo over a black band, tilted yellow price tag, the Fitsy wordmark at the seam and an all-caps hook.
  2. "HOW TO ORDER": four steps, each a small dish photo, a green step line and a black sub-line, over protein, calorie and price pills.
  3. "FIND IT IN FITSY": the whole app screen in one large, centred phone, then a black band with the wordmark and the App Store badge.
- A `card` post is one 1080 x 1350 macro-hack image: photo, tag, hook and two rows comparing orders at the same restaurant.
- With `--reel-frames`, each carousel with a `reel` entry also gets three 1080 x 1920 storyboard stills for its reel variant: hook, order and app tour.

Files are written as `<id>-1.png` to `<id>-3.png`, `<id>-reel-1.png` to `<id>-reel-3.png`, and `<id>.png` for a card.

## Spec

Paths in the spec are relative to the spec's folder.
Every number on a post comes from the spec; fill it from Fitsy's own dish estimates and menu prices, never by hand.

```json
{"posts": [
  {"id": "k01-burritoking", "kind": "card", "photo": {"src": "photos/asada-bowl.jpg", "fx": 0.5, "fy": 0.4, "zoom": 1.2},
   "tag": "-553 CAL", "hook": "SAME 42G PROTEIN. 553 FEWER CALORIES.",
   "rows": ["ASADA BOWL: 580 CAL · 42G PROTEIN · $17.99", "SUPREME WET BURRITO: 1,133 CAL · 42G PROTEIN · $18.99"],
   "note": "Burrito King · Fitsy estimates · not sponsored"}
]}
```

A carousel adds `steps` (exactly four `title`, `sub` and `photo` entries), `pills` (`protein`, `cal`, `price`), `app` (`screen`, the recorded app screen, and `steps_line`) and an optional `reel` (`hook`, `beats`, `tour_head`).
A card has exactly two `rows`.
Every post's `note` must say "Fitsy estimates", because the macros are estimates; reel frames carry the same label under the order.
A `photo` crops around its focus point `fx`, `fy` (0 to 1) and can zoom in with `zoom`.

## Safe areas

Key text must stay inside each placement's safe area, and the renderer refuses a post whose text would leave it instead of writing a cropped one.

- Feed posts keep text 60 px from each side, because the 3:4 profile grid crops 34 px off each side of a 4:5 post.
- Reel frames keep text inside x 65 to 1015 and y 285 to 1248 of 1080 x 1920, Meta's Reels margins inside the 4:5 and 3:4 centre crops.

App screens are scaled whole into the phone, never cropped, stretched or painted over.

## Fonts and badge

- `fonts/TikTokSans.ttf` is TikTok Sans, the platforms' own caption font, under the SIL Open Font License in `fonts/OFL.txt`.
- The wordmark uses the app's Fraunces display cut from `apps/mobile/assets/fonts/`.
- `app-store-badge.png` is Apple's white Download on the App Store badge from `apps/api/public/app-store/download-white.svg`, rasterized for the black band.

## Test

```bash
node scripts/verify/focused-tests.mjs --set scripts/content/menu-posts.test.py
```

## Grok Bot job builder and run watcher

`grok-job.mjs` wraps a job description with the fixed run rules and `grok-watch.mjs` reads a run folder; see [Grok Bot runs](../../docs/gtm/grok-bot-runs.md).
A list of jobs builds one ordered request: `node scripts/content/grok-job.mjs jobs.json`.
Tests: `node --test scripts/content/grok-job.test.mjs`.
