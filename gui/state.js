// Window usage state ported from the Solid-based `src/state.ts`. It keeps the
// old race protection (a stale response from another server is ignored and
// another server's reading stays hidden), stale-data fallback and 60s poll,
// using a host `ctx.CreateSignal()` instead of Solid signals.

const {
  CONSOLE_FALLBACK_URL,
  DEFAULT_SERVER,
  consoleRangeAttempts,
  configuredPlan,
  dataOf,
  mergeModelUsage,
  normalizeServerKey,
  parseStatsModels,
  subtractMonth,
  withStaleData,
} = require("./usage");

const STATS_TIMEOUT_S = 10;
const POLL_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function targetServer(routedServerId, currentServer) {
  if (typeof routedServerId === "string" && routedServerId.length > 0) {
    return normalizeServerKey(routedServerId);
  }
  return normalizeServerKey(currentServer);
}

/**
 * @param {{
 *   backend: { get: (input: any) => Promise<any>, consoleModels: (input: any) => Promise<any> },
 *   Sessions?: any,
 *   Servers?: any,
 *   Server?: any,
 *   Layout?: any,
 *   Commands?: any,
 *   Toast?: any,
 *   System?: any,
 *   options?: Record<string, any>,
 *   changed?: { Fire?: () => void, Version?: () => number },
 *   now?: () => number,
 *   setInterval?: (fn: () => void, ms: number) => any,
 *   clearInterval?: (handle: any) => void,
 * }} deps
 */
function createUsageState(deps) {
  const backend = deps.backend;
  const Sessions = deps.Sessions || {};
  const Servers = deps.Servers || {};
  const Server = deps.Server;
  const Layout = deps.Layout || {};
  const Commands = deps.Commands || {};
  const Toast = deps.Toast || {};
  const System = deps.System || {};
  const options = deps.options || {};
  const changed = deps.changed || null;
  const nowFn = typeof deps.now === "function" ? deps.now : () => Date.now();
  const setIntervalFn =
    typeof deps.setInterval === "function" ? deps.setInterval : setInterval;
  const clearIntervalFn =
    typeof deps.clearInterval === "function" ? deps.clearInterval : clearInterval;

  let rawResult;
  let resultServer;
  let settledServer;
  let models;
  let modelsLoading = false;
  let consoleModels;
  let consoleModelsLoading = false;
  let loading = false;
  let server;
  let generation = 0;
  let consoleGeneration = 0;
  let modelsGeneration = 0;
  let lastRefreshAt = 0;
  let modelsCheckedAt = 0;
  let lastRoutedKey = "";
  let disposed = false;
  const connections = [];

  function notify() {
    if (changed && typeof changed.Fire === "function") {
      try {
        changed.Fire();
      } catch {
        // A disposed window signal may throw; state changes still stay readable.
      }
    }
  }

  function resolveTarget() {
    let routed = null;
    let current = null;
    try {
      routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : null;
    } catch {
      routed = null;
    }
    try {
      current =
        Servers && typeof Servers.Current === "function" ? Servers.Current() : null;
    } catch {
      current = null;
    }
    return targetServer(routed && routed.serverId, current);
  }

  function currentRoutedKey() {
    try {
      const routed =
        Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : null;
      if (!routed) return "";
      return `${routed.serverId || ""}\u0000${routed.id || ""}\u0000${routed.directory || ""}`;
    } catch {
      return "";
    }
  }

  function visible() {
    const target = server ?? DEFAULT_SERVER;
    return resultServer === target ? rawResult : undefined;
  }

  async function refresh(opts = {}) {
    if (disposed) return;
    const target = normalizeServerKey(opts.server ?? server ?? DEFAULT_SERVER);
    if (target !== server) server = target;

    const request = ++generation;
    loading = true;
    lastRefreshAt = nowFn();
    notify();

    try {
      const input = { server: target };
      if (opts.force) input.force = true;

      const next = await backend.get(input);
      if (disposed || request !== generation) return;

      resultServer = target;
      settledServer = target;
      rawResult = next;
    } catch {
      if (disposed || request !== generation) return;

      const previous = resultServer === target ? dataOf(rawResult) : undefined;
      resultServer = target;
      settledServer = target;
      rawResult = withStaleData(
        { state: "error", message: "Usage couldn't be loaded." },
        previous,
      );
    } finally {
      if (request === generation) {
        loading = false;
        notify();
      }
    }
  }

  async function refreshConsoleModels(opts = {}) {
    if (disposed) return;
    const target = normalizeServerKey(opts.server ?? server ?? DEFAULT_SERVER);
    const request = ++consoleGeneration;
    consoleModelsLoading = true;
    notify();

    try {
      const current = resultServer === target ? dataOf(rawResult) : undefined;
      const monthlyReset = current?.windows.monthly.resetsAt;
      const since =
        monthlyReset && monthlyReset > 0
          ? new Date(subtractMonth(monthlyReset)).toISOString()
          : undefined;
      const from = since ? since.slice(0, 10) : undefined;
      const to = from ? new Date(nowFn()).toISOString().slice(0, 10) : undefined;

      const requestConsole = async (extra) => {
        return backend.consoleModels({
          server: target,
          force: true,
          startAt: since,
          ...extra,
        });
      };

      const attempts = consoleRangeAttempts({ since, from, to });
      let result;
      for (const extra of attempts) {
        try {
          const candidate = await requestConsole(extra);
          result = candidate;
          if (candidate && candidate.state === "ok" && candidate.data.range === "period") {
            break;
          }
        } catch {
          // Try the next range; the final failure is reported below.
        }
      }
      if (!result) throw new Error("console models unavailable");
      if (disposed || request !== consoleGeneration) return;
      consoleModels = result;
    } catch {
      if (disposed || request !== consoleGeneration) return;
      consoleModels = {
        state: "error",
        message: "Console model usage couldn't be loaded.",
      };
    } finally {
      if (request === consoleGeneration) {
        consoleModelsLoading = false;
        notify();
      }
    }
  }

  async function refreshModels(opts = {}) {
    if (disposed) return;
    void refreshConsoleModels(opts);
    const target = normalizeServerKey(opts.server ?? server ?? DEFAULT_SERVER);
    const current = resultServer === target ? dataOf(rawResult) : undefined;
    const now = nowFn();
    const monthlyFrom = current
      ? subtractMonth(current.windows.monthly.resetsAt)
      : now - 30 * DAY_MS;
    const weeklyFrom = now - 7 * DAY_MS;
    const rollingFrom = now - 5 * 60 * 60 * 1000;

    const request = ++modelsGeneration;
    modelsLoading = true;
    modelsCheckedAt = now;
    notify();

    const fetchStats = async (from) => {
      const path = `/api/experimental/session/stats?from=${from}&to=${now}&tools=none`;
      const res = await Server.RequestAsync("GET", path, null, {
        server: target,
        timeout: STATS_TIMEOUT_S,
      });
      if (!res || !res.ok) throw new Error("stats unavailable");
      return res.json;
    };

    try {
      const [monthly, weekly, rolling] = await Promise.all([
        fetchStats(monthlyFrom),
        fetchStats(weeklyFrom),
        fetchStats(rollingFrom),
      ]);
      const merged = mergeModelUsage(
        parseStatsModels(monthly),
        parseStatsModels(weekly),
        parseStatsModels(rolling),
      );
      if (disposed || request !== modelsGeneration) return;
      models = {
        state: "ok",
        data: {
          models: merged,
          monthlyFrom,
          monthlyTo: now,
          weeklyFrom,
          rollingFrom,
          totalMonthlyCost: merged.reduce((total, model) => total + model.monthlyCost, 0),
          serverMonthlyPercent: current?.windows.monthly.percent ?? 0,
        },
      };
    } catch {
      if (disposed || request !== modelsGeneration) return;
      models = { state: "error", message: "Model usage couldn't be loaded." };
    } finally {
      if (request === modelsGeneration) {
        modelsLoading = false;
        notify();
      }
    }
  }

  function onRoutedChanged() {
    if (disposed) return;
    const next = resolveTarget();
    const key = currentRoutedKey();
    if (next !== server) {
      server = next;
      lastRoutedKey = key;
      void refresh({ server: next });
      return;
    }
    if (key !== lastRoutedKey) {
      lastRoutedKey = key;
      void refresh({ server: next });
    }
  }

  function onServersChanged() {
    if (disposed) return;
    const next = resolveTarget();
    if (next !== server) {
      server = next;
      lastRoutedKey = currentRoutedKey();
      void refresh({ server: next });
      return;
    }
    if (loading) return;
    const current = visible();
    if (!current || current.state === "unavailable") {
      void refresh({ server: next });
    }
  }

  const initial = resolveTarget();
  server = initial;
  lastRoutedKey = currentRoutedKey();
  void refresh({ server: initial });
  void refreshConsoleModels({ server: initial });

  if (Sessions && Sessions.RoutedChanged && typeof Sessions.RoutedChanged.Connect === "function") {
    connections.push(Sessions.RoutedChanged.Connect(() => onRoutedChanged()));
  }
  if (Servers && Servers.Changed && typeof Servers.Changed.Connect === "function") {
    connections.push(Servers.Changed.Connect(() => onServersChanged()));
  }

  const timer = setIntervalFn(() => {
    if (!disposed) void refresh();
  }, POLL_MS);

  function dispose() {
    if (disposed) return;
    disposed = true;
    generation += 1;
    consoleGeneration += 1;
    modelsGeneration += 1;
    if (timer !== undefined && timer !== null) clearIntervalFn(timer);
    for (const connection of connections) {
      try {
        if (connection && typeof connection.Disconnect === "function") {
          connection.Disconnect();
        }
      } catch {
        // Already disconnected.
      }
    }
    connections.length = 0;
  }

  return {
    result: visible,
    loading: () => loading,
    initialLoading: () =>
      loading && settledServer !== (server ?? DEFAULT_SERVER),
    models: () => models,
    modelsLoading: () => modelsLoading,
    consoleModels: () => consoleModels,
    consoleModelsLoading: () => consoleModelsLoading,
    plan: () => {
      const result = consoleModels;
      if (result?.state === "ok") return result.data.plan;
      return configuredPlan(options.plan) ?? "go";
    },
    server: () => server,
    version: () =>
      changed && typeof changed.Version === "function" ? changed.Version() : 0,
    lastRefreshAt: () => lastRefreshAt,
    modelsCheckedAt: () => modelsCheckedAt,
    refresh,
    refreshModels,
    refreshConsoleModels,
    dispose,
    openSettings: () => Layout.OpenSettings("opencode-go-usage"),
    connect: () => {
      if (!Commands.Run("provider.connect")) {
        Toast.Show({ title: "Run /connect to add OpenCode Go.", variant: "error" });
      }
    },
    openConsole: () =>
      System.OpenExternal(
        dataOf(rawResult)?.workspace?.usageURL ?? CONSOLE_FALLBACK_URL,
      ),
  };
}

module.exports = {
  createUsageState,
  targetServer,
};
