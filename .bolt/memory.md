# Project memory

## Product intent & audience

- Freight/logistics web app: lane/quote management with Mass Update view, lane filtering (origin/destination/border-crossing cities), partner accounts, shippers, BCO/partner entities.
- Supabase backend (Postgres tables like `cities` with `city_full_name`, `city_name`, `city_code`, `is_border_crossing_city`; `quote_lanes` with ~80 copied lane fields); quote identifiers via `quoteNumbering` lib.
- Mass Update creates a new quote (stage New → In Progress after run) from an original quote, copying unchanged quote/lane fields and applying recalculated changes (`applyMassUpdate` in `src/lib/massUpdateMath`); lanes marked `lane_origin: 'Mass Update'`.
- Mass Update preview plans (LanePlan) drive both preview and saved lane values, so preview matches results.
- Configure Updates offers 7 fields (US and MX: Line Haul, Rate Per Mile, Fuel Rate Per Mile; Border Crossing Fee); US Line Haul and US Rate Per Mile are mutually exclusive when included.
- Rate per mile changes keep rates to the cent; line haul recalculated as rate × miles. Changes without required data (e.g., US Rate Per Mile on a lane without US miles) are not applied — lane shown as "Not applied" with reason.
- Quotes with unapplied changes get "Pending Review" status: no email sent, Quote History entry "Mass Update - Pending Review", result screen offers "Open quote" link; accounts whose lanes took all changes are emailed as before.
- Mass Update History log has a `review` status with `reviewNotes` (reasons listed under account name) and a "Pending Review" amber badge, counted alongside `flagged`.
- End-user strings in Spanish; admin/technical labels in English.
- Security model: server-verified sessions, inactivity timeouts, shared multi-tab sessions, daily midnight sign-out; Security Log panel for admin auditing.

## Brand personality & voice

- Authoritative global UI/design instructions live in `.bolt/prompt` (not restated here).
- End-user copy in Spanish; admin/log labels in English (e.g., "Signed out", "Daily sign-out", "Pending Review").

## Visual design & UX direction

- Tailwind CSS with Lucide React icons; no extra UI packages.
- Modals: `fixed inset-0 z-[100] bg-black/50`, centered white card `rounded-lg shadow-xl max-w-md p-6`.
- Primary buttons: `bg-blue-600 hover:bg-blue-700 text-white`; secondary: bordered gray.
- Status chips: `rounded-full` pill, `text-[10px] font-medium` + `w-3 h-3` icon; warning variants use amber (`bg-amber-50 text-amber-700` for "No Email", `bg-amber-100 text-amber-800` for "Pending Review"); banners use `border-amber-200 bg-amber-50 text-amber-800`.
- Review notes render as `list-disc pl-4 text-[11px] text-amber-800` under the account name.
- Countdown text uses `tabular-nums`.
- Dialogs are `role="dialog" aria-modal="true"`; primary action uses `autoFocus`.
- Autocomplete pattern: debounced search (~200ms, min 2 chars), dropdown `absolute z-50 bg-white border rounded-md shadow-lg max-h-60 overflow-y-auto`, highlighted row `bg-blue-50`, city code right-aligned small gray text; full keyboard support, `onMouseDown` preventDefault, `autoComplete="off"`.
- Filter inputs are compact: small text, `focus:ring-2 focus:ring-blue-500`.

## Decisions, constraints & rationale

- Session ID in localStorage (`sph.session_id`) to share one session across tabs; stale IDs removed on no-auth and fresh login. `sph.logout_reason` in localStorage, cleared on next session. `sph.login_id` in sessionStorage.
- `SessionGuard` warns before inactivity timeout and before midnight; cross-tab extension clears warnings.
- Logout reasons: `timeout`, `midnight`, `expired`, `unverified`, `logout`, `admin`; SecurityLogPanel labels `midnight` as "Daily sign-out".
- Edits are applied exactly as provided; unrelated bugs are reported, not silently fixed.
- CityAutocompleteInput: dedupes by full name, ranks exact abbreviation matches first, caps suggestions; comma in query falls back to `ilike` on `city_full_name` (`.or()` can't contain commas); special chars sanitized for `.or()` filters; stale async requests discarded via request counter.
- Border Crossing filter restricted to `is_border_crossing_city = true`.
- Mass Update changes are scoped to specified files only: MassUpdateView (applies via `applyMassUpdate` from `massUpdateMath`, single export, `us_accessorials_amount` removed from `UPDATABLE_FIELDS`), MassUpdateLogView (review status/notes), App.tsx (passes `onOpenQuote={handleSelectQuote}` to MassUpdateView).
- Mass update inserts copy only fields present on the source lane (skips `undefined`); new quote inherits owner/sales reps, exchange rates, defaults (`priority: 'Standard'`, `currency: 'USD'`, `units: 'Miles'`, `type_of_service: 'Dry Van'`, `status: 'Active'`, `stage: 'New'`, amounts 0).

## Open questions & assumptions

- Known bug (unfixed): password-reset screen renders "ñ" as "\u00f1" in "Nueva contraseña" label and two error messages.
- Midnight sign-out UI gated behind a later step ("S7"); may not yet be fully activated.
- "sph" storage prefix — full product name unconfirmed.
- Full type check fails on pre-existing unrelated errors; build passes.
- Unverified: live saving of mass-updated quotes, email delivery behavior, returned service errors unchecked in supplied code; manual click-through of new city autocomplete not confirmed by user.