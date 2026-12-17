import { expect, it, vi } from "vitest"
import graphLib from "../gui/usage-graph.js"
import projectionLib from "../gui/projection.js"

const { buildGraphSvg, createUsageGraph, dateLabel, graphHover, graphModel, resolvePalette } =
  graphLib
const { buildProjection, DAY_MS } = projectionLib

const start = Date.UTC(2026, 10, 5, 7, 0, 6)
const reset = Date.UTC(2026, 11, 5, 7, 0, 6)
const now = start + 4 * DAY_MS

const activity = {
  startsAt: new Date(start).toISOString(),
  daily: [
    { date: "2026-11-05", cost: 10, requests: 100 },
    { date: "2026-11-06", cost: 30, requests: 200 },
  ],
}

function fakeState({ consoleModels, result }) {
  return {
    consoleModels: () => consoleModels,
    result: () => result,
    plan: () => "go",
  }
}

it("derives the graph model from Console activity and the server monthly meter", () => {
  const state = fakeState({
    consoleModels: {
      state: "ok",
      data: {
        plan: "go-teams",
        activity,
        models: [],
        range: "period",
        totalCost: 0,
        source: "server",
      },
    },
    result: {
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
    },
  })
  const model = graphModel(state, now)
  expect(model.plan).toBe("go-teams")
  expect(model.graph?.percent).toBe(21)
  expect(model.graph?.forecast).toBeCloseTo(157.5)
  expect(dateLabel(start)).toBe("Nov 5")

  const withoutActivity = graphModel(
    fakeState({
      consoleModels: { state: "ok", data: { plan: "go", models: [] } },
      result: state.result(),
    }),
    now,
  )
  expect(withoutActivity.graph).toBeUndefined()
})

it("resolves opaque theme colors for the SVG image", () => {
  const theme = {
    Resolve: (token) => {
      const colors = {
        "surface-1": "#101010ff",
        accent: "#112233ff",
        "text-interactive": "#223344ff",
        "status-warning": "#aa8800ff",
        "text-faint": "#777777ff",
        "border-weak": "#ffffff33",
        "bg-base": "#000000ff",
      }
      return colors[token]
    },
    Current: () => ({ id: "oc-2", name: "OpenCode" }),
    IsDark: () => true,
  }
  const palette = resolvePalette(theme)
  expect(palette.key).toBe("oc-2:dark")
  expect(palette.accent).toBe("#112233")
  expect(palette.warning).toBe("#aa8800")
  expect(palette.background).toBe("#101010")
  expect(palette.border).toMatch(/^#[0-9a-f]{6}$/)
  expect(palette.border).not.toBe("#ffffff")
})

it("builds a self-contained SVG with resolved colors and markers", () => {
  const projection = buildProjection(activity, 21, reset, now)
  const palette = {
    key: "oc-2:light",
    accent: "#112233",
    accentText: "#223344",
    warning: "#aa8800",
    faint: "#777777",
    border: "#333333",
    background: "#ffffff",
  }
  const svg = buildGraphSvg(projection, palette)
  expect(svg.startsWith("<svg ")).toBe(true)
  expect(svg).toContain('viewBox="38 12 592 200"')
  expect(svg).toContain(projection.usagePath)
  expect(svg).toContain(projection.forecastPath)
  expect(svg).toContain('stroke-dasharray="4 4"')
  expect(svg).toContain("#112233")
  expect(svg).toContain("#aa8800")
  expect(svg).not.toContain("var(--")
  expect(svg).not.toContain("<text")
})

it("maps pointer positions to snapped usage and forecast hover points", () => {
  const graph = buildProjection(activity, 21, reset, now)

  expect(graphHover(graph, 0)).toMatchObject({
    day: 0,
    date: start,
    dateText: "Thu, Nov 5",
    value: 0,
    isForecast: false,
  })

  const past = graphHover(graph, 0.1)
  expect(past).toMatchObject({
    day: 3,
    date: start + 3 * DAY_MS,
    dateText: "Sun, Nov 8",
    isForecast: false,
  })
  expect(past.value).toBeCloseTo(16.2153, 4)

  const forecast = graphHover(graph, 0.5)
  expect(forecast).toMatchObject({
    day: 15,
    date: start + 15 * DAY_MS,
    dateText: "Fri, Nov 20",
    isForecast: true,
  })
  expect(forecast.value).toBeCloseTo(78.75)

  const end = graphHover(graph, 1)
  expect(end).toMatchObject({
    day: 30,
    date: reset,
    dateText: "Sat, Dec 5",
    value: 157.5,
    isForecast: true,
  })

  const withoutForecast = buildProjection(activity, 0, reset, now)
  expect(graphHover(withoutForecast, 0.9)).toMatchObject({
    day: 4,
    date: start + 4 * DAY_MS,
    dateText: "Mon, Nov 9",
    value: 0,
    isForecast: false,
  })
})

it("creates, reuses and releases the SVG image handle", () => {
  const released = []
  let nextId = 1
  const images = {
    FromSvg: vi.fn(() => ({ id: nextId++ })),
    State: vi.fn((id) => ({ status: "loaded" })),
    Release: vi.fn((id) => released.push(id)),
  }
  const theme = {
    Resolve: () => "#112233ff",
    Current: () => ({ id: "oc-2" }),
    IsDark: () => false,
  }
  const graph = createUsageGraph({ ui: {}, images, theme, components: {} })
  const state = fakeState({
    consoleModels: {
      state: "ok",
      data: { plan: "go", activity, models: [], range: "period", totalCost: 0, source: "server" },
    },
    result: {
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
    },
  })
  const first = graph.prepare(state, now)
  expect(first.imageId).toEqual({ id: 1 })
  expect(first.imageStatus).toBe("loaded")
  expect(images.FromSvg).toHaveBeenCalledTimes(1)

  const second = graph.prepare(state, now)
  expect(second.imageId).toEqual({ id: 1 })
  expect(images.FromSvg).toHaveBeenCalledTimes(1)

  const later = graph.prepare(state, now + 500)
  expect(later.imageId).toEqual({ id: 1 })
  expect(images.FromSvg).toHaveBeenCalledTimes(1)

  graph.prepare(
    fakeState({ consoleModels: { state: "error" }, result: state.result() }),
    now,
  )
  expect(released).toEqual([{ id: 1 }])

  graph.dispose()
})
