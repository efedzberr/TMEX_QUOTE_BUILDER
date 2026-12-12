# Project memory

## Product intent & audience

- Freight/logistics web app: lane/quote management with Mass Update view, lane filtering (origin/destination/border-crossing cities), partner accounts, shippers, BCO/partner entities.
- Supabase backend (Postgres tables like `cities` with `city_full_name`, `city_name`, `city_code`, `is_border_crossing_city`); quote identifiers allocated via `quoteNumbering` lib.
- City filters support both structured catalog selection (autocomplete) and free-text "contains" searches.
- End-user strings in Spanish; admin/technical labels in English.
- Security model: server-verified sessions, inactivity timeouts, shared multi-tab sessions, daily midnight sign-out; Security Log panel for admin auditing.

## Brand personality & voice

- Authoritative global UI/design instructions live in `.bolt/prompt` (not restated here).
- End-user copy in Spanish (e.g., "Tu sesión expiró por inactividad."); admin/log labels in English (e.g., "Signed out", "Daily sign-out").

## Visual design & UX direction

- Tailwind CSS with Lucide React icons; no extra UI packages.
- Modals: `fixed inset-0 z-[100] bg-black/50`, centered white card `rounded-lg shadow-xl max-w-md p-6`.
- Primary buttons: `bg-blue-600 hover:bg-blue-700 text-white`; secondary: bordered gray.
- Warning icon chips: `rounded-full bg-amber-50` with `text-amber-600` icon; banners use `border-amber-200 bg-amber-50 text-amber-800`.
- Countdown text uses `tabular-nums`.
- Dialogs are `role="dialog" aria-modal="true"`; primary action uses `autoFocus`.
- Autocomplete pattern: debounced search (~200ms, min 2 chars), dropdown `absolute z-50 bg-white border rounded-md shadow-lg max-h-60 overflow-y-auto`, highlighted row `bg-blue-50`, city code shown right-aligned in small gray text; full keyboard support (arrows, Enter, Escape), `onMouseDown` preventDefault to keep input focus, `autoComplete="off"`.
- Filter inputs are compact: small text, `focus:ring-2 focus:ring-blue-500`.

## Decisions, constraints & rationale

- Session ID in localStorage (`sph.session_id`) to share one session across tabs; stale IDs removed on no-auth and fresh login. `sph.logout_reason` in localStorage (visible across tabs), cleared on next session. `sph.login_id` stays in sessionStorage.
- `SessionGuard` warns before inactivity timeout and before midnight; cross-tab extension clears warnings.
- Logout reasons: `timeout`, `midnight`, `expired`, `unverified`, `logout`, `admin`; SecurityLogPanel labels `midnight` as "Daily sign-out".
- Edits are applied exactly as provided; unrelated bugs are reported, not silently fixed.
- CityAutocompleteInput: dedupes cities by full name, ranks exact abbreviation matches first, caps suggestions; comma in query falls back to `ilike` on `city_full_name` (or() can't contain commas); special chars sanitized for `.or()` filters; stale async requests discarded via request counter.
- Border Crossing filter restricted to `is_border_crossing_city = true`.
- Applied change: Mass Update city filters (origin, destination, border crossing) now use CityFilter/CityAutocompleteInput; other text filters keep FilterInput.

## Open questions & assumptions

- Known bug (unfixed): password-reset screen renders "ñ" as "\u00f1" in "Nueva contraseña" label and two error messages.
- Midnight sign-out UI gated behind a later step ("S7"); may not yet be fully activated.
- "sph" storage prefix — full product name unconfirmed.
- Manual click-through of new city autocomplete not yet confirmed by user (build/type checks passed).