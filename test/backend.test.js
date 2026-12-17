import { expect, it, vi } from "vitest"
import backendLib from "../gui/backend.js"
import requestLib from "../gui/request.js"
import usage from "../gui/usage.js"

const { createBackend } = backendLib
const { USAGE_URL } = requestLib
const { dataOf } = usage

const okBody = {
  usage: {
    rolling: { status: "ok", percent: 27, resetsAt: "2026-11-02T18:40:00.000Z" },
    weekly: { status: "ok", percent: 10, resetsAt: "2026-11-08T18:00:00.000Z" },
    monthly: { status: "ok", percent: 78, resetsAt: "2026-11-22T04:08:19.000Z" },
  },
}

const credentialBody = {
  data: [
    {
      id: "cred_1",
      integrationID: "opencode-go",
      label: "OpenCode Go",
      active: true,
      value: { type: "key", key: "oc_sk_test" },
    },
  ],
}

const consoleCredential = {
  id: "console",
  integrationID: "opencode",
  label: "Personal",
  active: true,
  value: {
    type: "oauth",
    access: "console-access",
    metadata: {
      server: "https://opencode.ai/console",
      orgID: "org_1",
      orgName: "Personal",
    },
  },
}

const consoleModelsBody = {
  items: [
    {
      provider: "opencode-go",
      model: "deepseek-v4.1-flash",
      totalCostMicroCents: "3163470740",
      totalRequests: "7610",
      totalInputTokens: "68789760",
      totalOutputTokens: "7430716",
      totalCacheReadTokens: "2991292170",
      totalCacheWrite5mTokens: "0",
      totalCacheWrite1hTokens: "0",
    },
    {
      provider: "opencode-go",
      model: "deepseek-v4-pro",
      totalCostMicroCents: "742366702",
      totalRequests: "686",
      totalInputTokens: "2946923",
      totalOutputTokens: "530766",
      totalCacheReadTokens: "139498752",
    },
    {
      provider: "opencode",
      model: "deepseek-v4.1-flash-free",
      totalCostMicroCents: "0",
      totalRequests: "545",
    },
  ],
}

function serverResponse({ status = 200, json, text = "" } = {}) {
  return { ok: status >= 200 && status < 300, status, json, text }
}

function httpResponse({ status = 200, json, text = "", headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    text,
    json,
  }
}

function makeBackend({ requestAsync, fetchAsync, options, log, directory } = {}) {
  const Server = {
    EncodeUri: (text) => encodeURIComponent(text),
    RequestAsync:
      requestAsync ||
      vi.fn(async (method, path) => {
        if (path.startsWith("/api/experimental/usage/limits")) {
          return serverResponse({ json: { location: {}, data: null } })
        }
        if (path === "/api/credential") {
          return serverResponse({ json: credentialBody })
        }
        throw new Error(`unexpected server request ${method} ${path}`)
      }),
  }
  const Http = {
    FetchAsync: fetchAsync || vi.fn(async () => httpResponse({ json: okBody })),
  }
  const api = createBackend({
    Server,
    Http,
    options,
    directory: directory || (() => "/workspace"),
    log,
  })
  return { api, Server, Http }
}

it("caches a success per server and credential, and force bypasses it", async () => {
  const calls = []
  const requestAsync = vi.fn(async (method, path, body, options) => {
    calls.push({ method, path, body, options })
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") {
      return serverResponse({ json: credentialBody })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  let usageCalls = 0
  const fetchAsync = vi.fn(async (request) => {
    if (request.url === USAGE_URL) {
      usageCalls += 1
      return httpResponse({ json: okBody })
    }
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })

  const first = await api.get({ server: "local" })
  expect(first.state).toBe("ok")

  const second = await api.get({ server: "local" })
  expect(second).toEqual(first)
  expect(usageCalls).toBe(1)

  const forced = await api.get({ server: "local", force: true })
  expect(forced.state).toBe("ok")
  expect(usageCalls).toBe(2)

  const limitsCall = calls.find((call) => call.path.startsWith("/api/experimental/usage/limits"))
  expect(limitsCall.path).toContain("location%5Bdirectory%5D=%2Fworkspace")
  expect(limitsCall.options).toEqual({ server: "local", timeout: 10 })
  const credentialCall = calls.find((call) => call.path === "/api/credential")
  expect(credentialCall.options).toEqual({ server: "local", timeout: 10 })
})

it("prefers the signed-in Console usage limits", async () => {
  const consoleBody = {
    data: {
      workspace: {
        id: "org_1",
        name: "Personal",
        usageURL: "https://opencode.ai/console/org_1/activity/overview",
      },
      go: {
        rolling: { percent: 10, limited: false, resetsAt: Date.now() + 1000 },
        weekly: { percent: 22, limited: false, resetsAt: Date.now() + 2000 },
        monthly: { percent: 83, limited: false, resetsAt: Date.now() + 3000 },
      },
      budgets: [],
    },
  }
  const requestAsync = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: consoleBody })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  const result = await api.get({ server: "local" })
  expect(result.state).toBe("ok")
  if (result.state === "ok") {
    expect(result.data.windows.monthly.percent).toBe(83)
    expect(result.data.workspace?.name).toBe("Personal")
  }
  expect(
    requestAsync.mock.calls.filter(([, path]) => path === "/api/credential"),
  ).toHaveLength(0)
})

it("returns Console per-model spend for the signed-in workspace", async () => {
  const calls = []
  const requestAsync = vi.fn(async (method, path) => {
    if (path === "/api/credential") {
      return serverResponse({ json: { data: [consoleCredential] } })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    const url = request.url
    calls.push(request)
    if (url.includes("/console/api/usage/models")) {
      return httpResponse({ json: consoleModelsBody })
    }
    if (url.includes("/console/api/billing/credit-invoices")) {
      return httpResponse({
        json: [
          {
            attemptType: "go_upgrade",
            product: "go-teams",
            status: "paid",
            paidAt: "2026-11-05T07:00:06.000Z",
          },
        ],
      })
    }
    if (url.includes("/console/api/activity/go")) {
      return httpResponse({
        json: {
          startsAt: "2026-11-05T07:00:06.000Z",
          daily: [
            {
              date: "2026-11-05",
              totalCostMicroCents: "379773979",
              totalRequests: "1247",
            },
          ],
        },
      })
    }
    throw new Error(`unexpected fetch ${url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  const result = await api.consoleModels({ server: "local" })
  expect(result.state).toBe("ok")
  if (result.state === "ok") {
    expect(result.data.range).toBe("30d")
    expect(result.data.source).toBe("server")
    expect(result.data.plan).toBe("go-teams")
    expect(result.data.activity?.daily[0].cost).toBeCloseTo(3.79773979)
    expect(result.data.models).toHaveLength(2)
    expect(result.data.models[0].modelID).toBe("deepseek-v4.1-flash")
    expect(result.data.models[0].cost).toBeCloseTo(31.6347074)
    expect(result.data.models[1].cost).toBeCloseTo(7.42366702)
    expect(result.data.totalCost).toBeCloseTo(39.05837442)
  }

  const modelCall = calls.find((request) => request.url.includes("/console/api/usage/models"))
  expect(modelCall.url).toContain("range=30d")
  expect(modelCall.url).toContain("pageSize=100")
  expect(modelCall.timeout).toBe(10)
  expect(modelCall.headers.Authorization).toBe("Bearer console-access")
  expect(modelCall.headers["x-org-id"]).toBe("org_1")
  expect(modelCall.headers.Accept).toBe("application/json")
  expect(modelCall.headers["User-Agent"]).toBe("opencode-go-usage/0.1.0")

  await api.consoleModels({ server: "local" })
  expect(
    calls.filter((request) => request.url.includes("/console/api/usage/models")),
  ).toHaveLength(1)
})

it("fetches the first calendar day to prorate a mid-day Go start", async () => {
  const model = {
    provider: "opencode-go",
    model: "deepseek-v4.1-flash",
    totalCostMicroCents: "1000000000",
    totalRequests: "1000",
    totalInputTokens: "100",
    totalOutputTokens: "50",
    totalCacheReadTokens: "10",
    totalCacheWrite5mTokens: "0",
    totalCacheWrite1hTokens: "0",
  }
  const calls = []
  const requestAsync = vi.fn(async (method, path) => {
    if (path === "/api/credential") {
      return serverResponse({ json: { data: [consoleCredential] } })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    const url = request.url
    calls.push(url)
    if (url.includes("/console/api/usage/models") && url.includes("to=2026-11-05&")) {
      return httpResponse({
        json: {
          items: [{ ...model, totalCostMicroCents: "500000000", totalRequests: "400" }],
        },
      })
    }
    if (url.includes("/console/api/usage/models")) {
      return httpResponse({ json: { items: [model] } })
    }
    if (url.includes("/console/api/billing/credit-invoices")) {
      return httpResponse({ json: [] })
    }
    if (url.includes("/console/api/activity/go")) {
      return httpResponse({
        json: { startsAt: "2026-11-05T07:00:06.000Z", daily: [] },
      })
    }
    throw new Error(`unexpected fetch ${url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  const result = await api.consoleModels({
    server: "local",
    from: "2026-11-05",
    to: "2026-11-09",
    startAt: "2026-11-05T07:00:06.000Z",
  })
  expect(result.state).toBe("ok")
  if (result.state === "ok") {
    expect(result.data.startAt).toBe("2026-11-05T07:00:06.000Z")
    expect(result.data.firstDayModels?.[0].cost).toBeCloseTo(5)
  }
  expect(calls.filter((url) => url.includes("/console/api/usage/models"))).toHaveLength(2)
  expect(calls.some((url) => url.includes("from=2026-11-05&to=2026-11-05"))).toBe(true)
})

it("prefers this desktop's Console account for a remote server", async () => {
  const calls = []
  const requestAsync = vi.fn(async (method, path, body, options) => {
    calls.push({ server: options?.server, path })
    if (options?.server === "local" && path === "/api/credential") {
      return serverResponse({ json: { data: [consoleCredential] } })
    }
    if (options?.server === "remote" && path === "/api/credential") {
      return serverResponse({ json: credentialBody })
    }
    throw new Error(`unexpected server request ${options?.server} ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    if (request.url.includes("/console/api/usage/models")) {
      return httpResponse({ json: consoleModelsBody })
    }
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const log = { info: vi.fn(), warn: vi.fn() }
  const { api } = makeBackend({ requestAsync, fetchAsync, log })
  const result = await api.consoleModels({ server: "remote" })
  expect(result.state).toBe("ok")
  if (result.state === "ok") {
    expect(result.data.source).toBe("desktop")
    expect(result.data.models[0].modelID).toBe("deepseek-v4.1-flash")
  }
  expect(calls.some((call) => call.server === "local" && call.path === "/api/credential")).toBe(true)
  expect(calls.some((call) => call.server === "remote" && call.path === "/api/credential")).toBe(false)
  expect(log.info).toHaveBeenCalledWith("opencode-go console models using this desktop", {
    server: "remote",
  })
})

it("falls back to the remote Console account when the desktop has none", async () => {
  const remoteConsole = {
    id: "remote-console",
    integrationID: "opencode",
    label: "Remote",
    active: true,
    value: {
      type: "oauth",
      access: "remote-access",
      metadata: {
        server: "https://opencode.ai/console",
        orgID: "org_remote",
      },
    },
  }
  const models = {
    items: [
      {
        provider: "opencode-go",
        model: "deepseek-v4-pro",
        totalCostMicroCents: "742366702",
        totalRequests: "686",
        totalInputTokens: "2946923",
        totalOutputTokens: "530766",
        totalCacheReadTokens: "139498752",
      },
    ],
  }
  const calls = []
  const requestAsync = vi.fn(async (method, path, body, options) => {
    calls.push({ server: options?.server, path })
    if (options?.server === "local" && path === "/api/credential") {
      return serverResponse({ json: credentialBody })
    }
    if (options?.server === "remote" && path === "/api/credential") {
      return serverResponse({ json: { data: [remoteConsole] } })
    }
    throw new Error(`unexpected server request ${options?.server} ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    if (request.url.includes("/console/api/usage/models")) {
      return httpResponse({ json: models })
    }
    if (request.url.includes("/console/api/billing/credit-invoices")) {
      return httpResponse({ json: [] })
    }
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  const result = await api.consoleModels({ server: "remote" })
  expect(result.state).toBe("ok")
  if (result.state === "ok") {
    expect(result.data.source).toBe("server")
    expect(result.data.plan).toBe("go")
  }
  expect(calls.some((call) => call.server === "local" && call.path === "/api/credential")).toBe(true)
  expect(calls.some((call) => call.server === "remote" && call.path === "/api/credential")).toBe(true)
})

it("reports an error when Console isn't signed in for per-model spend", async () => {
  const requestAsync = vi.fn(async (method, path) => {
    if (path === "/api/credential") return serverResponse({ json: credentialBody })
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  const result = await api.consoleModels({ server: "local" })
  expect(result).toEqual({
    state: "error",
    message: "Sign in to OpenCode Console to load per-model Console costs.",
  })
})

it("uses the configured plan when billing invoices are unavailable", async () => {
  const requestAsync = vi.fn(async (method, path) => {
    if (path === "/api/credential") {
      return serverResponse({ json: { data: [consoleCredential] } })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    if (request.url.includes("/console/api/usage/models")) {
      return httpResponse({ json: consoleModelsBody })
    }
    if (request.url.includes("/console/api/billing/credit-invoices")) {
      throw new Error("billing offline")
    }
    if (request.url.includes("/console/api/activity/go")) {
      throw new Error("activity offline")
    }
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const { api } = makeBackend({
    requestAsync,
    fetchAsync,
    options: { plan: "go-plus" },
  })
  const result = await api.consoleModels({ server: "local" })
  expect(result.state).toBe("ok")
  if (result.state === "ok") {
    expect(result.data.plan).toBe("go-plus")
    expect(result.data.activity).toBeUndefined()
  }
})

it("keeps the last good reading when a forced refresh fails", async () => {
  let fail = false
  const requestAsync = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") {
      return serverResponse({ json: credentialBody })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async () => {
    if (fail) throw new Error("offline")
    return httpResponse({ json: okBody })
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  await api.get({ server: "local" })
  fail = true
  const stale = await api.get({ server: "local", force: true })
  expect(stale.state).toBe("error")
  expect(dataOf(stale)?.stale).toBe(true)
  expect(dataOf(stale)?.windows.monthly.percent).toBe(78)
})

it("reports unavailable for missing or invalid credentials", async () => {
  const invalidLocal = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") return serverResponse({ json: {} })
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const local = makeBackend({ requestAsync: invalidLocal, fetchAsync })
  expect(await local.api.get({ server: "local" })).toEqual({
    state: "unavailable",
    message: "Couldn't check your OpenCode connection.",
  })

  const remoteCalls = []
  const remoteFail = vi.fn(async (method, path, body, options) => {
    remoteCalls.push({ server: options?.server, path })
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") return serverResponse({ status: 500, text: "" })
    throw new Error(`unexpected server request ${path}`)
  })
  const remote = makeBackend({ requestAsync: remoteFail, fetchAsync })
  const result = await remote.api.get({ server: "remote" })
  expect(result).toEqual({
    state: "unavailable",
    message: "Couldn't check the remote OpenCode connection.",
  })
  expect(fetchAsync).not.toHaveBeenCalled()
  expect(remoteCalls.some((call) => call.server === "remote" && call.path === "/api/credential")).toBe(true)
})

it("preserves console-only and signed-out states", async () => {
  const consoleOnly = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") {
      return serverResponse({
        json: {
          data: [
            {
              id: "c",
              integrationID: "opencode-go",
              label: "Go",
              active: true,
              value: { type: "oauth" },
            },
          ],
        },
      })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const first = makeBackend({ requestAsync: consoleOnly, fetchAsync })
  expect(await first.api.get({ server: "local" })).toEqual({ state: "console-only" })

  const signedOut = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") return serverResponse({ json: { data: [] } })
    throw new Error(`unexpected server request ${path}`)
  })
  const second = makeBackend({ requestAsync: signedOut, fetchAsync })
  expect(await second.api.get({ server: "local" })).toEqual({ state: "signed-out" })
  expect(fetchAsync).not.toHaveBeenCalled()
})

it("coalesces concurrent requests for the same credential", async () => {
  let release
  const pending = new Promise((resolve) => {
    release = resolve
  })
  let usageCalls = 0
  const requestAsync = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") return serverResponse({ json: credentialBody })
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    if (request.url === USAGE_URL) {
      usageCalls += 1
      return pending
    }
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  const first = api.get({ server: "local" })
  const second = api.get({ server: "local" })

  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(usageCalls).toBe(1)
  release(httpResponse({ json: okBody }))

  const [a, b] = await Promise.all([first, second])
  expect(a.state).toBe("ok")
  expect(b).toEqual(a)
})

it("logs a sanitized state change without the key", async () => {
  const requestAsync = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") return serverResponse({ json: credentialBody })
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async () => httpResponse({ status: 401, text: "{}" }))
  const log = { info: vi.fn(), warn: vi.fn() }
  const { api } = makeBackend({ requestAsync, fetchAsync, log })
  const result = await api.get({ server: "local" })
  expect(result.state).toBe("rejected")
  expect(log.warn).toHaveBeenCalledWith("opencode-go usage unavailable", {
    server: "local",
    state: "rejected",
  })
  expect(JSON.stringify(log.warn.mock.calls)).not.toContain("oc_sk_test")
})

it("retains last good when the credential endpoint fails after a success", async () => {
  let failCredentials = false
  const requestAsync = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") {
      if (failCredentials) return serverResponse({ status: 500, text: "" })
      return serverResponse({ json: credentialBody })
    }
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async () => httpResponse({ json: okBody }))
  const { api } = makeBackend({ requestAsync, fetchAsync })

  await api.get({ server: "local" })
  failCredentials = true
  const stale = await api.get({ server: "local", force: true })
  expect(stale.state).toBe("unavailable")
  expect(dataOf(stale)?.stale).toBe(true)
  expect(dataOf(stale)?.windows.monthly.percent).toBe(78)
})

it("falls through to the Go key when Console limits data is null", async () => {
  const requestAsync = vi.fn(async (method, path) => {
    if (path.startsWith("/api/experimental/usage/limits")) {
      return serverResponse({ json: { location: {}, data: null } })
    }
    if (path === "/api/credential") return serverResponse({ json: credentialBody })
    throw new Error(`unexpected server request ${path}`)
  })
  const fetchAsync = vi.fn(async (request) => {
    if (request.url === USAGE_URL) return httpResponse({ json: okBody })
    throw new Error(`unexpected fetch ${request.url}`)
  })
  const { api } = makeBackend({ requestAsync, fetchAsync })
  const result = await api.get({ server: "local" })
  expect(result.state).toBe("ok")
  if (result.state === "ok") {
    expect(result.data.windows.monthly.percent).toBe(78)
  }
})
