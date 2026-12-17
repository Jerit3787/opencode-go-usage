import { expect, it, vi } from "vitest"
import stateLib from "../gui/state.js"
import usage from "../gui/usage.js"

const { createUsageState, targetServer } = stateLib
const { dataOf } = usage

const NOW = Date.UTC(2026, 10, 20, 12, 0, 0)
const MONTHLY_RESET = Date.UTC(2026, 11, 5, 7, 0, 0)

function deferred() {
  let resolve
  const promise = new Promise((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function ok(percent, extra = {}) {
  return {
    state: "ok",
    data: {
      windows: {
        rolling: { percent, limited: false, resetsAt: MONTHLY_RESET - 1000 },
        weekly: { percent: 10, limited: false, resetsAt: MONTHLY_RESET - 2000 },
        monthly: { percent: 20, limited: false, resetsAt: MONTHLY_RESET },
      },
      updatedAt: NOW,
      stale: false,
      ...extra,
    },
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function makeSignal() {
  const callbacks = []
  return {
    Connect(callback) {
      callbacks.push(callback)
      return {
        Connected: true,
        Disconnect() {
          const index = callbacks.indexOf(callback)
          if (index >= 0) callbacks.splice(index, 1)
        },
      }
    },
    Fire(...args) {
      for (const callback of [...callbacks]) callback(...args)
    },
  }
}

function makeChanged() {
  let version = 0
  return {
    Fire() {
      version += 1
    },
    Version() {
      return version
    },
  }
}

function setup({
  routed = { id: "s1", serverId: "local", directory: "/workspace" },
  current = null,
  get,
  consoleModels,
  requestAsync,
  options = {},
  commandsRun = () => false,
} = {}) {
  const routedChanged = makeSignal()
  const serversChanged = makeSignal()
  const changed = makeChanged()
  let routedValue = routed
  let currentValue = current
  const calls = []
  const backend = {
    get: vi.fn(async (input) => {
      calls.push(input)
      if (get) return get(input)
      return ok(20)
    }),
    consoleModels: vi.fn(
      consoleModels ||
        (async () => ({ state: "error", message: "Console model usage couldn't be loaded." })),
    ),
  }
  const Server = {
    RequestAsync: vi.fn(
      requestAsync ||
        (async () => ({
          ok: true,
          status: 200,
          json: { data: { models: [] } },
        })),
    ),
  }
  const Layout = { OpenSettings: vi.fn() }
  const Commands = { Run: vi.fn(commandsRun) }
  const Toast = { Show: vi.fn() }
  const System = { OpenExternal: vi.fn() }
  let pollFn = null
  let pollMs = null
  let cleared = false
  const state = createUsageState({
    backend,
    Sessions: {
      Routed: () => routedValue,
      RoutedChanged: routedChanged,
    },
    Servers: {
      Current: () => currentValue,
      Changed: serversChanged,
    },
    Server,
    Layout,
    Commands,
    Toast,
    System,
    options,
    changed,
    now: () => NOW,
    setInterval: (fn, ms) => {
      pollFn = fn
      pollMs = ms
      return 42
    },
    clearInterval: () => {
      cleared = true
    },
  })
  return {
    state,
    backend,
    Server,
    Layout,
    Commands,
    Toast,
    System,
    changed,
    calls,
    routedChanged,
    serversChanged,
    setRouted(next) {
      routedValue = next
      routedChanged.Fire(next)
    },
    setCurrent(next) {
      currentValue = next
      serversChanged.Fire()
    },
    poll() {
      if (pollFn) pollFn()
    },
    pollMs: () => pollMs,
    wasCleared: () => cleared,
  }
}

it("resolves the target server key with local fallback and sidecar alias", () => {
  expect(targetServer("remote", "other")).toBe("remote")
  expect(targetServer(undefined, "other")).toBe("other")
  expect(targetServer(undefined, null)).toBe("local")
  expect(targetServer("sidecar", "other")).toBe("local")
})

it("ignores an older server response and hides another server's reading", async () => {
  const a = deferred()
  const b = deferred()
  const ctx = setup({
    routed: { id: "s1", serverId: "a", directory: "/a" },
    get: (input) => {
      const id = input.server ?? "local"
      return id === "a" ? a.promise : b.promise
    },
  })

  await tick()
  expect(ctx.calls.map((call) => call.server)).toContain("a")
  expect(ctx.state.result()).toBeUndefined()
  expect(ctx.state.initialLoading()).toBe(true)

  ctx.setRouted({ id: "s2", serverId: "b", directory: "/b" })
  await tick()
  expect(ctx.calls.map((call) => call.server)).toContain("b")
  expect(ctx.state.result()).toBeUndefined()

  b.resolve(ok(20))
  await tick()
  const afterB = ctx.state.result()
  expect(afterB?.state).toBe("ok")
  expect(ctx.state.initialLoading()).toBe(false)
  if (afterB?.state === "ok") {
    expect(afterB.data.windows.rolling.percent).toBe(20)
  }

  a.resolve(ok(10))
  await tick()
  const afterA = ctx.state.result()
  expect(afterA?.state).toBe("ok")
  if (afterA?.state === "ok") {
    expect(afterA.data.windows.rolling.percent).toBe(20)
  }

  ctx.state.dispose()
  expect(ctx.wasCleared()).toBe(true)
})

it("keeps the last reading when a refresh rejects", async () => {
  let fail = false
  const ctx = setup({
    routed: { id: "s1", serverId: "sidecar", directory: "/workspace" },
    get: async () => {
      if (fail) throw new Error("offline")
      return ok(20)
    },
  })

  await tick()
  expect(ctx.state.result()?.state).toBe("ok")
  expect(ctx.state.initialLoading()).toBe(false)
  expect(ctx.calls[0].server).toBe("local")

  fail = true
  await ctx.state.refresh({ server: "sidecar", force: true })
  const stale = ctx.state.result()
  expect(stale?.state).toBe("error")
  if (stale?.state === "error") {
    expect(stale.data?.stale).toBe(true)
    expect(stale.data?.windows.rolling.percent).toBe(20)
  }

  ctx.state.dispose()
})

it("falls back to Servers.Current and then local when there is no routed session", async () => {
  const remote = setup({ routed: null, current: "remote" })
  await tick()
  expect(remote.calls[0].server).toBe("remote")
  remote.state.dispose()

  const local = setup({ routed: null, current: null })
  await tick()
  expect(local.calls[0].server).toBe("local")
  local.state.dispose()
})

it("polls every 60 seconds and refreshes on a routed session change", async () => {
  const ctx = setup()
  await tick()
  const initialCalls = ctx.backend.get.mock.calls.length
  expect(ctx.pollMs()).toBe(60_000)
  ctx.poll()
  await tick()
  expect(ctx.backend.get.mock.calls.length).toBe(initialCalls + 1)

  ctx.setRouted({ id: "s2", serverId: "local", directory: "/other" })
  await tick()
  expect(ctx.backend.get.mock.calls.length).toBe(initialCalls + 2)
  ctx.state.dispose()
})

it("refreshes console models by range attempts and merges local session stats", async () => {
  const consoleCalls = []
  const ctx = setup({
    get: async () => ok(20),
    consoleModels: async (input) => {
      consoleCalls.push(input)
      if (input.from && input.to) {
        return {
          state: "ok",
          data: { range: "30d", models: [], totalCost: 0, source: "server", plan: "go" },
        }
      }
      return {
        state: "ok",
        data: { range: "period", since: input.since, models: [], totalCost: 0, source: "server", plan: "go-teams" },
      }
    },
    requestAsync: async (method, path, body, options) => {
      expect(method).toBe("GET")
      expect(path).toContain("/api/experimental/session/stats?")
      expect(path).toContain("tools=none")
      expect(options).toEqual({ server: "local", timeout: 10 })
      return {
        ok: true,
        status: 200,
        json: {
          data: {
            models: [
              {
                model: { id: "deepseek-v4.1-flash", providerID: "opencode-go" },
                cost: 10,
                tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
              },
            ],
          },
        },
      }
    },
  })
  await tick()
  consoleCalls.length = 0
  await ctx.state.refreshModels({ force: true })
  await tick()

  expect(consoleCalls).toHaveLength(2)
  expect(consoleCalls[0]).toMatchObject({
    server: "local",
    force: true,
    from: "2026-11-05",
    to: "2026-11-20",
    startAt: "2026-11-05T07:00:00.000Z",
  })
  expect(consoleCalls[1]).toMatchObject({
    server: "local",
    force: true,
    since: "2026-11-05T07:00:00.000Z",
  })

  const models = ctx.state.models()
  expect(models?.state).toBe("ok")
  if (models?.state === "ok") {
    expect(models.data.models).toHaveLength(1)
    expect(models.data.models[0].monthlyCost).toBe(10)
    expect(models.data.models[0].weeklyCost).toBe(10)
    expect(models.data.models[0].rollingCost).toBe(10)
    expect(models.data.totalMonthlyCost).toBe(10)
    expect(models.data.serverMonthlyPercent).toBe(20)
    expect(models.data.monthlyFrom).toBe(Date.parse("2026-11-05T07:00:00.000Z"))
    expect(models.data.monthlyTo).toBe(NOW)
  }
  expect(ctx.state.modelsLoading()).toBe(false)

  const consoleResult = ctx.state.consoleModels()
  expect(consoleResult?.state).toBe("ok")
  if (consoleResult?.state === "ok") {
    expect(consoleResult.data.range).toBe("period")
  }
  expect(ctx.state.plan()).toBe("go-teams")

  const statsCalls = ctx.Server.RequestAsync.mock.calls.map((call) => call[1])
  expect(statsCalls).toHaveLength(3)
  expect(statsCalls.every((path) => path.includes(`to=${NOW}`))).toBe(true)
  expect(statsCalls.some((path) => path.includes(`from=${NOW - 7 * 24 * 60 * 60 * 1000}`))).toBe(true)
  expect(statsCalls.some((path) => path.includes(`from=${NOW - 5 * 60 * 60 * 1000}`))).toBe(true)

  ctx.state.dispose()
})

it("reports a local model error when session stats fail", async () => {
  const ctx = setup({
    requestAsync: async () => ({ ok: false, status: 500, text: "" }),
  })
  await tick()
  await ctx.state.refreshModels()
  await tick()
  expect(ctx.state.models()).toEqual({
    state: "error",
    message: "Model usage couldn't be loaded.",
  })
  ctx.state.dispose()
})

it("uses the configured plan until Console model data is ready", async () => {
  const ctx = setup({ options: { plan: "go-plus" } })
  await tick()
  expect(ctx.state.plan()).toBe("go-plus")
  ctx.state.dispose()

  const withConsole = setup({
    consoleModels: async () => ({
      state: "ok",
      data: { range: "30d", models: [], totalCost: 0, source: "server", plan: "go-teams" },
    }),
  })
  await tick()
  expect(withConsole.state.plan()).toBe("go-teams")
  withConsole.state.dispose()
})

it("opens settings, console, and reports a failed connect command", async () => {
  const ctx = setup({
    get: async () =>
      ok(20, {
        workspace: {
          id: "org_1",
          name: "Personal",
          usageURL: "https://opencode.ai/console/org_1/activity/overview",
        },
      }),
  })
  await tick()
  ctx.state.openSettings()
  expect(ctx.Layout.OpenSettings).toHaveBeenCalledWith("opencode-go-usage")

  ctx.state.openConsole()
  expect(ctx.System.OpenExternal).toHaveBeenCalledWith(
    "https://opencode.ai/console/org_1/activity/overview",
  )

  ctx.state.connect()
  expect(ctx.Toast.Show).toHaveBeenCalledWith({
    title: "Run /connect to add OpenCode Go.",
    variant: "error",
  })

  ctx.Commands.Run.mockReturnValue(true)
  ctx.Toast.Show.mockClear()
  ctx.state.connect()
  expect(ctx.Toast.Show).not.toHaveBeenCalled()

  const versionBefore = ctx.state.version()
  ctx.changed.Fire()
  expect(ctx.state.version()).toBe(versionBefore + 1)
  ctx.state.dispose()

  const noWorkspace = setup({ get: async () => ok(20) })
  await tick()
  noWorkspace.state.openConsole()
  expect(noWorkspace.System.OpenExternal).toHaveBeenCalledWith("https://opencode.ai/console")
  noWorkspace.state.dispose()
})

it("does not hide data from another server and tracks result/console model states", async () => {
  const ctx = setup({
    routed: { id: "s1", serverId: "a", directory: "/a" },
    get: async (input) => ok(input.server === "a" ? 11 : 22),
  })
  await tick()
  const result = ctx.state.result()
  expect(result?.state).toBe("ok")
  expect(dataOf(result)?.windows.rolling.percent).toBe(11)
  expect(ctx.state.server()).toBe("a")
  ctx.state.dispose()
})
