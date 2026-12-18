import { expect, it, vi } from "vitest"
import cardLib from "../gui/card.js"
import componentsLib from "../gui/components.js"
import settingsPageLib from "../gui/settings-page.js"
import breakdownsLib from "../gui/breakdowns.js"
import infoCardLib from "../gui/info-card.js"
import graphLib from "../gui/usage-graph.js"
import projectionLib from "../gui/projection.js"
import usage from "../gui/usage.js"

const { createUsageCard } = cardLib
const { createComponents } = componentsLib
const { createSettingsPage } = settingsPageLib
const { createBreakdowns } = breakdownsLib
const { createInfoCard } = infoCardLib
const { createUsageGraph } = graphLib

const NOW = Date.now()

function makeUi() {
  return new Proxy(
    {},
    {
      get(_target, type) {
        return (...args) => {
          if (type === "text") {
            return { type: "text", content: args[0], props: args[1] || {}, children: [] }
          }
          let props = {}
          let children = []
          for (const arg of args) {
            if (Array.isArray(arg)) children = arg.filter(Boolean)
            else if (arg && typeof arg === "object") props = arg
          }
          return { type: String(type), props, children }
        }
      },
    },
  )
}

function makeView() {
  return {
    dark: false,
    reducedMotion: false,
    Memo(_key, _version, build) {
      return build()
    },
    Handler(callback) {
      return callback
    },
  }
}

function makeMemoView() {
  const cache = new Map()
  return {
    dark: false,
    reducedMotion: false,
    Memo(key, version, build) {
      const entry = cache.get(key)
      if (entry && entry.version === version) return entry.node
      const node = build()
      cache.set(key, { version, node })
      return node
    },
    Handler(callback) {
      return callback
    },
  }
}

function collectText(node, out = []) {
  if (!node || typeof node !== "object") return out
  if (node.type === "text" && node.content !== undefined) out.push(String(node.content))
  for (const value of Object.values(node.props || {})) {
    if (typeof value === "string") out.push(value)
  }
  for (const child of node.children || []) collectText(child, out)
  return out
}

function findNodes(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out
  if (predicate(node)) out.push(node)
  for (const child of node.children || []) findNodes(child, predicate, out)
  return out
}

function makeData(percent = 27, extra = {}) {
  return {
    windows: {
      rolling: { percent, limited: false, resetsAt: NOW + 60_000 },
      weekly: { percent: 10, limited: false, resetsAt: NOW + 120_000 },
      monthly: { percent: 78, limited: false, resetsAt: NOW + 180_000 },
    },
    updatedAt: NOW,
    stale: false,
    ...extra,
  }
}

function makeState(overrides = {}) {
  const data = makeData()
  const result = { state: "ok", data }
  const base = {
    result: () => result,
    loading: () => false,
    initialLoading: () => false,
    models: () => ({
      state: "ok",
      data: {
        models: [
          {
            providerID: "opencode-go",
            modelID: "deepseek-v4.1-flash",
            name: "DeepSeek V4.1 Flash",
            monthlyCost: 12.5,
            weeklyCost: 5,
            rollingCost: 1,
            monthlyTokens: 1000,
          },
        ],
        monthlyFrom: NOW - 1000,
        monthlyTo: NOW,
        weeklyFrom: NOW - 1000,
        rollingFrom: NOW - 1000,
        totalMonthlyCost: 12.5,
        serverMonthlyPercent: 78,
      },
    }),
    modelsLoading: () => false,
    consoleModels: () => ({
      state: "ok",
      data: {
        models: [
          {
            providerID: "opencode-go",
            modelID: "deepseek-v4.1-flash",
            name: "DeepSeek V4.1 Flash",
            cost: 50,
            requests: 100,
            tokens: 1_000_000,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWrite5mTokens: 0,
            cacheWrite1hTokens: 0,
          },
        ],
        range: "period",
        from: "2026-11-05",
        to: "2026-11-20",
        totalCost: 50,
        source: "desktop",
        plan: "go-teams",
        activity: {
          startsAt: "2026-11-05T07:00:06.000Z",
          daily: [{ date: "2026-11-05", cost: 10, requests: 100 }],
        },
      },
    }),
    consoleModelsLoading: () => false,
    plan: () => "go-teams",
    server: () => "local",
    version: () => 1,
    lastRefreshAt: () => NOW,
    modelsCheckedAt: () => NOW,
    refresh: vi.fn(async () => {}),
    refreshModels: vi.fn(async () => {}),
    refreshConsoleModels: vi.fn(async () => {}),
    openSettings: vi.fn(),
    connect: vi.fn(),
    openConsole: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  }
  return base
}

it("renders the popover card and wires See all, retry, and refresh-on-open", () => {
  const ui = makeUi()
  const state = makeState()
  const Popover = { Close: vi.fn() }
  const Layout = { OpenSettings: vi.fn() }
  const kickRefresh = vi.fn()
  const card = createUsageCard({
    ui,
    state,
    Popover,
    Layout,
    kickRefresh,
    versionOf: () => state.version(),
  })
  const view = makeView()
  const node = card.renderMenu(view, { sessionId: "s1", directory: "/workspace" })
  expect(kickRefresh).toHaveBeenCalledTimes(1)
  const text = collectText(node).join(" | ")
  expect(text).toContain("Plan usage limits · Go Teams")
  expect(text).toContain("5-hour limit")
  expect(text).toContain("Weekly · all models")
  expect(text).toContain("Monthly")
  expect(text).toContain("Updated just now")
  expect(text).toContain("See all →")

  const bars = findNodes(node, (n) => n.type === "progressBar")
  expect(
    bars.map((bar) => [bar.props.key, bar.props.value, bar.props.max, bar.props.tone, bar.props.height]),
  ).toEqual([
    ["usage-card-rolling-track", 27, 100, "accent", 4],
    ["usage-card-weekly-track", 10, 100, "accent", 4],
    ["usage-card-monthly-track", 78, 100, "warning", 4],
  ])
  expect(bars[2].props.label).toBe("Monthly")

  const buttons = findNodes(node, (n) => n.type === "button")
  const seeAll = buttons.find((b) => b.props.text === "See all →")
  expect(seeAll).toBeDefined()
  seeAll.props.onPress()
  expect(Popover.Close).toHaveBeenCalledTimes(1)
  expect(Layout.OpenSettings).toHaveBeenCalledWith("opencode-go-usage")

  const signedOut = createUsageCard({
    ui,
    state: makeState({ result: () => ({ state: "signed-out" }) }),
    Popover,
    Layout,
  })
  const signedOutNode = signedOut.renderMenu(view, { sessionId: "s1" })
  const signedOutText = collectText(signedOutNode).join(" | ")
  expect(signedOutText).toContain("OpenCode Go isn't connected")
  expect(signedOutText).toContain("Connect OpenCode Go")
})

it("renders the settings page with summary, graph, Console breakdown, and info card", async () => {
  const ui = makeUi()
  const state = makeState()
  const components = createComponents(ui)
  const images = {
    FromSvg: vi.fn(() => ({ id: 1 })),
    State: vi.fn(() => ({ status: "loaded" })),
    Release: vi.fn(),
  }
  const theme = {
    Resolve: () => "#112233ff",
    Current: () => ({ id: "oc-2" }),
    IsDark: () => false,
  }
  const System = { OpenExternal: vi.fn() }
  const graph = createUsageGraph({ ui, Images: images, Theme: theme, components })
  const onOpen = vi.fn()
  const page = createSettingsPage({
    ui,
    state,
    graph,
    System,
    options: {},
    components,
    onOpen,
    versionOf: () => state.version(),
    locale: () => "en",
  })
  const view = makeView()
  const node = page.render(view)
  expect(onOpen).toHaveBeenCalledTimes(1)
  const text = collectText(node).join(" | ")
  expect(text).toContain("OpenCode Go Teams")
  expect(text).not.toContain("Your OpenCode Go Teams limits and reset times.")
  expect(text).toContain("5-hour limit")
  const settingsBars = findNodes(node, (n) => n.type === "progressBar")
  expect(settingsBars.length).toBeGreaterThanOrEqual(3)
  expect(settingsBars[0].props.height).toBe(6)
  expect(settingsBars[2].props.tone).toBe("warning")
  expect(text).toContain("View in Console")
  expect(text).toContain("Usage projection")
  expect(text).toContain("Monthly limit 100%")
  expect(text).toContain("0%")
  expect(text).toContain("Model breakdown")
  expect(text).toContain("Console · Go Teams · current Go month · via this desktop")
  expect(text).toContain("Calculated from Console")
  expect(text).toContain("How this is calculated")
  expect(images.FromSvg).toHaveBeenCalledTimes(1)
  expect(images.FromSvg.mock.calls[0][0]).not.toContain("<text")

  const actions = page.renderActions(view)
  expect(collectText(actions).join(" | ")).toContain("Refresh")
  const refresh = findNodes(actions, (n) => n.type === "button" && n.props.text === "Refresh")[0]
  expect(refresh).toBeDefined()
  expect(refresh.props.size).toBe("small")
  expect(findNodes(node, (n) => n.props && n.props.key === "usage-settings-header")).toHaveLength(0)
  await refresh.props.onPress()
  expect(state.refresh).toHaveBeenCalledWith({ force: true })
  expect(state.refreshModels).toHaveBeenCalledWith({ force: true })

  const pricing = findNodes(node, (n) => n.props && n.props.role === "link")[0]
  expect(pricing).toBeDefined()
  pricing.props.onPress()
  expect(System.OpenExternal).toHaveBeenCalledWith(usage.GO_PRICING_URL)
  graph.dispose()
})

it("renders local model fallback and status states when Console is unavailable", () => {
  const ui = makeUi()
  const state = makeState({
    result: () => ({ state: "signed-out" }),
    consoleModels: () => ({ state: "error", message: "Console offline" }),
    models: () => ({ state: "ok", data: { models: [], totalMonthlyCost: 0, serverMonthlyPercent: 0 } }),
  })
  const components = createComponents(ui)
  const images = {
    FromSvg: vi.fn(() => null),
    State: vi.fn(() => ({ status: "failed" })),
    Release: vi.fn(),
  }
  const theme = {
    Resolve: () => "#112233ff",
    Current: () => ({ id: "oc-2" }),
    IsDark: () => false,
  }
  const graph = createUsageGraph({ ui, Images: images, Theme: theme, components })
  const page = createSettingsPage({
    ui,
    state,
    graph,
    System: { OpenExternal: vi.fn() },
    options: {},
    components,
  })
  const node = page.render(makeView())
  const text = collectText(node).join(" | ")
  expect(text).toContain("OpenCode Go isn't connected")
  expect(text).toContain("Connect OpenCode Go")
  expect(text).toContain("Console model data unavailable: Console offline. Showing local session data.")
  expect(text).toContain("No OpenCode Go model usage in this period.")
  expect(text).toContain("Projection unavailable")
  graph.dispose()
})

it("shows hover crosshair, pinned point, and tooltip on the projection graph", () => {
  const start = Date.UTC(2026, 10, 5, 7, 0, 0)
  const reset = Date.UTC(2026, 11, 5, 7, 0, 0)
  const now = start + 4 * projectionLib.DAY_MS
  const nowSpy = vi.spyOn(Date, "now").mockReturnValue(now)
  try {
    const ui = makeUi()
    const components = createComponents(ui)
    const images = {
      FromSvg: vi.fn(() => ({ id: 1 })),
      State: vi.fn(() => ({ status: "loaded" })),
      Release: vi.fn(),
    }
    const theme = {
      Resolve: () => "#112233ff",
      Current: () => ({ id: "oc-2" }),
      IsDark: () => false,
    }
    const state = makeState({
      result: () => ({
        state: "ok",
        data: {
          windows: {
            rolling: { percent: 5, limited: false, resetsAt: reset },
            weekly: { percent: 10, limited: false, resetsAt: reset },
            monthly: { percent: 21, limited: false, resetsAt: reset },
          },
          updatedAt: now,
          stale: false,
        },
      }),
      consoleModels: () => ({
        state: "ok",
        data: {
          plan: "go-teams",
          models: [],
          range: "period",
          from: "2026-11-05",
          to: "2026-11-20",
          totalCost: 40,
          source: "desktop",
          activity: {
            startsAt: new Date(start).toISOString(),
            daily: [
              { date: "2026-11-05", cost: 10, requests: 100 },
              { date: "2026-11-06", cost: 30, requests: 200 },
            ],
          },
        },
      }),
    })
    const redraw = vi.fn()
    const graph = createUsageGraph({
      ui,
      Images: images,
      Theme: theme,
      components,
      redraw,
    })
    const page = createSettingsPage({
      ui,
      state,
      graph,
      System: { OpenExternal: vi.fn() },
      options: {},
      components,
      versionOf: () => state.version(),
      locale: () => "en",
    })
    const view = makeMemoView()

    const first = page.render(view)
    const hiddenTooltip = findNodes(
      first,
      (n) => n.props?.key === "usage-graph-tooltip",
    )[0]
    expect(hiddenTooltip).toBeDefined()
    expect(hiddenTooltip.props.opacity).toBe(0)
    expect(
      findNodes(first, (n) => n.props?.key === "usage-graph-tooltip-title")[0].content,
    ).toBe("")
    expect(
      findNodes(first, (n) => n.props?.key === "usage-graph-crosshair")[0].props.opacity,
    ).toBe(0)
    const surface = findNodes(first, (n) => n.props?.key === "usage-graph-image")[0]
    const aspect = findNodes(first, (n) => n.props?.key === "usage-graph-aspect")[0]
    expect(surface.type).toBe("surface")
    expect(surface.props.cursor).toBe("crosshair")
    expect(surface.props.fit).toBe("fill")
    expect(surface.props.placeholder).toBe("surface-1")
    expect(typeof surface.props.onPointerMove).toBe("function")
    expect(typeof aspect.props.onHover).toBe("function")

    const pointer = (nx) => ({
      nx,
      ny: 0.5,
      width: 592,
      height: 200,
      inside: true,
    })

    surface.props.onPointerMove(pointer(0.5))
    expect(redraw).toHaveBeenCalledTimes(1)
    surface.props.onPointerMove(pointer(0.5))
    expect(redraw).toHaveBeenCalledTimes(1)
    surface.props.onPointerMove(pointer(0.1))
    expect(redraw).toHaveBeenCalledTimes(2)

    const past = page.render(view)
    expect(findNodes(past, (n) => n.props?.key === "usage-graph-image")[0]).toBe(surface)
    const pastTooltip = findNodes(past, (n) => n.props?.key === "usage-graph-tooltip")[0]
    expect(pastTooltip).toBeDefined()
    const pastText = collectText(pastTooltip).join(" | ")
    expect(pastText).toContain("Sun, Nov 8 · Usage")
    expect(pastText).toContain("16%")
    expect(pastText).toContain("Daily average")
    expect(pastText).toContain("+5.3%")
    expect(pastTooltip.props.opacity).toBe(1)
    expect(pastTooltip.props.fill).toBe("surface-2")
    expect(pastTooltip.props.border).toBe("border-weak")
    expect(pastTooltip.props.shadow).toBe("floating")
    expect(pastTooltip.props.pin.left).toBeCloseTo(74.4, 4)
    const pastDot = findNodes(past, (n) => n.props?.key === "usage-graph-hover-dot")[0]
    expect(pastDot.props.fill).toBe("accent")

    surface.props.onPointerMove(pointer(0.5))
    expect(redraw).toHaveBeenCalledTimes(3)
    const forecast = page.render(view)
    const forecastTooltip = findNodes(
      forecast,
      (n) => n.props?.key === "usage-graph-tooltip",
    )[0]
    const forecastText = collectText(forecastTooltip).join(" | ")
    expect(forecastText).toContain("Fri, Nov 20 · Forecast")
    expect(forecastText).toContain("79%")
    expect(forecastTooltip.props.pin.left).toBe(128)
    expect(forecastTooltip.props.pin.top).toBe(6)
    const crosshair = findNodes(
      forecast,
      (n) => n.props?.key === "usage-graph-crosshair",
    )[0]
    expect(crosshair).toBeDefined()
    expect(crosshair.props.pin).toEqual({ left: 295.5, top: 4 })
    expect(crosshair.props.h).toBe(192)
    const dot = findNodes(forecast, (n) => n.props?.key === "usage-graph-hover-dot")[0]
    expect(dot.props.fill).toBe("status-warning")
    expect(dot.props.pin.left).toBeCloseTo(291, 4)
    expect(dot.props.pin.top).toBeCloseTo(115.4, 4)

    aspect.props.onHover({ entered: false })
    expect(redraw).toHaveBeenCalledTimes(4)
    const cleared = page.render(view)
    const clearedTooltip = findNodes(
      cleared,
      (n) => n.props?.key === "usage-graph-tooltip",
    )[0]
    expect(clearedTooltip.props.opacity).toBe(0)
    expect(
      findNodes(cleared, (n) => n.props?.key === "usage-graph-tooltip-title")[0].content,
    ).toBe("")
    expect(
      findNodes(cleared, (n) => n.props?.key === "usage-graph-crosshair")[0].props.opacity,
    ).toBe(0)
    expect(
      findNodes(cleared, (n) => n.props?.key === "usage-graph-hover-dot")[0].props.opacity,
    ).toBe(0)
    aspect.props.onHover({ entered: false })
    expect(redraw).toHaveBeenCalledTimes(4)
    graph.dispose()
  } finally {
    nowSpy.mockRestore()
  }
})

it("renders local breakdown and info card helpers", () => {
  const ui = makeUi()
  const state = makeState({
    consoleModels: () => ({ state: "error", message: "offline" }),
  })
  const breakdowns = createBreakdowns({ ui, options: {} })
  const local = breakdowns.renderLocal(state)
  const localText = collectText(local).join(" | ")
  expect(localText).toContain("Local recorded spend in this allowance period.")
  expect(localText).toContain("Local pooled total")
  expect(localText).toContain("DeepSeek V4.1 Flash")

  const consoleNode = breakdowns.renderConsole(state)
  expect(consoleNode).toBeNull()

  const info = createInfoCard({ ui, System: { OpenExternal: vi.fn() } })
  const infoNode = info.render()
  expect(collectText(infoNode).join(" | ")).toContain("Peak pricing")
})
