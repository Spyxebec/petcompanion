# Bolt & Companion (Desktop Pet)

A transparent, always-on-top Electron desktop companion (**Cybercat**) built with HTML5 Canvas 2D, procedural Web Audio chiptune synthesis, local Ollama streaming (with optional Gemini fallback), and persistent per-pet state.

---

## Quick Start

```bash
npm install
npm start
```

### Build & Test Scripts

| Command | Purpose |
| :--- | :--- |
| `npm start` | Launch the Electron app (`node start.js`). |
| `npm run pack` | Build unpacked distribution directory (`electron-builder --dir`). |
| `npm run dist` | Package installer/distribution artifacts (`electron-builder`). |
| `npm run dist:win` | Package Windows NSIS & portable targets (`electron-builder --win`). |
| `node --test test/coding.test.js test/activity.test.js` | Run pure unit tests (no Electron required). |

---

## LLM Configuration

Bolt runs **local Ollama first** and optionally falls back to Gemini when configured:

| Environment Variable | Default | Description |
| :--- | :--- | :--- |
| `OLLAMA_HOST` | `http://localhost:11434` | Local Ollama server URL. |
| `OLLAMA_MODEL` | `qwen2.5-coder:7b` | Ollama model name. |
| `GEMINI_API_KEY` | `""` | Optional Gemini API key for cloud fallback. |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model used when cloud fallback is allowed. |

> **Privacy & Cloud Gate:** Coding Helper features (`duck`, `explain`, `promptReview`) never log prompt/snippet text or persist it to chat history. Cloud fallback for Explain Clipboard and Prompt Enhancer is gated by explicit settings (`allowCloudFallback`) and per-request confirmation.

---

## Features

- **Cybercat Companions (up to 2 pets):** Procedural Canvas 2D cyber-cat model (`models/cyberCat.js`) with continuous animations, time-of-day sleep/walk rhythms, 5 evolving personality traits (`chatty`, `clingy`, `grumpy`, `curious`, `chill`), and stats (`energy`, `hunger`, `mood`).
- **Tactile Interactions:**
  - **Feed Fish Snack (`Ctrl+Alt+S`):** Spawns a draggable fish snack; drop it near a pet to feed it (`hunger`, `mood`, `energy` boost).
  - **Petting & Dragging:** Rapid horizontal strokes pet the cyber-cat; dragging moves the window (1 pet) or repositions a pet within the territory (2 pets).
  - **Mini-Game:** Double-click a pet to play **Catch the spark**.
- **Proactive Bubbles, Banter & Awareness:** Optional screen/activity awareness (`activity/`, `awareness/`) with fullscreen dimming, meeting auto-hide, long-focus nudges, and inter-pet banter when 2 companions are active.
- **Coding Helper (Opt-In, Default OFF):** Configure via `/coding` or the tray menu:
  - **Prompt Enhancer (`Ctrl+Alt+P` or `/review [draft]`):** Rewrites vague prompts into directly usable prompts (`Improved prompt:` + optional `Added:` line + at most one clarifying question), merges a Turn-2 answer into `Updated prompt:`, blocks code/artifact outputs with an anti-artifact guard, and supports follow-ups (`shorter`, `add examples`, `add vibe`, `more specific`, `add format`, `add constraints`, `why`, `compare`, `expand`, `save`, `save as <title>`, `/clear`, `/exit`, `done`).
  - **Prompt Library (`Ctrl+Alt+Shift+P`):** Local search/save/delete manager for saved prompts.
  - **Rubber Duck (`Ctrl+Alt+D`):** One short clarifying question (`<= 15` words) per turn (`just tell me` solves, `solved` / `/clear` / `Esc` exits).
  - **Explain Clipboard (`Ctrl+Alt+E`):** Preview-confirmed, plain-language explanation of a copied snippet.
  - **Focus Timer (`Ctrl+Alt+F`) & Daily Journal (`Ctrl+Alt+J`):** Pomodoro-style focus blocks with 20-20-20 break nudges and a copyable derived-only coding wrap-up.

---

## Commands & Shortcuts

See [commands.md](commands.md) for the full list of chat slash commands, hotkeys, and mouse gestures.

---

## Project Structure

- `main.js` — Electron main process, tray/context menu, `pet-state.json` persistence & migrations, LLM queue, IPC handlers.
- `preload.js` — Context-isolated `window.petAPI` and `window.petAI` bridges.
- `renderer.js` — Multi-pet runtime, Canvas 2D rendering (including fish snack & thought bubbles), gestures, chat UI, and Prompt Enhancer session state.
- `index.html` — Window layout, modals, and styles.
- `audio.js` — Procedural Web Audio synthesizer.
- `models/cyberCat.js` — Procedural Cybercat model and animation rig.
- `coding/` — Prompt Enhancer (`promptCoach.js`), coding prompts (`prompts.js`), cloud/privacy gate (`cloudGate.js`), session tracker, stuck detector, focus suppress, journal, hotkeys, and settings.
- `activity/` & `awareness/` — Window/app activity analyzer, gates, PowerShell host, and state schemas.
- `diagnostics/` — Runtime metrics collector (`F12` overlay).
- `test/` — Pure Node unit tests (`activity.test.js`, `coding.test.js`).
