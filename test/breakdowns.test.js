import { expect, it } from "vitest"
import breakdowns from "../gui/breakdowns.js"

const {
  MODEL_COLORS,
  consoleOverrides,
  localOverrides,
  consoleSummary,
  localModelRows,
  localSummary,
  formatDelta,
} = breakdowns

const model = (overrides = {}) => ({
  providerID: "opencode-go",
  modelID: "deepseek-v4.1-flash",
  name: "DeepSeek V4.1 Flash",
  cost: 50,
  requests: 1000,
  tokens: 1_000_000,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  ...overrides,
})

it("filters allowance overrides like the old cards", () => {
  expect(
    consoleOverrides({ allowances: { a: 10, b: 0, c: -1, d: Number.NaN, e: "5" } }),
  ).toEqual({ a: 10 })
  expect(
    localOverrides({ allowances: { a: 10, b: 0, c: -1, d: Number.NaN, e: "5" } }),
  ).toEqual({ a: 10, b: 0, c: -1 })
  expect(consoleOverrides({})).toEqual({})
})

it("calculates Console model rows, exclusions, totals and deltas", () => {
  const data = {
    models: [
      model(),
      model({
        modelID: "unknown-model",
        name: "Unknown Model",
        cost: 2,
        requests: 5,
        tokens: 100,
      }),
      model({ modelID: "deepseek-v4-pro", name: "DeepSeek V4 Pro", cost: 0 }),
    ],
    range: "period",
    from: "2026-11-05",
    to: "2026-11-20",
    totalCost: 52,
    source: "server",
    plan: "go",
  }
  const summary = consoleSummary(data, {}, "go", 52)
  expect(summary.rows).toHaveLength(3)
  expect(summary.rows[0]).toMatchObject({
    limit: 100,
    percent: 50,
    color: MODEL_COLORS[0],
  })
  expect(summary.rows[1].limit).toBeUndefined()
  expect(summary.rows[1].percent).toBeUndefined()
  expect(summary.rows[2]).toMatchObject({ limit: 15, percent: 0 })
  expect(summary.limitedRows).toHaveLength(2)
  expect(summary.calculated).toBe(50)
  expect(summary.server).toBe(52)
  expect(summary.delta).toBe(2)
  expect(summary.deltaSmall).toBe(false)
  expect(summary.excluded).toBe(1)
  expect(summary.totalCost).toBe(52)
  expect(formatDelta(2)).toBe("+2.0 pts")
  expect(formatDelta(-1.25)).toBe("-1.3 pts")
})

it("prorates the first day in Console summaries", () => {
  const fraction =
    (Date.parse("2026-11-05T07:00:06.000Z") - Date.parse("2026-11-05T00:00:00.000Z")) /
    (24 * 60 * 60 * 1000)
  const data = {
    models: [model({ cost: 24.99443409, requests: 9000, tokens: 3_600_000_000 })],
    range: "period",
    from: "2026-11-05",
    to: "2026-11-20",
    startAt: "2026-11-05T07:00:06.000Z",
    firstDayModels: [
      model({
        cost: 5.64251163,
        requests: 1826,
        tokens: 507_397_265,
      }),
    ],
    totalCost: 24.99443409,
    source: "server",
    plan: "go",
  }
  const summary = consoleSummary(data, {}, "go", 20)
  expect(summary.rows[0].model.cost).toBeCloseTo(24.99443409 - 5.64251163 * fraction)
  expect(summary.totalCost).toBeCloseTo(24.99443409 - 5.64251163 * fraction)
  expect(summary.deltaSmall).toBe(false)
  const withinOne = consoleSummary(data, {}, "go", summary.calculated + 0.4)
  expect(withinOne.deltaSmall).toBe(true)
  expect(consoleSummary(data, {}, "go", undefined).delta).toBeUndefined()
})

it("calculates local pooled totals and contributions", () => {
  const models = [
    {
      providerID: "opencode-go",
      modelID: "deepseek-v4.1-flash",
      name: "DeepSeek V4.1 Flash",
      monthlyCost: 50,
      weeklyCost: 25,
      rollingCost: 10,
      monthlyTokens: 1000,
    },
    {
      providerID: "opencode-go",
      modelID: "deepseek-v4-pro",
      name: "DeepSeek V4 Pro",
      monthlyCost: 7.5,
      weeklyCost: 3.75,
      rollingCost: 1.5,
      monthlyTokens: 500,
    },
  ]
  const summary = localSummary(models, {}, "go", 0)
  expect(summary.totalMonthly).toBe(100)
  expect(summary.totalWeekly).toBe(100)
  expect(summary.totalRolling).toBe(100)
  expect(summary.totalCost).toBe(57.5)
  expect(summary.contributions[0]).toMatchObject({ percent: 50, color: MODEL_COLORS[0] })
  expect(summary.contributions[1]).toMatchObject({ percent: 50, color: MODEL_COLORS[1] })

  const rows = localModelRows(models, { "deepseek-v4-pro": 30 }, "go")
  expect(rows[0].allowance).toBe(100)
  expect(rows[1].allowance).toBe(30)
  expect(localSummary(models, { "deepseek-v4-pro": 30 }, "go", 0).totalMonthly).toBe(75)
})
