# hoodtronik fork notes

Fork of `leancoderkavy/premiere-pro-mcp`. Branch `hoodtronik/sync-1.31` = upstream v1.31.0 plus the patches below.
The pre-sync state (v1.14.7 + 5 local commits) is kept on `backup/pre-sync-1.31-20261118` and `fix/rename-clip-gap-safe`.

## Local patches vs upstream 1.31.0 (2026-11-18)

| Old fork commit | Status in 1.31 |
| --- | --- |
| 8e58c361 QE `addTracks` positional signature | Covered upstream (positional call + readback). OPEN: upstream maps audio type 1 = stereo, 0 = mono (measured on 25.2); the fork measured the opposite on 26.x (0 accepted stereo, 1 rejected it). Kept upstream's mapping; check `add_tracks` live on 26.5.2. |
| adc09b46 `rename_clip` via `TrackItem.name` | Covered upstream (same fix, with readback). Not ported. |
| 7725d096 `apply_effect` matchName + `probe_effect` | Ported: `src/tools/effect-resolve.ts` (plugin-cache matchName lookup), spacing/case-insensitive catalog match, read-only `probe_effect`. Upstream already verifies the add by component readback. |
| 5364203a `'Section/Name'` effect property paths | Partly upstream (`property_index`, ambiguity refusal). Ported the `Section/Name` path resolution into `__resolveProperty` and `section`/`path` fields in `get_effect_properties`. |
| 2915ba5d `link_clips_by_start` | Ported, rewritten in upstream style: deselects the whole sequence before each `linkSelection()`, skips groups already linked, and verifies every group with `getLinkedItems()`. |

Also new in the fork: `get_clip_links` now reports Premiere's real link group (`getLinkedItems`) in `linkedClips`; upstream's same-source/same-start heuristic (which can never show a WAV from another file) moved to `sameSourceClips`.

## Bridge directory on this PC

Since ~1.2x the server and the CEP panel refuse a bridge folder that untrusted accounts can write to. On this PC `%LOCALAPPDATA%\Temp` grants `Everyone: Full control` (plus three foreign SIDs), so the default `%TEMP%\premiere-mcp-bridge` is refused and the server exits with "Fatal error". Use a private folder, e.g. `PREMIERE_TEMP_DIR=C:\Users\hoodt\AppData\Local\premiere-mcp-bridge`, set for BOTH the MCP server (client config env) and the panel (user environment variable before starting Premiere, or the panel's bridge-folder field).
- `docs/supported-actions.md` is left at upstream's published counts (453 core tools) so `tests/release-metadata.test.ts` passes; the fork registers 2 more (`link_clips_by_start`, `probe_effect`), so `npm run docs:supported-actions:check` reports it stale by design.

## 2026-11-18 live findings (Premiere 26.5.2, new bridge folder)
- Bridge folder: v1.31 refuses a bridge dir whose parent grants write to untrusted identities. This PC's %TEMP% grants Everyone Full control, so we run with `PREMIERE_TEMP_DIR=C:\Users\hoodt\AppData\Local\premiere-mcp-bridge` (user env var for the CEP panel + `.mcp.json` env for the server; folder ACL = owner, SYSTEM, Administrators only).
- `linkSelection()` silently does nothing when a selected clip already belongs to another link group (a video clip with its own linked audio). `link_clips_by_start` now pulls existing partners into the group, unlinks the union (needs every member selected), then links the union, and restores the original groups if the relink fails. Verified live: video + its audio + a separate WAV -> one read-back-verified group.
- After any failed mutation the CEP bridge sets HOST_RECOVERY_REQUIRED: `inspect_operation_recovery` then `acknowledge_operation_recovery` with the returned revisions.
- Live passes: ping, create_project, import_media, create_sequence_from_clips, add_tracks (stereo/mono mapping not yet checked), overwrite_clip on an audio track (no ripple), rename_track, unlink_selection, link_selection, link_clips_by_start, get_clip_links.

## 2026-11-25 sync
Merged upstream/main (14 commits past v1.31.0: KAV-441 CEP preflight refusals preserved as not_applied, closed-project-shell refusals, dependency bumps). No CEP panel change, no redeploy needed. `tests/bridge/refusal-preservation.test.ts` fails on this PC only because its temp bridge dir sits under %TEMP% (Everyone: Full control), the same ACL refusal as above; not a code regression.

## 2026-12-11 sync (branch hoodtronik/sync-1.33)
Merged upstream/main (89 commits, v1.31.0 -> v1.33.0). One conflict in `src/tools/effects.ts` (apply_effect catalog scan): kept the fork's loose-name `qeVideoCatalogMatch()` with upstream's `__refuse`. Fork test fixes: `tests/tools/project-manager.test.ts` (native Windows destination path from our consolidate patch), `tests/tools/extension-actions-gate.test.ts` (+2 fork tools). Full suite on this PC: all failures left (87) are the %TEMP% ACL refusal described under "Bridge directory on this PC"; none from the merge. The CEP panel changed upstream (12 files): redeploy the panel before the next Premiere session.


## 2026-12-12 capture_app_window ("eyes", Ilyas's 12-11 ask)
New fork tool `src/tools/window-eyes.ts`: Win32 PrintWindow (PW_RENDERFULLCONTENT) capture of Adobe Premiere Pro's
visible top-level windows - main frame, floating panels, OPEN third-party plugin editors (FabFilter/Waves) - to PNG,
no mouse move, no focus change, local-only (never the bridge). `list: true` enumerates hwnd/title/size; capture by
unique title substring or hwnd; `process_name` widens to another app on request. PowerShell Add-Type C# runner,
injectable for tests (`tests/tools/window-eyes.test.ts`). Registered in server.ts; gate-test counts now +3
(`link_clips_by_start`, `probe_effect`, `capture_app_window`). Verified live on Premiere 26.x: 3-window list +
3456x1408 main-frame PNG (`artifacts/eyes_live_main.png`). Known limit: a floating plugin editor is capturable only
while its window is open; a minimized window is refused.

## 2026-12-25 sync (branch hoodtronik/sync-1.33)
Merged upstream/main (18 commits past 1.33.0: preflight refusals no longer lock later edits, MSIX AppData bridge split, npm audit bumps). Only conflict: package-lock.json (took upstream's). No CEP panel change.
Fork fixes, both hit live on Premiere 26.5.2 the same day:
- `create_sequence_from_clips`: Premiere cuts a name at its last dot ("AD_v2.0" -> "AD_v2"); the tool now puts the requested name back before verifying.
- `save_project_as` with `expected_project_path`: the save happened but the guard then answered for the new project ("nothing was changed"). A target file written during the call now returns `committed_unverified`, not a refusal. Why the guard runs again after the switch is not known.
- Tool-count tests raised by one for our `capture_app_window`.
Running the suite on this PC: set TEMP/TMP to a private folder (`C:\Users\hoodt\.pmcp_test_tmp`), or ~90 tests fail on the bridge folder permission check.
