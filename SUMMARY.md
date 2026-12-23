# Desktop Pet (`Cybercat` / formerly `Bolt`) — Project Summary

A transparent, always-on-top Electron desktop companion app built with HTML5 Canvas 2D, procedural Web Audio chiptune synthesis, local Ollama streaming (`qwen2.5-coder:7b` default, optional Gemini fallback), and persistent state (`v10`).

> **Status (2026-12-23):** Active & clean working tree. All **41/41** unit tests in `test/coding.test.js` and `test/activity.test.js` pass (`node --test`).

---

## Core Architecture & Files

- [main.js](file:///C:/Users/User/Documents/pet/main.js) — Electron main process: transparent `520×520` window (`WINDOW_SIZE`), tray & context menu (with temporary focus handling for clean outside-click dismissal on Windows), `pet-state.json` `STATE_VERSION = 10` persistence & migrations, decay/trait evolution, `TIME_CONFIG` time-of-day system, `ProactiveEngine`, screen/activity awareness orchestration, caret-avoidance polling & toggle, coding-helper IPC/hotkeys, serialized LLM request queue (`num_ctx = 8192`, pre-warm), and global `EPIPE` stream guards.
- [preload.js](file:///C:/Users/User/Documents/pet/preload.js) — Context-isolated `window.petAPI` and `window.petAI` bridges.
- [renderer.js](file:///C:/Users/User/Documents/pet/renderer.js) — Runtime state machines (`idle`, `walk`, `look`, `sleep`, `chat`, `carried`, `react`, `petted`, `eating`), Canvas 2D rendering, `GestureRecognizer`, fish snack physics, `"Catch the spark"` mini-game, chat UI (expandable chatbox, `/clear`, prompt copy button), Prompt Enhancer session state, Command Pad palette, smooth caret-avoidance retreat, and proactive/banter bubbles.
- [index.html](file:///C:/Users/User/Documents/pet/index.html) — Styles, smooth UI transitions, and DOM containers (`#pet-canvas`, `#chat-bubble`, `#proactive-bubble`, `#banter-bubble`, `#game-modal`, coding panels, Command Pad overlay).
- [audio.js](file:///C:/Users/User/Documents/pet/audio.js) — `AudioManager` procedural Web Audio API synthesizer (`blip`, `proactive`, `banter`, `reply`, `hover`, `click`, `wake`, `error`, `purr`, `chew`, `game_catch`, `game_miss`).
- [models/cyberCat.js](file:///C:/Users/User/Documents/pet/models/cyberCat.js) — Procedural Canvas 2D Cybercat model & animation rig with measured anchors, continuous `dt`-lerped motion, eye expressions, and `reducedMotion` support.
- [activity/](file:///C:/Users/User/Documents/pet/activity) — Opt-in activity awareness (`analyzer.js`, `gate.js`, `sampler.js`, `state-v9.js`) with title redaction, quiet hours, cooldowns, and budgets.
- [awareness/](file:///C:/Users/User/Documents/pet/awareness) — Persistent PowerShell host (`ps-host.js`) and caret-only text-line avoidance (`caretAvoidance.js`).
- [coding/](file:///C:/Users/User/Documents/pet/coding) — Opt-in coding helper bundle: `promptCoach.js` (Prompt Enhancer & library helpers), `prompts.js`, `commandPad.js`, `cloudGate.js`, `focusSuppress.js`, `hotkeys.js`, `journal.js`, `sessionTracker.js`, `state-v10.js`, `stuckDetector.js`.
- [diagnostics/collector.js](file:///C:/Users/User/Documents/pet/diagnostics/collector.js) — Runtime metrics collector powering the `F12` debug overlay.
- [test/](file:///C:/Users/User/Documents/pet/test) — Pure Node unit tests (`activity.test.js`, `coding.test.js`; no Electron required).
- [commands.md](file:///C:/Users/User/Documents/pet/commands.md) — Reference for chat slash commands, global shortcuts, and mouse gestures.
- [README.md](file:///C:/Users/User/Documents/pet/README.md) — Quick start, LLM environment variables, and feature overview.

---

## Implemented Features

### 1. Cybercat Companion, Territory & State (`v10`)
- Transparent, frameless, always-on-top `520×520` window with click-through mouse forwarding (`setIgnoreMouseEvents(true, { forward: true })`) when not hovering over the pet, snack, or UI panel.
- Migrated `pet-state.json` cleanly through `v8 → v9 → v10` (`STATE_VERSION = 10`, automatic versioned backups), preserving existing pet history, `window`, `settings`, `firstRunAt`, `activeChatPetId`, `globalProactive`, and `banter`.
- Replaced the original robot sprite with the procedural **Cybercat** model (`models/cyberCat.js`) featuring refined proportions, eye expressions, continuous `dt`-lerped transitions, and `reducedMotion` support.
- Streamlined the UI around single-pet usage by removing the **Adopt another robot** menu entry, modal UI, IPC handler, and renderer wiring (existing multi-pet state compatibility remains intact).

### 2. Personality Traits, Stats & Sleep/Wake Rhythm
- **Stats**: `energy`, `hunger`, and `mood` (`0–100`) drift over time via pure `applyDecay` (startup + `60s` tick), with visual cues (half-closed/dimmed eyes, hunger thought bubble).
- **Traits**: `chatty`, `clingy`, `grumpy`, `curious`, and `chill` evolve from interactions and shape both system-prompt voice (`buildPersonalitySummary`) and eye hue (`TRAIT_HUES`).
- **Time-of-Day Rhythm**: Local-time periods (`morning`, `midday`, `afternoon`, `evening`, `night`, `late_night`) scale walk speed, energy decay, eye brightness, idle bob speed, and prompt context; `4–5` minute inactivity sleep and auto-wake rhythm.

### 3. Chat, Memory & Serialized LLM Queue
- Default local Ollama model updated to **`qwen2.5-coder:7b`** with `num_ctx = 8192`, startup pre-warm, and per-mode temperatures (optional Gemini cloud fallback).
- Expandable chatbox with `/clear` command, higher input limits, per-pet chat history (`recentMessages`), fact extraction (`userName`, `likes`, `notes`), and streaming typewriter replies.
- **FIFO LLM Queue**: `enqueueLlmRequest` / `pumpLlmQueue` serialize requests (`1` in-flight at a time, `10s` timeout) so background/proactive calls cannot interleave; user messages jump to the front and abort in-flight banter.

### 4. Activity Awareness & Caret-Only Text-Line Avoidance
- **ProactiveEngine**: Evaluates `return-from-away`, `hunger-critical`, `late-night-checkin`, `boredom`, and `long-focus` with first-run grace (`24h`), hourly/daily caps, global cooldown, DND overrides, and backoff on dismissals.
- **Opt-In Activity Awareness (`v9`)**: `activity/analyzer.js`, `gate.js`, and `sampler.js` classify active apps/sites, redact titles/emails/URLs/paths/digits, enforce quiet hours and cooldowns, and skip polling when gated.
- **Caret-Only Text-Line Avoidance (`awareness/caretAvoidance.js`, `awareness/ps-host.js`)**:
  - Anchors strictly to active Win32 text carets (`GetGUIThreadInfo`/`rcCaret`) and modern app caret detection via the existing persistent PowerShell host—never reacts to normal mouse hovering or cursor proximity, and never logs or persists caret coordinates or text.
  - When overlapping the active typing line, Cybercat smoothly glides diagonally upward (up-left/up-right, falling back to straight up) with cooldown/anti-loop protection and `reducedMotion` support.
  - Persistent **Avoid text cursor** checkbox (`settings.avoidTextCaret`) in the tray/context menu toggles immediately without restart.

### 5. Coding Helper Bundle (Opt-In, Default OFF)
All coding shortcuts are inert when `coding.enabled` is `false` (and individually gated by feature flag):
- **Prompt Enhancer (`Ctrl+Alt+P` / `/review [draft]`)**: Rewrites vague prompts into directly usable prompts (`Improved prompt:` + optional `Added:` line + at most one clarifying question), merges Turn-2 answers into `Updated prompt:`, enforces an anti-artifact guard (blocks code/template loops), strips `Added:`/`Optional:` lines on one-click copy, and supports follow-ups (`shorter`, `add examples`, `add vibe`, `more specific`, `add format`, `add constraints`, `why`, `compare`, `expand`, `save`, `save as <title>`, `/clear`, `/exit`, `done`).
- **Prompt Library (`Ctrl+Alt+Shift+P`)**: Local search/save/delete manager (100-entry cap; plaintext warning for secrets).
- **Command Pad (`coding/commandPad.js`)**: Keyboard-first, compact command palette sized for `520×520` with subsequence fuzzy search, AND-tokenized `#tag` filtering, ranked ordering + frecency tie-breaking, pinning (`Ctrl+P` / star click), Pinned/Recent/Frequent sections, top-8 instant `1–8` activation, full scrollable list (up to 100 entries) with hover/scroll-only scrollbar chrome, `Enter` copy / `Shift+Enter` insert / `Del` delete with confirmation, and inline preview.
- **Rubber Duck (`Ctrl+Alt+D`)**: Single short clarifying question (`<= 15` words) per turn (`just tell me` solves; `solved`/`got it`/`Esc` exits).
- **Explain Clipboard (`Ctrl+Alt+E`)**: Preview-confirmed plain-language explanation with explicit `allowCloudFallback` + per-request cloud gate (`coding/cloudGate.js`).
- **Focus Timer (`Ctrl+Alt+F`) & Daily Journal (`Ctrl+Alt+J`)**: Focus suppression (`focusSuppress.js`) except 20-20-20 break-due / critical hunger, and derived-only daily wrap-ups (no titles, URLs, emails, or paths; max 30 days).

### 6. Tactile Interactions, Mini-Game & UX Polish
- **GestureRecognizer**: Single click (chat), double click (**Catch the spark** mini-game with persistent `miniGameBest`), drag (window/territory repositioning without drag flicker), and petting (`>=3` horizontal stroke reversals → `purr` + mood boost).
- **Fish Snack Feeding (`Ctrl+Alt+S`)**: Replaced the original blocky cookie snack with a draggable fish snack; dropping near the pet triggers eating or `"I'm full."` refusal when `hunger < 20`.
- **Reliability & Menu Polish**: Top-of-file global `EPIPE`/closed-stream guard, temporary window focus on tray/context menu open so Windows dismisses menus on outside clicks, and CSS `line-clamp` compatibility.

---

## Verification & Recent Commits

- **Unit tests:** `node --test test/coding.test.js test/activity.test.js` → **41 passed, 0 failed**.
- **Recent commits (`HEAD` = `91abb18`):**
  - `91abb18` Fix caret avoidance detection for modern apps and prevent retreat loops
  - `81d2393` Add caret-only text-line avoidance with tray toggle
  - `d850c2c` Allow scrolling the full Command Pad list while keeping top-8 workflow compact
  - `80957cb` Upgrade Command Pad into a keyboard-first, zero-scroll command palette
  - `4cfd8d2` feat(ui): add prompt copy button, fix menu dismiss, and remove adopt option
  - `6ad4e4f` / `c9dd6f6` Convert prompt coach to prompt enhancer and streamline entry UX
  - `e3440d1` Replace blocky cyber cat snack with a fish
  - `372705c` Add `/clear` command, expandable chatbox, and higher input limits
  - `a723370` Switch Ollama default model to `qwen2.5-coder:7b` with `8192` context
  - `c85bfa6` feat(coding): add opt-in coding helper bundle and Prompt Coach
  - `47ccb60` Add Cybercat model, rename from Bolt, optimize render loop, and fix drag flicker
