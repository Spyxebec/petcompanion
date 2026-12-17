# Desktop Pet (`Bolt` & Companion) — Project Summary

A transparent Electron desktop companion app built with HTML5 Canvas 2D, Web Audio chiptune synthesis, local Ollama streaming (with Gemini fallback), and persistent per-pet state.

---

## Core Architecture & Files

- [main.js](file:///c:/Users/User/Documents/pet/main.js) — Electron main process: transparent `520×520` window (`WINDOW_SIZE`), tray & context menu, `pet-state.json` v8 persistence & migrations, decay/trait evolution, `TIME_CONFIG` time-of-day system, `ProactiveEngine`, `ScreenAwareness` probe, serialized LLM request queue, and `EPIPE` stream guards.
- [preload.js](file:///c:/Users/User/Documents/pet/preload.js) — `contextBridge` APIs (`window.petAPI` and `window.petAI`).
- [renderer.js](file:///c:/Users/User/Documents/pet/renderer.js) — Multi-pet runtime (`runtimePets[]`), per-pet state machines (`idle`, `walk`, `look`, `sleep`, `chat`, `carried`, `react`, `petted`, `eating`), Canvas 2D rendering, `GestureRecognizer`, snack physics, `"Catch the spark"` mini-game, adopt modal, chat UI, proactive & banter bubbles.
- [index.html](file:///c:/Users/User/Documents/pet/index.html) — Styles and DOM containers (`#pet-canvas`, `#chat-bubble`, `#proactive-bubble`, `#banter-bubble`, `#game-modal`, `#adopt-modal`).
- [audio.js](file:///c:/Users/User/Documents/pet/audio.js) — `AudioManager` procedural Web Audio API synthesizer (`blip`, `proactive`, `banter`, `reply`, `hover`, `click`, `wake`, `error`, `purr`, `chew`, `game_catch`, `game_miss`).
- [commands.md](file:///c:/Users/User/Documents/pet/commands.md) — Reference of all usable slash commands, keyboard shortcuts, and mouse gestures.

---

## Implemented Features

### 1. Territory, Movement & Multi-Pet State (`v8`)
- Runs in a `520×520` transparent, frameless, always-on-top window with click-through mouse forwarding (`setIgnoreMouseEvents(true, { forward: true })`) when the cursor is not over a robot, snack, or UI panel.
- Migrated `pet-state.json` cleanly up to `STATE_VERSION = 8` (creating `pet-state.v7.backup.json`), storing per-pet state in `pets[]` and `retiredPets[]`, plus top-level `window`, `settings`, `firstRunAt`, `activeChatPetId`, `globalProactive`, and `banter`.
- Supports up to 2 robots simultaneously via **Adopt another robot** (`#adopt-modal` with custom name, eye hue swatch, and `curious` / `grumpy` / `chill` personality seed), spawning at least `150px` apart with `60px` soft separation.
- Dragging moves the OS window in 1-pet mode and moves only the dragged robot within the territory in 2-pet mode.
- Individual removal via right-click or tray **Remove \<name\>** moves that robot to `retiredPets[]` without deleting its history; **Hide all** / **Show all** toggles the entire window when 2 pets are active.

### 2. Personality Traits, Stats & Sleep/Wake Rhythm
- **Stats**: `energy`, `hunger`, and `mood` (`0–100`) drift over time via pure `applyDecay` (on startup and every `60s` via `pet:apply-session-tick`), with visual cues (half-closed eyes when low energy, dimmed eyes when low mood, hunger thought bubble).
- **Traits**: `chatty`, `clingy`, `grumpy`, `curious`, and `chill` evolve from user messages, rude wakes, and absences, shaping system prompt voice (`buildPersonalitySummary`) and smoothly shifting eye hue (`TRAIT_HUES`).
- **Time-of-Day Rhythm**: Local-time periods (`morning`, `midday`, `afternoon`, `evening`, `night`, `late_night`) scale walk speed, energy decay, eye brightness, idle bob speed, and inject a dedicated time-of-day prompt section in `buildSystemPrompt`.
- **4–5 Minute Sleep & Auto-Wake**: Robots enter sleep after `4–5` minutes of inactivity (`240000–300000ms` across periods and `240000ms` low-energy threshold) and automatically wake back to `idle` after `4–5` minutes of sleep (`sleepDurationMinMs` / `sleepDurationMaxMs`).

### 3. Chat, Memory & Serialized Ollama Queue
- Per-pet chat history (`recentMessages`), fact extraction (`userName`, `likes`, `notes`), and streaming typewriter replies (`runStreamingPetReply`) with `"Talking to: <name>"` header and `⇄` companion swap button when 2 robots exist.
- **FIFO LLM Queue**: `enqueueLlmRequest` / `pumpLlmQueue` serialize Ollama/Gemini requests (`1` in-flight at a time, `10s` timeout) so concurrent banter/proactive calls do not interleave. User chat messages drop queued banter, abort in-flight banter (`AbortController`), and jump to the front of the queue.

### 4. Proactive Bubbles, Screen Awareness & Inter-Pet Banter
- **ProactiveEngine**: Evaluates `return-from-away`, `hunger-critical`, `late-night-checkin`, `boredom`, and `long-focus` on the `60s` tick with first-run grace (`24h`), per-pet hourly/daily caps (`2/hr`, `8/day`), global cooldown (`10m`), multi-pet combined hourly cap (`3/hr`), DND signals, and `3x` backoff after `3/5` dismissals.
- **ScreenAwareness**: Best-effort probe on the `60s` tick (`tasklist` + batched PowerShell on Windows; optional `electron-active-window` / idle fallback elsewhere) supporting fullscreen dimming (`0.3x`), meeting auto-hide (`10s` return grace + tray recovery), and heads-down `long-focus` nudges.
- **Inter-Pet Banter & Reactions**: Within `200px`, awake robots face each other (`0.75x` idle bob). After `>30s` proximity and `5m` of user quiet, `evaluateBanterTick` (`1/hr` separate budget) runs two sequential LLM calls (`<=80` chars each, `4s` stagger, `5s` fade in `#proactive-bubble` + `#banter-bubble`) with quiet two-tone `'banter'` audio. Includes non-LLM head-tilt reactions when a companion is petted/fed and occasional drifting toward a sleeping companion.

### 5. Tactile Interactions & Mini-Game
- **GestureRecognizer**: Disambiguates single click (opens chat), double click (opens **Catch the spark** `#game-modal` with persistent `miniGameBest`), drag (`>=5px`), and petting (`>=3` horizontal stroke reversals -> `'petted'` state, `purr` sound, `60s` diminishing-returns window).
- **Snack Feeding**: **Give Bolt a snack** (`Ctrl+Alt+S`) spawns a draggable pixel cookie; dropping within `40px` of a robot triggers eating (`hunger -25`, `mood +5`, `energy +3`, `chew` sound) or refusal (`"I'm full."`) if `hunger < 20`.

### 6. Reliability & Linting Fixes
- Added a top-of-file global `EPIPE` / closed-stream guard (`streamHealth`, `installBrokenPipeStreamGuard`, wrapped `console.*`, `uncaughtException` filter for broken pipes, and `logProactiveSkip` in `evaluateTick`) in [main.js](file:///c:/Users/User/Documents/pet/main.js).
- Added standard `line-clamp: 2;` alongside `-webkit-line-clamp: 2;` in [index.html](file:///c:/Users/User/Documents/pet/index.html) for CSS compatibility.
