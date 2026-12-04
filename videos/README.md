# Demo videos

Two narrated explainers, one per app, built with **Remotion** (motion graphics) and **Kokoro** (narration, voice `af_heart`, a female voice). Each runs just under four minutes and is aimed at viewers new to Jira and to the domain.

| Video | Composition | Output |
|---|---|---|
| Service Receipt | `ServiceReceipt` | `out/service-receipt.mp4` |
| The Advocate | `Advocate` | `out/the-advocate.mp4` |

## How it fits together

- `narration/<id>.json`: the script, one sentence per caption. `say` is what Kokoro reads (numbers spelled out); `cap` is the caption shown on screen.
- `scripts/voice.mjs`: generates one WAV per sentence into `public/voice/<id>/` and writes `src/generated/<id>.json` with each sentence's length. Unchanged sentences are reused from `cache.json`.
- `src/lib/timing.ts`: turns those lengths into frames, so each scene lasts as long as its narration and every animation starts on the sentence that introduces it.
- `src/sr/scenes.tsx`, `src/adv/scenes.tsx`: one component per scene. Figures and wording come from the live judge paths (`apps/*/M*-LIVE.md`) and each engine's demo replay.
- `public/shots/`: real screenshots from the live site (one-atlas-varf), shown in each video's "Live on Jira Cloud" scene.

## Commands

```bash
npm install
```

```bash
node scripts/voice.mjs
```

```bash
npm run render:sr
```

```bash
npm run render:adv
```

```bash
npm run studio
```

Notes:
- The first `voice.mjs` run downloads the Kokoro model (about 300 MB) from Hugging Face.
- `remotion.config.ts` sets `chrome-for-testing` mode: Remotion's default headless shell hangs before the root component loads on this Mac.
- `node scripts/stills.mjs <Composition> <frame>...` renders half-size review stills into `out/stills/`.
