# Robot Commands Reference

All slash commands below are entered directly in the robot's chat input (`#chat-input`) and apply to the currently active robot (`Talking to: <name>`), unless noted as global.

---

## Memory & Traits

| Command | Description | Arguments / Values |
| :--- | :--- | :--- |
| `/clear` | Clears the chat messages and `recentMessages` for the active robot while keeping remembered user facts. | — |
| `/forget me` | Clears remembered user facts (`userName`, `likes`, `notes`) and `recentMessages` for the active robot. | — |
| `/traits` | Prints a table of the active robot's current personality trait values. | — |
| `/trait set <name> <0..100>` | Sets a personality trait on the active robot and saves immediately. | `name`: `chatty`, `clingy`, `grumpy`, `curious`, `chill`<br>`value`: `0`–`100` |
| `/trait simulate <preset>` | Applies a preset trait delta to the active robot for testing. | `preset`: `week-chatty` |

---

## Time-of-Day

| Command | Description | Arguments / Values |
| :--- | :--- | :--- |
| `/time` | Prints the current local time period, next transition countdown, effective sleep threshold, and walk speed multiplier. | — |
| `/time override <HH:MM>` | Pins the session clock (in-memory only, cleared on restart) to test time-of-day behavior and voice shifts. | `HH:MM` (`00:00`–`23:59`) or `clear` / `reset` |
| `/sleep` | Puts the active robot into manual sleep mode until woken up. | — |
| `/wake` | Wakes the active robot up from manual or automatic sleep. | — |

---

## Proactive Messages & Banter

| Command | Description | Arguments / Values |
| :--- | :--- | :--- |
| `/proactive` | Shows DND status, first-run grace remaining, global cooldown, hourly/daily budgets, and per-event cooldowns for the active robot. | — |
| `/proactive force <event-id>` | Immediately triggers a proactive thought bubble (or companion banter) ignoring cooldowns, while still respecting DND/budgets. | `event-id`: `return-from-away`, `hunger-critical`, `late-night-checkin`, `boredom`, `long-focus`, `banter` (requires 2 robots) |
| `/proactive off [minutes]` | Enables or clears a temporary in-memory Do-Not-Disturb override for proactive messages and banter. | `minutes`: number (defaults to `60`), or `clear` / `off` / `0` |

---

## Screen Awareness

| Command | Description | Arguments / Values |
| :--- | :--- | :--- |
| `/awareness` | Prints the latest probe state (`app`, `title`, `fullscreen`, `meeting`, `idle`, `confidence`), coding streak, active behaviors, and last 5 ticks. | — |
| `/awareness force <mode>` | Pins a simulated screen-awareness state in memory for testing (cleared on restart). | `mode`: `meeting`, `fullscreen`, `working`, `idle`, `code`, `clear` (`reset` / `off`) |

---

## Global Shortcuts & Controls

| Shortcut / Gesture | Action |
| :--- | :--- |
| `Ctrl+Alt+S` (`Cmd+Alt+S`) | Spawns a draggable snack sprite (`Give Cybercat a snack`). |
| `Ctrl+Alt+B` (`Cmd+Alt+B`) | Recovers the window onto the primary display (`Bring Cybercat back`) and overrides meeting hide until the next tick. |
| `F12` | Toggles the diagnostics debug overlay (when focused; also available in tray). |
| `Esc` | Closes the open chat bubble, mini-game modal, or adopt modal. |
| Single click on robot | Opens chat with that robot (or focuses chat if already open). |
| Double click on robot | Opens the **Catch the spark** mini-game for that robot. |
| Drag robot | Moves the window (1 robot) or moves that robot within the territory (2 robots). |
| Rapid back-and-forth strokes on robot | Pets that robot (`purr`, happy squint, mood boost). |
| Right-click on robot | Opens context menu targeting that robot (`Talk to <name>`, `Put <name> to sleep` / `Wake <name> up`, `Remove <name>`, `Adopt another robot`, `Activity awareness`, settings). |
| Activity bubble (`why?` / `×`) | `why?` shows event type, coarse category, and duration; `×` mutes that category until tomorrow. |

---

## Coding Helper (Opt-In, All Default OFF)

Configure via Tray / Right-Click -> **Coding helper** -> **Coding helper settings...** or by typing `/coding` in chat. Global shortcuts below are registered **only** when `coding.enabled` and that feature's flag are both `true`.

| Command / Shortcut | Action |
| :--- | :--- |
| `/coding` | Opens the Coding helper settings panel. |
| `/review` | Enters Prompt review using clipboard preview (requires preview confirm). |
| `/review <text>` | Enters Prompt review directly with `<text>` as the prompt draft. |
| `Ctrl+Alt+D` | Toggles Rubber Duck mode (one clarifying question `<= 15` words; say `just tell me` to solve, `solved` / `got it` / `Esc` to exit). |
| `Ctrl+Alt+E` | Explain clipboard (reads clipboard on hotkey -> shows preview `[Explain]` / `[Cancel]`; Ollama first, explicit confirm before Gemini cloud). |
| `Ctrl+Alt+F` | Starts/stops a Focus Session (mutes chatter except 20-20-20 break-due prompt). |
| `Ctrl+Alt+J` | Opens the copyable Daily Coding Journal (derived categories, durations, session/break/review counts only). |
| `Ctrl+Alt+P` | Prompt Coach review (reads clipboard on hotkey -> preview `[Review]` / `[Cancel]`; supports `shorter`, `add examples`, `more specific`, `add format`, `add constraints`, `why`, `expand`, `compare`, `save`, `save as <title>`, `done`). |
| `Ctrl+Alt+Shift+P` | Opens the Prompt Library picker (`Saved prompts are stored locally as plaintext — don't save secrets`). |
