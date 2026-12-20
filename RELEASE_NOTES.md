## 1.1.97

- Deliver direct Foundry rolls faster with RollSight 2.0.1.
- Restore public replay previews for Foundry-requested rolls and keep private rolls scoped to their original prompts.

## v1.1.96 - 2026-12-16

- Fixed queued chat rolls and quick character-sheet checks getting stuck on “RollSight could not verify who can see this roll.” RollSight now fills the waiting RollSight dice prompt when Foundry determines the audience after rolling. Foundry applies the modifiers and controls who sees the result.

Update **RollSight Real Dice Reader** in Foundry's Add-on Modules, relaunch the world and refresh player tabs. Keep RollSight desktop 2.0.0 installed.

## v1.1.94 - 2026-11-30

- d10p → d10%.

## v1.1.93 - 2026-10-10

- Cancelling a physical-dice request restores the original Foundry chat card. The connection panel shows whether a roll was delivered through chat, a dice prompt, or ignored after cancellation.
- Chat-only and repeated rolls preserve their delivery status and replay behavior across reconnects and retries.

Update the Foundry module and reload the world and player tabs. This release pairs with desktop 1.2.13 for the cancellation and chat-delivery fixes.

## v1.1.92 - 2026-10-04

- Foundry `/stream` chat now hides RollSight replay labels, controls and animations, including older replay markup. Roll results remain visible.
- Regular Foundry chat keeps each player's replay preference. Separate OBS replay overlay URLs are unchanged.

Update the Foundry module and refresh the OBS `/stream` Browser Source cache. No desktop update or manual Chromium preference change is needed.

## v1.1.91 - 2026-10-04

- Choose combat-turn scenes from a list fetched directly from OBS. Exact names and spaces are preserved; missing saved scenes are flagged before saving.
- Scene control supports local-network HTTP Foundry URLs and OBS Browser Sources with Advanced or Full access.
- Setup guidance now explains permissions for each Foundry Browser Source, operator selection, pause/resume and settings saved between sessions.

Update the module, reload the GM window, and refresh the OBS `/stream` Browser Source cache. Set Page permissions to Advanced or Full access on each Foundry Browser Source, including `/game` and `/stream`. No desktop update or OBS WebSocket setup is required for native Browser Source control.

## v1.1.90 - 2026-10-01

- A saved legacy extension setting now warns that cloud reception is paused. **Use cloud reception** restores cloud delivery without discarding the saved table link.
- Roll replays stay collapsed by default for new client settings; viewers can expand them when needed. Existing client preferences remain in place.
- OBS turn switching and the connection panel handle delayed timers and narrow screens more reliably.

Update the Foundry module and reload the world. Refresh the OBS browser source if you use it.

## v1.1.89 - 2026-09-30

- Replays now appear in Foundry's `/stream` chat view used by OBS Utils and expand automatically for the broadcast.
- Stream viewers can display replays without connecting as a RollSight dice sender. Hidden roll contents remain hidden.

Update the Foundry module, reload the world, and refresh the OBS browser source. No RollSight desktop update is required.

## v1.1.88 - 2026-09-30

- Choose **Let Foundry Roll** for electronic dice, or **Cancel Roll** to stop the requested roll.
- Improved replay delivery when multiple players roll at the same time, with recovery from temporary connection and chat-post failures.
- Replays that are still uploading retry their preview instead of staying stuck after a brief interruption.

Update the module to 1.1.88 and RollSight desktop app to 1.2.9, then reload player browser tabs. Cancelling a roll does not reverse resources a game system already spent before opening its roll prompt.

## v1.1.87 - 2026-09-24

New roll requests automatically receive physical dice, including damage rolls following an attack. The extra “Use this roll” and “Stop receiving dice” buttons have been removed.

The RollSight prompt prominently shows only the physical dice still needed, without the modifiers Foundry applies. When several prompts are open, the newest receives dice first; earlier prompts resume when it closes. Extra dice from a single throw never spill into another request.

Update the module in Foundry Setup, then reload the world and player browser tabs. No desktop update is required.

## v1.1.82 - 2026-09-05

- **Cloud room:** Long-poll `/events` (hold empty queues ~20s, reconnect immediately) instead of 500ms short-poll. Cuts idle Vercel/Supabase volume ~40×; rolls still return as soon as they are published.

## v1.1.81 - 2026-03-31

- **Two d20s, one RollSight send:** Chat shows **Advantage** / **Disadvantage** buttons; choosing one evaluates `2d20kh1` or `2d20kl1` with the physical values (replay preserved). **Legacy:** two separate unsolicited `1d20` within ~3.8s still support **Ctrl** / **Alt** on the second delivery.
- **Module settings:** **Auto Expand RollSight Replays** — per-user client toggle (default on); replay retry settings unchanged.
- **Replay appearance:** CSS and `roll-proof-html` tweaks for the roll replay block.

## v1.1.77 - 2026-03-31

- **Reload / refresh:** Last processed cloud relay `since_seq` and desktop bridge `since` cursor persist in `localStorage` (per bearer / bridge URL) so reloads do not re-deliver the full historical queue.
- **RollSight dialogs:** Wait prompts treat **Cancel** and **window close** as cancel — no implied digital completion.
- **Replay in chat:** Replay blocks auto-expand; supplement delay and `renderChatMessageHTML` hooks improved for contextual rolls.
- **D&D 5e / Midi-QOL:** `Roll.evaluate` patches **core Roll**, `CONFIG.Dice.rolls`, **`CONFIG.Dice.D20Roll` / `DamageRoll` / `BasicRoll`**, plus delayed re-patch at **500ms–20s** after integration start for late-loaded systems.
- **Two physical d20s (no resolver):** Within ~3.8s, **Ctrl** on the second die → `2d20kh1`, **Alt** → `2d20kl1` (RollSight values only); otherwise separate single d20 posts.
- **Desktop app:** Foundry **roll request** dialog close → cancel; **Windows** camera **5s** stall watchdog reopens the device if the pipeline stops emitting frames.

## v1.1.72 - 2026-03-28

- **Module settings UI:** Removed the large “Get my RollSight player code” block; the inline sync button next to the player code field already runs the same request.

## v1.1.71 - 2026-03-28

- **Fix:** Removed duplicate `const self = this` in the post-`ready` callback (same scope) that caused `SyntaxError: Identifier 'self' has already been declared` and prevented `rollsight.js` from loading.

## v1.1.70 - 2026-03-28

- **Debug logging (module setting):** Cloud relay diagnostics — why polling did not start (desktop bridge on vs missing bearer), masked bearer + URL when polling starts, HTTP errors (incl. throttled 401 hint), per-poll event summaries, unhandled envelope shapes, `handleRoll` entry + recipient mismatch, when no RollResolver consumed the roll, when chat fallback is disabled.

## v1.1.69 - 2026-03-27

- **Foundry v12:** Load `rollsight-settings.js` as a classic **`scripts`** entry (not `esmodules`) so hooks and schema registration run before `init` / `setup` instead of after (late ES modules skipped `Hooks.once("init")` and never attached the settings UI).
- **`renderApplication` fallback:** When the app is `SettingsConfig`, run the same player-code UI mount as `renderSettingsConfig` (covers v12 vs v13 differences).
- **Broader player field selector:** `name*="cloudPlayerKey"` so alternate Foundry name mangling still matches.

## v1.1.68 - 2026-03-27

- Player code field in module settings is **display-only**: `readOnly`, blocks paste/cut/drop/`beforeinput` edits; still selectable for Ctrl+C. Supports `input` or `textarea` from Foundry.

## v1.1.67 - 2026-03-27

- **Module settings UI:** Mount Copy / Refresh / “Get my player code” / GM link using the **live settings sheet** (`app.element`), not only the partial `html` from `renderSettingsConfig` (fixes missing controls on Foundry v13 tabbed settings).
- Retry mount on `requestAnimationFrame` and at **0 / 50 / 150 / 400 / 800 ms** so lazy-rendered module tabs still get the extras.
- If no `.form-group` wraps the player code field, insert the button **after the input** (layout fallback).

## v1.1.66 - 2026-03-27

- Module settings: prominent **Get my RollSight player code** button under the player code field (same action as the sync icon), with loading state and clearer error logging when the server returns non-JSON.

## v1.1.65 - 2026-03-27

- **Settings UI: cloud only** — hide Use RollSight on this browser, desktop bridge + URL, and Cloud API base (still stored internally with defaults).
- **Player code** — use robust Foundry user id (`_getFoundryUserIdForCloud`), re-fetch when Module Settings opens, log failed `/player-key` responses to the console. Do not poll cloud with the world’s 8-char table code (player code required).
- **Startup log** — drop extension probe; messages describe cloud vs optional desktop bridge only.

## v1.1.64 - 2026-03-27

- **Player codes for everyone (incl. GM):** the cloud API expected a UUID for `foundry_user_id`; Foundry uses short random ids (e.g. 16 chars). The website `/rollsight-room/player-key` route now accepts real Foundry user ids — deploy the site for this fix to apply in production.
- **Cloud table link is internal only:** `cloudRoomKey` is no longer shown in Configure Settings. GMs use **Link this world to RollSight cloud**; only the **8-character player code** is shown for pasting into the RollSight app.

## v1.1.63 - 2026-03-27

- **Split entry script:** `rollsight-settings.js` loads **first** with **no imports** — it only calls `game.settings.register`. If `rollsight.js` fails while importing `socket-handler.js` / etc., Foundry previously never ran any registration code; settings were empty.
- **Main logic:** `rollsight.js` now only starts `RollSightIntegration` after it can read `playerActive` (schemas exist), and attaches the settings UI hook separately.

## v1.1.62 - 2026-03-27

- **Critical:** `tryRegisterRollSightSettings` previously set “registration done” even when `registerRollSightSettings()` returned early (no `game.settings` yet), so **retries never ran** and the module could register **zero** settings (empty Configure Settings sidebar).
- **Return value:** `registerRollSightSettings()` now returns `true` only after all settings + hooks are registered; otherwise `false`.
- **Retries:** Timed retries at 0 / 50 / 150 / 400 / 1000 / 2500 ms if the first hook fires too early.
- **In-flight guard:** Avoid concurrent double-registration from overlapping timeouts.
- **Post-ready:** If `game.ready` is already true when `init()` runs, run the former `ready` callback on the next microtask (idempotent guard) so `Hooks.once('ready')` is not missed.

## v1.1.61 - 2026-03-27

- **Fix empty module settings (v12):** Register settings on both **`init` and `setup`** (once). If the module script loads after `setup` has already fired, `Hooks.once("setup")` never runs and **no options appeared**.
- **GM cloud table code:** **`cloudRoomKey`** is a **visible world setting** (“Cloud table code (GM)”) with **Copy** + readonly field; **`restricted: true`** when supported so only gamemasters should change it. **Register cloud table** still fills this field and updates the open settings form.

## v1.1.60 - 2026-03-27

- **Foundry v12 (primary):** Revert v13-only tweaks that hurt v12: settings use primitive **`Boolean` / `Number`** again, and registration runs on **`setup` only** (v12 lifecycle). v13-oriented **`BooleanField` / `NumberField`** and **`init`** registration are removed.
- **Kept:** `cloudRoomKey` **`hint`** (helps v13 if you upgrade later), **`cloudRoomKey` registered last**, and defensive **`renderSettingsConfig` / registration** error logging.

## v1.1.59 - 2026-03-27

- Superseded by **v1.1.60** for v12 hosts (1.1.59 used DataField types and `init` registration targeted at v13).

## v1.1.58 - 2026-03-27

- **Foundry v13 settings:** The hidden world setting `cloudRoomKey` now includes a `hint` string. v13 treats setting config as strict; omitting `hint` caused `game.settings.register` to throw and **no RollSight module options appeared** in Configure Settings.

## v1.1.44 - 2026-03-26

- **RollSight cloud room:** World setting for a shared `rs_…` room key; polls `rollsight.com` so physical rolls reach the table without the browser extension or local HTTP bridge (Forge-friendly). **Create RollSight room** button for GMs. Desktop bridge polling is skipped when a cloud key is set.

## v1.1.40 - 2026-03-22

- **Roll replay GIF retry:** If the proof GIF 404s while upload is still finishing, the module polls with cache-busting while the replay panel is open until the image loads (capped attempts).
- **`renderChatMessage`:** Binds retry on `.rollsight-roll-replay-details` even when the block already exists so re-renders still recover from late-ready files.
- **`/roll` fallback:** Shortened replay text in the description to **RollSight replay:** + URL.

## v1.1.38 - 2026-03-22

- **Roll replay panel:** After expanding **Roll replay**, a short hint explains chat-sized preview vs full size. The GIF is wrapped in a link (click image or **Open full-size replay in browser**) to open the same GIF URL in a new tab at native resolution.

## v1.1.37 - 2026-03-22

- **Stock roll card preserved:** Roll replay is stored on **`flags.rollsight-integration.rollReplayPayload`** and appended in **`renderChatMessage`** under `.message-content` (fallback: `section.content`), not merged into `content` (which hid core/system dice UI).
- **Chat `/r` + unrendered RollResolver:** Replay is now queued when injection completes even if the resolver was not rendered (`resolverNotRendered`), so `/r 1d20` + RollSight gets a replay row like sheet rolls.
- **Collapsed by default:** Replay is a **`<details>`** summary “Roll replay” (closed until expanded). Inline `<img>` + link stay inside the panel.

## v1.1.36 - 2026-03-22

- **Rename Roll proof → Roll replay** (UI strings, link text, `/roll` fallback description).
- **Numeric result with replay:** When `content` is set, Foundry v12 often hides the dice card — the message now includes an explicit **`formula → total`** line above the replay block.
- **GIF on the card:** The replay `<img>` is always in the message body (not hidden inside a closed `<details>`). While upload is pending, the same URL loads when the file appears; Supabase direct URLs in payloads are rewritten to **`https://www.rollsight.com/rp/…`** for `<img>` and links when possible.

## v1.1.35 - 2026-03-22

- **Roll proof visible on Foundry v12 roll cards:** The proof block is merged into **`content`** (including `ChatHandler.createRollMessage` and the `preCreateChatMessage` attach hook). Foundry v12 often **does not show `flavor`** on dice roll messages, so proof could appear only in the browser console before.
- **Back-to-back rolls / chat debounce:** `_rollFingerprint` now includes `roll_id`, `roll_proof_url`, or desktop-bridge queue timestamp (`_rollsightBridgeTs`) so identical formula/total rolls still post. Same logic in `rollsight.configure-roll-interception.js`.

## v1.1.33 - 2026-03-22

- **Roll proof in chat (RollSight GIF):** When RollSight sends a `roll_proof_url`, the module appends a **collapsible “Roll proof”** section to the **same** chat message as the roll (not a separate line by default). Expanding it shows the proof as a **native animated GIF** (`<img>`). Styling matches a compact footer row (summary line + chevron); new stylesheet `styles/rollsight-roll-proof.css` is registered in `module.json`.
- **System / Forge rolls (`Roll#toMessage`):** A `preCreateChatMessage` hook merges roll-proof HTML into the outgoing message (see v1.1.35: **`content`**, not `flavor`, for v12 visibility). **`_queueRollProofForNextChatMessage`** queues attach; if nothing matches within ~4.5s, a **fallback** chat message is still created with the same collapsible block in **`content`**.
- **Pending uploads:** If `roll_proof_pending` is true, the panel shows the note and link only (no `<img>`) until the file is ready.
- **Direct `ChatHandler.createRollMessage` (unprompted / fallback chat):** Roll proof is still embedded in **`flavor`** via shared helper **`roll-proof-html.js`** (`buildRollProofFlavorHtml`). **`_clearRollProofAttachQueue()`** avoids double attach when this path runs.
- **`/roll` command fallback:** If direct message creation fails, the `/roll … # …` path still adds only a **text** URL + note in the description (no collapsible HTML on that card).

## v1.1.30 - 2026-03-21

- **Chat `/r` post:** `resolver.roll` after fulfillment could lack `toMessage` (not a Roll instance). Resolve posting roll via `_rollForChatToMessage` (prefer original formula roll, else `Roll.fromJSON`). `_ensureRollEvaluatedForChat` + ChatHandler guard satisfy v12 `ChatMessage` validation (“rolls must be evaluated”). Avoids `Cannot read properties of undefined (reading 'id')` when create fails.

## v1.1.29 - 2026-03-21

- **Desktop bridge / Windows:** If the module setting used `http://localhost:8766`, Foundry’s fetch could target IPv6 `::1` while RollSight’s bridge binds **IPv4 127.0.0.1 only**, so polls never reached the queue (no “Received roll” logs). `_getDesktopBridgeBaseUrl()` now normalizes `localhost` and `::1` to `127.0.0.1`. Setting hint updated.

## v1.1.28 - 2026-03-21

- **Chat rolls not appearing:** `toMessage` was skipped when `roll.total` was still undefined (only `_total` set). We always attempt `toMessage`, run a non-interactive `evaluate()` when needed, and fall back to `ChatHandler.createRollMessage` on failure.
- **Concurrent `/r` (e.g. two `/r 2d20kh`):** A single `_correctedRollForEvaluate` caused `preCreateChatMessage` to apply the wrong correction or miss a match so the message had no usable roll data. Pending chat injects now push a **FIFO `_chatRollCorrectionQueue`** (matched by normalized formula); `preCreateChatMessage` dequeues the matching entry; `Roll.evaluate` patch finds the matching correction in the queue.

## v1.1.27 - 2026-03-20

- Foundry chat `/r` race: after one manual roll finished, a new `/r` could stop receiving RollSight dice because the **previous** session’s `finally` cleared global `_pendingChatResolver` and removed the **new** roll from `Roll.RESOLVERS`. Each chat session now owns a `chatOutcomeSession` token; `toMessage` uses this invocation’s `resolver`/`roll` only; `finally` only clears global pending when it still matches this session, while always deleting **this** session’s `roll` from the map.

## v1.1.26 - 2026-03-21

- Published to rollsight-integrations: desktop bridge, manifest cleanup, chat `2d20 kh` normalize, partial 2d20 inject fix, bridge poll backoff
- acc842f Foundry module: normalize 2d20 kh chat formulas; defer kh/total until all dice filled (v1.1.26)

## v1.1.23 - 2026-03-20

- 56fc162 Foundry: desktop bridge polling for desktop app (no browser extension)

## v1.0.83 - 2026-02-02

- (no Foundry module changes detected)

## v1.0.84 - 2026-02-02

- (no Foundry module changes detected)

## v1.0.93 - 2026-02-02

- (no Foundry module changes detected)

## v1.0.94 - 2026-02-02

- (no Foundry module changes detected)

## v1.0.95 - 2026-02-03

- (no Foundry module changes detected)

## v1.0.96 - 2026-02-03

- (no Foundry module changes detected)

## v1.0.97 - 2026-02-03

- (no Foundry module changes detected)

## v1.0.98 - 2026-02-03

- (no Foundry module changes detected)

## v1.0.99 - 2026-02-03

- (no Foundry module changes detected)

## v1.0.100 - 2026-02-03

- (no Foundry module changes detected)

## v1.0.101 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.1 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.2 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.3 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.4 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.5 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.6 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.7 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.8 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.9 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.10 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.11 - 2026-02-03

- (no Foundry module changes detected)

## v1.1.12 - 2026-02-04

- (no Foundry module changes detected)

## v1.1.13 - 2026-02-04

- (no Foundry module changes detected)

## v1.1.14 - 2026-02-04

- (no Foundry module changes detected)

## v1.1.15 - 2026-02-04

- (no Foundry module changes detected)

## v1.1.16 - 2026-02-05

- 05206fb Beta Release 1

## v1.1.17 - 2026-02-05

- (no Foundry module changes detected)

## v1.1.18 - 2026-02-05

- (no Foundry module changes detected)

## v1.1.19 - 2026-02-05

- (no Foundry module changes detected)

## v1.1.20 - 2026-02-05

- (no Foundry module changes detected)

## v1.1.21 - 2026-02-05

- (no Foundry module changes detected)

## v1.1.57 - 2026-03-27

- 4c7dec6 Cloud relay: player codes, per-player publish, idempotent Supabase SQL
## v1.1.95 - 2026-12-14

- da1d65d73 Release RollSight 2.0.0
- 7dfe6d857 Prepare RollSight 1.2.23 with hosted dice atlases and premium 3D workflows
- 7ac6500bc Migrate active GitHub references to RollSight and preserve repository trust
- f28b9909f Prepare Foundry 1.1.93 delivery compatibility candidate
- af4aec46f Restore Foundry chat after cancellation and make delivery outcomes visible

