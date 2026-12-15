# Project memory

## Product intent & audience

- Freight/logistics web app: lane/quote management with Mass Update view, lane filtering (origin/destination/border-crossing cities), partner accounts, shippers, BCO/partner entities.
- Supabase backend (Postgres tables like `cities` with `city_full_name`, `city_name`, `city_code`, `is_border_crossing_city`; `quote_lanes` with ~80 copied lane fields); quote identifiers via `quoteNumbering` lib.
- Mass Update creates a new quote (New → In Progress after run) from an original quote, copying unchanged fields and applying recalculated changes (`applyMassUpdate` in `src/lib/massUpdateMath`); lanes marked `lane_origin: 'Mass Update'`; LanePlan previews drive both preview and saved values.
- Configure Updates offers 7 fields (US/MX: Line Haul, Rate Per Mile, Fuel Rate Per Mile; Border Crossing Fee); US Line Haul and US Rate Per Mile mutually exclusive when included. Rate-per-mile changes keep cents; line haul = rate × miles; missing required data → "Not applied" with reason.
- Unapplied changes → "Pending Review" status: no email, history entry, "Open quote" link; fully-applied accounts emailed as before. History log has `review` status with `reviewNotes` and amber badge, counted with `flagged`.
- Security model: server-verified sessions, inactivity timeouts, shared multi-tab sessions, daily midnight sign-out; Security Log admin panel.
- BCO (Border Crossing Only) rules apply to any service with a Mexican portion; for Loop lanes, BCO makes the US section editable (not auto-calculated), MX section grayed/read-only, Lane Total = US Portion + Border Fee; US Miles entered manually; when set back to No, MX editability and auto-filled MX miles return. Paired lanes (Loop Round Trip / Circuit) propagate the BCO choice to both lanes like Door to Door, including grid saves and "applied to both lanes" messaging.

## Brand personality & voice

- Authoritative global UI/design instructions live in `.bolt/prompt` (not restated here).
- End-user strings in Spanish; admin/technical labels in English (e.g., "Signed out", "Daily sign-out", "Pending Review").

## Visual design & UX direction

- Tailwind CSS with Lucide React icons; no extra UI packages.
- Modals: `fixed inset-0 z-[100] bg-black/50`, white card `rounded-lg shadow-xl max-w-md p-6`; primary buttons `bg-blue-600 hover:bg-blue-700`; secondary bordered gray.
- Status chips: `rounded-full` pill, `text-[10px] font-medium` + `w-3 h-3` icon; amber variants (`bg-amber-50 text-amber-700` "No Email", `bg-amber-100 text-amber-800` "Pending Review"); banners `border-amber-200 bg-amber-50 text-amber-800`; review notes `list-disc pl-4 text-[11px] text-amber-800`.
- Dialogs `role="dialog" aria-modal="true"`; primary action `autoFocus`; countdown `tabular-nums`.
- Autocomplete pattern: debounced ~200ms, min 2 chars, dropdown `absolute z-50 bg-white border rounded-md shadow-lg max-h-60 overflow-y-auto`, highlight `bg-blue-50`, city code right-aligned gray; full keyboard support, request-counter stale discard.
- Filter inputs compact, `focus:ring-2 focus:ring-blue-500`.
- Read-only/locked sections grayed with `#F3F4F6` (BCO MX section).
- Money strings use explicit `'$' +` prefix (Mass Update `money`/`perMile` helpers) — avoid template-literal-only formats that drop the symbol.

## Decisions, constraints & rationale

- Session ID in localStorage (`sph.session_id`) shared across tabs; stale IDs removed; `sph.logout_reason` cleared next session; `sph.login_id` in sessionStorage. `SessionGuard` warns before inactivity/midnight timeout; cross-tab extension clears warnings. Logout reasons: `timeout`, `midnight`, `expired`, `unverified`, `logout`, `admin`.
- Edits applied exactly as provided; unrelated bugs reported, not silently fixed.
- CityAutocompleteInput: dedupes by full name, ranks exact abbreviation matches first, caps suggestions; comma queries fall back to `ilike` on `city_full_name`; special chars sanitized for `.or()`; border-crossing filter uses `is_border_crossing_city = true`.
- Mass Update changes scoped to MassUpdateView, MassUpdateLogView, App.tsx (`onOpenQuote`); single `applyMassUpdate` export; `us_accessorials_amount` removed from `UPDATABLE_FIELDS`.
- Mass update copy inserts only fields present on source lane; new quote inherits owner/sales reps, exchange rates; defaults: `priority: 'Standard'`, `currency: 'USD'`, `units: 'Miles'`, `type_of_service: 'Dry Van'`, `status: 'Active'`, `stage: 'New'`, amounts 0.
- BCO rules (BCO1: Door to Door / general; BCO2: mass update math — Loop + BCO → US portion counts, borderFee editable, general accessorials off; the identical return string also exists in the Round Trip rule, untouched). BCO5 (applied): Loop + BCO across `LaneDetailsPanel.tsx` (US fields enabled via `border_crossing_only`, BCO saved on paired Loop lanes, paired-lane save condition extended), `QuoteLanes.tsx` (grid paired save), `pdfAssembler.ts` (`usDisabled` false for BCO Loop; Lane Total = US + border fee), `completedStageValidation.ts` (Loop BCO requires US fields), `laneDistance.ts` (skip auto US miles, note to enter manually). DB unchanged; no new packages.
- User edits come as anchored, one-file prompts (BCO1, BCO2…) applied only if prior blocks exist; must not append `export` statements; plain ASCII, exact replacements. Non-BCO fixes (e.g., Mass Update dollar-sign loss) may ride along in a prompt. Beware multi-match anchors: stop at first ambiguity and verify results (a double-match once duplicated text).
- No auth credentials stored in memory; keep secure-storage references only.

## Open questions & assumptions

- Known bug (unfixed): password-reset screen renders "ñ" as "\u00f1" in "Nueva contraseña" label and two error messages.
- Midnight sign-out UI gated behind a later step ("S7"); may not be fully activated.
- "sph" storage prefix — product name unconfirmed.
- Type check fails on pre-existing unrelated errors; build passes.
- Unverified by user: live saving of mass-updated quotes, email delivery behavior, visual flow/saving of BCO rules (incl. BCO2 totals in preview), and BCO5 on-screen flows (paired-lane save, reopen, manual US miles, non-BCO behavior).