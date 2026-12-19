# opencode-go-usage

A Claude-style usage viewer for OpenCode Go inside OpenCode Desktop 2.6+.

It shows the rolling 5-hour, weekly, and monthly OpenCode Go limits as a composer pill above the session composer. The pill shows the tightest window as text (for example `mo 78%`) and uses the warning/danger tone at 70%/90%. Click it for a native popover with the three meters, reset times, updated time, and a **See all →** button. The full **OpenCode plan usage** page in Settings has the same data plus manual refresh, Console links, the usage projection graph, and the model breakdown.

```
composer pill:  5h 27%   (tightest window; warning/danger tone when high)
popover:        Plan usage limits · Go
                5-hour limit    Resets 6:40 PM    27%
                Weekly · all models  Resets Sun 6:00 PM  18%
                Monthly         Resets 22 Nov      81%
                Updated 2:32 PM              See all →
```

The tightest of the three windows is always used, so a nearly exhausted weekly or monthly cap cannot hide behind a healthy 5-hour number. It turns amber at 70% and red at 90% or when the plan reports a limit.

## Screenshots

> The screenshots below show the legacy 0.1.x GUI. The OpenCode 2.6 plugin keeps the same meters, cards, and data using native declarative UI nodes.

### Composer popover

![Usage popover in the composer](docs/screenshots/popover.png)

### Settings

![Go Teams usage in Settings](docs/screenshots/settings.png)

The popover shows the plan name and all three meters. Settings shows the same meters with the Console model breakdown.

## What it reads

The plugin runs in the OpenCode Desktop window half as a Psychoscript GUI plugin (`gui/plugin.toml`, contract 1.22, capability `network`). It reads the active `opencode-go` API key through the OpenCode server's `/api/credential` endpoint and calls:

```
GET https://opencode.ai/zen/go/v1/usage
```

The response contains `rolling`, `weekly`, and `monthly` percentages and reset times. This is the same data the Go console shows; the plugin does not estimate spend.

When the OpenCode server is signed in to OpenCode Console, the plugin prefers the server's `/api/experimental/usage/limits?location[directory]=...` endpoint. It returns the Console workspace and the same Go meters, so the aggregate meters and the **View in Console** link follow the signed-in workspace. If Console is not connected, the plugin falls back to the Go API key endpoint. The directory comes from the active composer or routed session.

The plugin also reads the Console per-model activity endpoint from the same signed-in workspace:

```text
GET https://opencode.ai/console/api/usage/models?from=YYYY-MM-DD&to=YYYY-MM-DD&pageSize=100
```

It returns requests, tokens, and list cost per model. Those costs feed the per-model card. The Console OAuth token is read from the OpenCode server's `/api/credential` endpoint in the plugin window and is sent only as the `Authorization` header to the Console endpoints; it is not written to plugin storage or logged.

The **Usage projection** card reads `GET /api/activity/go` for the current Go period's daily activity. It uses the server's monthly meter for the current percentage, distributes that percentage across the daily Console costs, and plots the cumulative line, a linear month-end forecast, and the 100% monthly limit. It does not divide cost by a plan price or a dollar pool.

If the active server is remote (for example, an OpenCode instance reached over SSH) and that server has no Console sign-in, the plugin falls back to the **local desktop server's** Console account. The card labels that source as `via this desktop`. The Console activity is account-wide, so it still covers the remote Go usage; the server meters remain the remote server's meters.

The legacy Electron main-process `auth.json` and `OPENCODE_GO_API_KEY` fallbacks were removed: the GUI window sandbox has no filesystem or environment access. Credentials now come only from the OpenCode server's `/api/credential` endpoint.

## Model breakdown

When Console is connected, the card uses Console activity for the **current Go monthly period** (falling back to the last 30 days if the reset is unknown). It shows each Go model's Console cost, monthly limit, contribution, requests, tokens, average cost per 1M tokens, and average cost per request, then:

- **Calculated monthly** — the sum of `model cost ÷ model monthly limit`
- **Server monthly** — the meter returned by the Go usage endpoint
- **Difference** — shown explicitly, for example `+2.9 pts`

How the percentages are calculated:

```text
model monthly % = Console model cost            ÷ model monthly limit
model 5-hour %  = cost in the current 5h window ÷ (20% of the monthly limit)
model weekly %  = cost in the current UTC week  ÷ (50% of the monthly limit)
total monthly % = Σ model monthly %
```

Each model has its own monthly limit. The calculated monthly total is `Σ (Console cost ÷ that model's monthly limit)`; there is no shared dollar pool. The plan price is not a usage pool. Console buckets model usage by calendar day, so the first day is prorated from the exact Go period start (for example, the plan upgrade time) to avoid counting usage from before the period began.

The 5-hour window starts at the first request after reset, not a fixed trailing 5 hours. The weekly window is the UTC calendar week, not a trailing 7 days.

Console cost includes peak pricing: **2× on weekdays 01:00–04:00 and 06:00–10:00 UTC**. The Console Activity table shows one aggregate cost per model; it does not split peak and off-peak.

The plugin auto-detects **Go**, **Go Plus**, or **Go Teams** from the latest paid `go_*` invoice at `/api/billing/credit-invoices`. Each plan has its own per-model limits, for example:

| Model | Go | Go Plus | Go Teams |
|---|---:|---:|---:|
| DeepSeek V4.1 Flash | $100 | $200 | $105 |
| DeepSeek V4 Pro | $15 | $60 | $20 |

If the billing endpoint is unavailable, set the `plan` option. The full tables are in the [public Go pricing page](https://opencode.ai/v2/docs/console/go#usage-limits).

Overrides require the object form of the plugin entry:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-go-usage",
      "options": {
        "plan": "go-teams",
        "allowances": {
          "deepseek-v4.1-flash": 105,
          "deepseek-v4-pro": 20
        }
      }
    }
  ]
}
```

If the calculated total and the server monthly meter differ, the card shows both numbers. The server meter is authoritative; the card does not fabricate a matching allowance. The model card prorates the first calendar day from the exact Go period start, so usage before an upgrade is excluded; remaining differences are meter rounding. When Console is not connected, the card falls back to this server's local session stats (`/api/experimental/session/stats?from=...&to=...&tools=none`) and labels the source as local. Local spend can miss other clients and models whose cost was not recorded.

## Install from OpenPlugins

Install the OpenPlugins Marketplace plugin in OpenCode Desktop:

```sh
opencode plugin add github:openplugins-io/opencode-marketplace
```

Then open **Settings → Marketplace** and install **OpenCode Go Usage** from the seeded `openplugins-io/marketplace` source. You can also install the local directory directly with the steps below.

## Install

Clone the plugin directory and add its absolute path to the global `~/.config/opencode/opencode.jsonc`:

```sh
git clone https://github.com/openplugins-io/opencode-go-usage.git
cd opencode-go-usage
```

```jsonc
{
  "plugins": [
    "superpowers@git+https://github.com/obra/superpowers.git",
    "/absolute/path/to/opencode-go-usage"
  ]
}
```

Replace `/absolute/path/to/opencode-go-usage` with the directory you cloned into. OpenCode Desktop 2.6 loads the GUI plugin directly from `gui/plugin.toml` (exported as `./gui-experimental`); there is no build step or `.cjs` bundle. `npm install` is only needed for development, tests, and type-checking.

OpenCode reloads plugins after the config change. No app restart is needed.

The plugin is listed under **Settings › Extensions › Plugins**. Turn it off there to hide it without removing the config entry.

## Uninstall

Remove the plugin directory entry from `plugins` in `~/.config/opencode/opencode.jsonc`. `opencode plugin remove` is for published package entries, not local directories.

## Privacy

- The plugin runs in the OpenCode Desktop window half (Psychoscript sandbox). It reads the OpenCode Go API key and Console OAuth credential through the active OpenCode server's `/api/credential` endpoint using `Server.RequestAsync`. The legacy Electron main-process reader, `auth.json` fallback, and `OPENCODE_GO_API_KEY` fallback were removed.
- The Go key is used only for the Go usage GET. The Console token is used only for the Console usage GETs, sent with the `Authorization: Bearer` header (plus `x-org-id` for Console).
- Neither secret is written to plugin storage, displayed, or logged. Error logging records only the server key and state name.
- The plugin sends no telemetry, prompts, code, or session content.
- The only requests are the local OpenCode server reads (`/api/credential`, `/api/experimental/usage/limits`, `/api/experimental/session/stats`), the Console per-model usage reads, the Console Go activity read, the Console billing-invoice read, and the Go usage GET.
- The model breakdown reads only model IDs, costs, and token counts; it never reads prompts or message content.
- Only percentages, reset times, model spend, and token counts are displayed.

## Development

```sh
npm install
npm test
npm run typecheck
npm run typecheck:gui
npm run check
```

The plugin lives in `gui/` as plain CommonJS modules loaded directly by OpenCode 2.6:

- `gui/plugin.toml` — manifest (`id = "opencode-go-usage"`, contract 1.22, `capabilities = ["network"]`).
- `gui/init.js` — window half wiring: host services, `ctx.AddComposerPill`, `ctx.AddSettingsPage`, `ctx.AddCommand`, signals and polling.
- `gui/state.js`, `gui/backend.js` — target-server state, 60s polling, stale-reading cache, `/api/credential`, Console limits/models, local session stats.
- `gui/usage.js`, `gui/projection.js`, `gui/credentials.js`, `gui/request.js` — pure parsing, formatting, plan/allowance, projection, credential-selection, and HTTP request logic.
- `gui/card.js`, `gui/settings-page.js`, `gui/usage-graph.js`, `gui/breakdowns.js`, `gui/info-card.js`, `gui/components.js` — declarative `@opencode/ui` views using semantic tokens; meter bars use the native `ui.progressBar` node. No JSX, Solid, DOM, or custom CSS.
- `gui/icons/usage-ring-*.svg` — plugin-owned 5%-stepped progress rings for the composer pill, tinted by the pill's `tone`.

`gui/package.json` marks the folder as CommonJS; `gui/tsconfig.json` type-checks the `.js` files against `@opencode/plugin`'s GUI declarations. Tests under `test/` import and exercise the new `gui/*.js` modules directly.

## Compatibility

OpenCode Desktop 2.6.4+ with the Psychoscript GUI plugin API (`@opencode/plugin` 2.6.4, contract 1.22). The legacy `@opencode/plugin/gui` `.cjs` bundle, Solid/Vite build, and scoped CSS injection were removed; the composer pill's circular indicator now uses the plugin's own `gui/icons/usage-ring-*.svg` icon set. Older Desktop builds that only load legacy `dist/gui-experimental.cjs` bundles are not supported by this version.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for the release history.

**0.2.0** (2026-12-19) — adopts the 2.6.4 GUI SDK: meter bars use the native `ui.progressBar` component and the manifest targets contract 1.22.

**0.1.4** (2026-12-17) — migrates the GUI to the OpenCode 2.6 Psychoscript plugin API and adds projection graph hover inspection.

**0.1.3** (2026-11-09) — prorates the first model day from the exact Go start.

**0.1.2** (2026-11-09) — aligns the usage projection with the server meter and fixes the model range.

**0.1.1** (2026-11-08) — marks the projected 100% crossing on the usage graph.

**0.1.0** (2026-11-06) — initial release: Go/Go Plus/Go Teams meters, Console model breakdown, and usage projection graph.
