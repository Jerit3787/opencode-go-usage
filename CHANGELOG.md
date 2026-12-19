# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.0] - 2026-12-19

### Changed

- Meter tracks in the popover card and Settings page now use the native
  `ui.progressBar` component (value/max with accent, warning, and danger
  tones, 4 pt compact and 6 pt large heights, and accessible labels) instead
  of hand-built grow rows. Per-model breakdown bars keep their model colors.
- Upgraded `@opencode/plugin` to 2.6.4 / GUI contract 1.22 (manifest version
  synced with the package at 0.2.0).

## [0.1.4] - 2026-12-17

### Added

- The Usage projection graph now supports hover inspection: a crosshair, highlighted day marker, and floating tooltip with the date, usage or forecast percentage, and daily average.

### Changed

- Migrated the GUI from the legacy `@opencode/plugin/gui` Solid `.cjs` bundle to the OpenCode 2.6 Psychoscript GUI plugin format under `gui/` (`plugin.toml` contract 1.15, CommonJS modules, declarative `@opencode/ui` nodes, semantic tokens, `Server`/`Http` host services).
- Moved credential, Go usage, Console limits/models, and local session-stats reads into the window half using `Server.RequestAsync` and `Http.FetchAsync`; removed the Electron main-process IPC contract and the Vite/Solid build.
- Updated the composer pill to show the tightest window text with allowed warning/danger tones (the legacy CSS ring injection was removed), and rebuilt the popover card and Settings page with native UI nodes and `view.Memo`.
- The Settings page title is now the static **OpenCode plan usage**; the detected plan name is rendered in the page body. The usage projection SVG is rendered through `Images.FromSvg`.
- Tests now import and exercise the new `gui/*.js` modules directly; `npm run typecheck:gui` checks the CommonJS GUI files against `@opencode/plugin` 2.6.0.

### Removed

- Local `auth.json` and `OPENCODE_GO_API_KEY` credential fallbacks (the sandboxed window has no filesystem or environment access; credentials come from the OpenCode server's `/api/credential` endpoint).
- Legacy GUI build files and dependencies: `vite.config.ts`, `dist/gui-experimental.cjs`, `src/*.tsx`, old `src/*.ts` copies, `solid-js`, `vite`, and `vite-plugin-solid`.

## [0.1.3] - 2026-11-09

### Fixed

- The model breakdown prorates the first calendar day from the exact Go period start, so usage before an upgrade is excluded.

## [0.1.2] - 2026-11-09

### Changed

- Removed the incorrect `$60`/`$240` plan-pool explanation. Go usage limits are per model; the plan price is not a usage allowance.

### Fixed

- The usage projection now uses the server's monthly meter as the current percentage instead of dividing Console cost by a plan price, so its forecast and 100% crossing match the authoritative meter.
- The Console model breakdown now uses calendar date ranges because the Console API's `since` query returns only a recent window.

## [0.1.1] - 2026-11-08

### Added

- A marker and date label on the usage projection where the forecast crosses the 100% monthly limit.

## [0.1.0] - 2026-11-06

Initial public release.

### Added

- Composer pill ring that reports the tightest of the 5-hour, weekly, and monthly Go limits, with a popover showing each meter and reset time.
- Native-style **Go usage** Settings page with aggregate meters, manual refresh, and Console links. The page title and navigation follow the detected plan.
- Go credential resolution and typed IPC between the plugin window and the Electron main process, with main-process caching and stale/error states.
- Per-model usage analytics: Console cost, monthly limit, contribution, requests, tokens, average cost per 1M tokens, and average cost per request.
- **Go**, **Go Plus**, and **Go Teams** support with plan-specific per-model limits and automatic detection from the latest paid Console invoice. The `plan` option and allowance overrides are available when billing data is unavailable.
- Console integration: `/api/experimental/usage/limits` for aggregates, `/api/usage/models` for the model breakdown, `/api/billing/credit-invoices` for plan detection, and `/api/activity/go` for the projection.
- Usage projection card with cumulative monthly usage, a linear month-end forecast, the 100% limit line, renewal date, on-pace date, and daily average.
- Desktop Console fallback for remote/SSH servers, labelled `via this desktop`.
- Explicit difference between calculated monthly usage and the server monthly meter.
- README screenshots for the composer popover and Settings page.

### Changed

- Aggregates prefer the signed-in Console limits endpoint and fall back to the Go API key usage endpoint.
- Console model costs use the exact current Go period (`since=<monthly reset minus one month>`), with 30-day and `from`/`to` fallbacks.
- Settings uses the native header and body classes so it matches built-in Settings pages.
- Plan names are shown consistently in the pill, popover, Settings header, navigation, and command label.
- Calculated usage is shown alongside the server meter instead of being calibrated to force a match.

### Fixed

- Hardened Go usage request errors and added caching and freshness handling.
- Correctly prefer the desktop Console account for remote servers without Console sign-in.
- Warn when the running plugin server is stale rather than silently showing old data.
- Removed the duplicate **Open built-in Usage** button.

[0.1.0]: https://github.com/openplugins-io/opencode-go-usage/releases/tag/v0.1.0
[0.1.1]: https://github.com/openplugins-io/opencode-go-usage/compare/v0.1.0...v0.1.1
[0.1.2]: https://github.com/openplugins-io/opencode-go-usage/compare/v0.1.1...v0.1.2
[0.1.3]: https://github.com/openplugins-io/opencode-go-usage/compare/v0.1.2...v0.1.3
[0.1.4]: https://github.com/openplugins-io/opencode-go-usage/compare/v0.1.3...v0.1.4
[0.2.0]: https://github.com/openplugins-io/opencode-go-usage/compare/v0.1.4...v0.2.0
[Unreleased]: https://github.com/openplugins-io/opencode-go-usage/compare/v0.2.0...HEAD
