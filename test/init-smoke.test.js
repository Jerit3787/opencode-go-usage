import { expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const requireFromHere = createRequire(import.meta.url)
const testDir = dirname(fileURLToPath(import.meta.url))
const guiDir = resolve(testDir, "..", "gui")
const initSource = readFileSync(resolve(guiDir, "init.js"), "utf8")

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

function makeSignal() {
  return {
    Connect: vi.fn(() => ({ Connected: true, Disconnect: vi.fn() })),
  }
}

const tick = () => new Promise((resolveTick) => setTimeout(resolveTick, 0))

it("wires the window half contributions and callbacks end-to-end", async () => {
  const ui = makeUi()
  const now = Date.now()
  const contributions = {}
  const scheduled = []
  const fakeTask = {
    signal: { aborted: false },
    delay(_seconds, callback) {
      scheduled.push(callback)
      return { cancel() {} }
    },
    spawn(callback) {
      void Promise.resolve().then(callback)
      return { cancel() {} }
    },
    defer(callback) {
      return fakeTask.spawn(callback)
    },
    cancel() {},
    wait: async () => 0,
  }
  let setup = null
  const plugin = {
    defineWindow(fn) {
      setup = fn
      return { half: "window" }
    },
  }
  const moduleObj = { exports: {} }
  const fakeRequire = (id) => {
    if (id === "@opencode/plugin") return plugin
    if (id === "@opencode/ui") return ui
    if (id.startsWith("./")) return requireFromHere(resolve(guiDir, id))
    throw new Error(`unexpected require ${id}`)
  }
  const run = new Function("require", "module", "exports", "task", initSource)
  run(fakeRequire, moduleObj, moduleObj.exports, fakeTask)
  expect(moduleObj.exports).toEqual({ half: "window" })
  expect(typeof setup).toBe("function")

  const limitsBody = {
    location: { directory: "/workspace" },
    data: {
      workspace: {
        id: "org_1",
        name: "Personal",
        usageURL: "https://opencode.ai/console/org_1/activity/overview",
      },
      go: {
        rolling: { percent: 27, limited: false, resetsAt: now + 1000 },
        weekly: { percent: 10, limited: false, resetsAt: now + 2000 },
        monthly: { percent: 78, limited: false, resetsAt: now + 3000 },
      },
      budgets: [],
    },
  }
  const services = {
    Server: {
      EncodeUri: (text) => encodeURIComponent(text),
      RequestAsync: vi.fn(async (method, path) => {
        if (path.startsWith("/api/experimental/usage/limits")) {
          return { ok: true, status: 200, json: limitsBody, text: "" }
        }
        if (path === "/api/credential") {
          return { ok: true, status: 200, json: { data: [] }, text: "" }
        }
        if (path.startsWith("/api/experimental/session/stats")) {
          return { ok: true, status: 200, json: { data: { models: [] } }, text: "" }
        }
        return { ok: false, status: 404, json: null, text: "" }
      }),
    },
    Servers: { Current: () => "local", Changed: makeSignal() },
    Sessions: {
      Routed: () => ({ id: "s1", serverId: "local", directory: "/workspace" }),
      RoutedChanged: makeSignal(),
    },
    Http: { FetchAsync: vi.fn(async () => ({ ok: false, status: 0, text: "", headers: {} })) },
    Layout: { OpenSettings: vi.fn() },
    Commands: { Run: vi.fn(() => false) },
    Toast: { Show: vi.fn() },
    System: { OpenExternal: vi.fn() },
    Composer: { Directory: () => "/workspace" },
    I18n: { Locale: () => ({ id: "en" }) },
    Theme: {
      Resolve: () => "#112233ff",
      Current: () => ({ id: "oc-2" }),
      IsDark: () => false,
    },
    Popover: { Close: vi.fn() },
    Images: {
      FromSvg: vi.fn(() => ({ id: 1 })),
      State: vi.fn(() => ({ status: "loaded" })),
      Release: vi.fn(),
    },
    Console: { Log: vi.fn(), Warn: vi.fn(), Error: vi.fn() },
  }
  let disposing = null
  const changed = { version: 0, Fire() { this.version += 1 }, Version() { return this.version } }
  const ctx = {
    options: {},
    GetService: (name) => services[name],
    CreateSignal: () => changed,
    Disposing: { Connect: (cb) => { disposing = cb; return { Connected: true, Disconnect() {} } } },
    AddComposerPill: (spec) => { contributions.pill = spec; return {} },
    AddSettingsPage: (spec) => { contributions.settings = spec; return {} },
    AddCommand: (spec) => { contributions.command = spec; return {} },
  }
  setup(ctx)
  await tick()

  expect(contributions.pill.id).toBe("usage")
  expect(contributions.pill.order).toBe(0)
  const pill = contributions.pill.show({ sessionId: "s1", directory: "/workspace" })
  expect(pill).toMatchObject({
    label: "mo 78%",
    title: "Plan usage limits · Go",
    icon: "usage-ring-80",
    tone: "warning",
  })

  const view = {
    dark: false,
    reducedMotion: false,
    Memo(_key, _version, build) {
      return build()
    },
    Handler: (cb) => cb,
  }
  const menu = contributions.pill.renderMenu(view, {
    sessionId: "s1",
    directory: "/workspace",
  })
  expect(menu).toBeTruthy()

  expect(contributions.settings.id).toBe("opencode-go-usage")
  expect(contributions.settings.title).toBe("OpenCode plan usage")
  expect(contributions.settings.icon).toBe("window-analytics")
  const page = contributions.settings.render(view, {})
  expect(page).toBeTruthy()
  const actions = contributions.settings.renderActions(view)
  expect(actions).toBeTruthy()

  expect(contributions.command.id).toBe("open")
  expect(contributions.command.title).toBe("OpenCode plan usage")
  expect(contributions.command.group).toBe("View")
  contributions.command.run()
  expect(services.Layout.OpenSettings).toHaveBeenCalledWith("opencode-go-usage")

  for (const callback of scheduled.splice(0)) callback()
  await tick()

  expect(typeof disposing).toBe("function")
  disposing("reload")
  expect(services.Console.Warn).not.toHaveBeenCalledWith(
    expect.stringContaining("oc_sk"),
  )
})
