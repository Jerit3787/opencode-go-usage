// Window-side data layer ported from the legacy Electron main process
// (`src/main.ts`). It uses the host's `Server.RequestAsync` for local server
// APIs and `Http.FetchAsync` for OpenCode's public Go/Console endpoints, and
// keeps the old caching, stale-reading, coalescing and candidate ordering.

const {
  selectConsoleCredential,
  selectGoCredential,
} = require("./credentials");
const { requestUsage, USER_AGENT } = require("./request");
const {
  cacheKey,
  cacheTtl,
  configuredPlan,
  dataOf,
  normalizeServerKey,
  parseConsoleActivity,
  parseConsoleModels,
  parseGoPlan,
  parseUsageLimits,
  pruneOldest,
  withStaleData,
  DEFAULT_SERVER,
} = require("./usage");

const FETCH_TIMEOUT_S = 10;
const SERVER_TIMEOUT_S = 10;
const MODEL_CACHE_TTL_MS = 45_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 32;
const CONSOLE_DEFAULT_SERVER = "https://opencode.ai/console";

/**
 * @param {{
 *   Server: { RequestAsync: (method: string, path: string, body?: any, options?: any) => Promise<any>, EncodeUri?: (text: string) => string },
 *   Http: { FetchAsync: (request: any) => Promise<any> },
 *   options?: Record<string, any>,
 *   directory?: (serverID?: string) => string,
 *   log?: { info?: (...args: any[]) => void, warn?: (...args: any[]) => void },
 *   now?: () => number,
 * }} deps
 */
function createBackend(deps) {
  const Server = deps.Server;
  const Http = deps.Http;
  const options = deps.options || {};
  const directoryFn = typeof deps.directory === "function" ? deps.directory : () => "";
  const log = deps.log || {};
  const nowFn = typeof deps.now === "function" ? deps.now : () => Date.now();

  const cache = new Map();
  const lastGoodByServer = new Map();
  const inFlight = new Map();
  const loggedState = new Map();
  const consoleModelCache = new Map();

  function encodeUri(text) {
    if (Server && typeof Server.EncodeUri === "function") return Server.EncodeUri(text);
    return encodeURIComponent(text);
  }

  async function serverGet(serverID, path) {
    try {
      const res = await Server.RequestAsync("GET", path, null, {
        server: serverID,
        timeout: SERVER_TIMEOUT_S,
      });
      if (res && typeof res === "object") return res;
      return { ok: false, status: 0, text: "", error: "no response" };
    } catch (err) {
      return { ok: false, status: 0, text: "", error: String(err) };
    }
  }

  function keepLastGood(serverID, result) {
    return withStaleData(result, lastGoodByServer.get(serverID));
  }

  function logResult(serverID, result) {
    if (result.state === "ok") {
      loggedState.delete(serverID);
      return;
    }
    if (loggedState.get(serverID) === result.state) return;
    loggedState.set(serverID, result.state);
    pruneOldest(loggedState, MAX_ENTRIES);
    if (typeof log.warn === "function") {
      log.warn("opencode-go usage unavailable", {
        server: serverID,
        state: result.state,
      });
    }
  }

  async function fetchConsoleLimits(serverID, directory) {
    const dir = typeof directory === "string" ? directory : "";
    const path =
      dir.length > 0
        ? `/api/experimental/usage/limits?location%5Bdirectory%5D=${encodeUri(dir)}`
        : "/api/experimental/usage/limits";
    const response = await serverGet(serverID, path);
    if (!response.ok) return null;
    try {
      return parseUsageLimits(response.json, nowFn());
    } catch {
      return null;
    }
  }

  async function readCredentialEntries(serverID) {
    const response = await serverGet(serverID, "/api/credential");
    if (!response.ok) return null;
    const body = response.json;
    if (!body || typeof body !== "object" || !Array.isArray(body.data)) return null;
    return body.data;
  }

  function fetchJson(http, url, headers) {
    return http.FetchAsync({ url, headers, timeout: FETCH_TIMEOUT_S });
  }

  async function fetchConsoleModels(serverID, source, from, to, since, startAt) {
    const entries = await readCredentialEntries(serverID);
    if (!entries) {
      return {
        state: "error",
        message: "Couldn't read the signed-in Console connection.",
      };
    }

    const consoleCredential = selectConsoleCredential(entries);
    if (!consoleCredential) {
      return {
        state: "error",
        message: "Sign in to OpenCode Console to load per-model Console costs.",
      };
    }

    try {
      const base = (consoleCredential.server || CONSOLE_DEFAULT_SERVER).replace(/\/+$/, "");
      const headers = {
        Authorization: `Bearer ${consoleCredential.access}`,
        "x-org-id": consoleCredential.orgID,
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      };
      const range = since
        ? `since=${encodeURIComponent(since)}`
        : from && to
          ? `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
          : "range=30d";
      // The model endpoint buckets by whole UTC days. When a plan starts in the
      // middle of the first day, fetch that day separately so the card can
      // prorate away the pre-period usage.
      const start = startAt ? Date.parse(startAt) : Number.NaN;
      const dayStart = from ? Date.parse(`${from}T00:00:00Z`) : Number.NaN;
      const prorateFirstDay =
        Number.isFinite(start) &&
        Number.isFinite(dayStart) &&
        start > dayStart &&
        start < dayStart + DAY_MS;
      const firstDayRange = prorateFirstDay
        ? `from=${encodeURIComponent(from)}&to=${encodeURIComponent(from)}`
        : undefined;
      const [modelsResponse, invoicesResponse, activityResponse, firstDayResponse] =
        await Promise.all([
          fetchJson(Http, `${base}/api/usage/models?${range}&pageSize=100`, headers),
          fetchJson(Http, `${base}/api/billing/credit-invoices`, headers).catch(
            () => undefined,
          ),
          fetchJson(Http, `${base}/api/activity/go`, headers).catch(() => undefined),
          firstDayRange
            ? fetchJson(
                Http,
                `${base}/api/usage/models?${firstDayRange}&pageSize=100`,
                headers,
              ).catch(() => undefined)
            : Promise.resolve(undefined),
        ]);

      if (!modelsResponse || !modelsResponse.ok) {
        return {
          state: "error",
          message: `Console model usage is unavailable (HTTP ${modelsResponse ? modelsResponse.status : 0}).`,
        };
      }

      let models = [];
      try {
        models = parseConsoleModels(modelsResponse.json);
      } catch {
        models = [];
      }
      if (models.length === 0) {
        return {
          state: "error",
          message: "Console returned no OpenCode Go model usage.",
        };
      }

      let plan = configuredPlan(options.plan) ?? "go";
      if (invoicesResponse?.ok) {
        try {
          plan = parseGoPlan(invoicesResponse.json) ?? plan;
        } catch {
          // Keep the configured/default plan if the billing payload is malformed.
        }
      }

      let activity;
      if (activityResponse?.ok) {
        try {
          activity = parseConsoleActivity(activityResponse.json) ?? undefined;
        } catch {
          // The model card can still render without the projection.
        }
      }

      let firstDayModels;
      if (prorateFirstDay && firstDayResponse?.ok) {
        try {
          firstDayModels = parseConsoleModels(firstDayResponse.json);
        } catch {
          // Fall back to the whole-day totals if the first-day read fails.
        }
      }

      const totalCost = models.reduce((total, model) => total + model.cost, 0);
      return {
        state: "ok",
        data: {
          models,
          range: (from && to) || since ? "period" : "30d",
          from: from && to ? from : undefined,
          to: from && to ? to : undefined,
          since,
          startAt: prorateFirstDay ? startAt : undefined,
          firstDayModels: prorateFirstDay ? firstDayModels : undefined,
          totalCost,
          source,
          plan,
          activity,
        },
      };
    } catch {
      return {
        state: "error",
        message: "Console model usage couldn't be loaded.",
      };
    }
  }

  async function get(input = {}) {
    const serverID = normalizeServerKey(input.server);
    const respond = (result) => {
      logResult(serverID, result);
      return result;
    };
    const force = input.force === true;

    const consoleKey = cacheKey(serverID, "console");
    const cachedConsole = cache.get(consoleKey);
    if (!force && cachedConsole && nowFn() - cachedConsole.at < cacheTtl(cachedConsole.result)) {
      return respond(cachedConsole.result);
    }

    const directory =
      typeof input.directory === "string" ? input.directory : directoryFn(serverID);
    const consoleData = await fetchConsoleLimits(serverID, directory);
    if (consoleData) {
      const result = { state: "ok", data: consoleData };
      lastGoodByServer.set(serverID, consoleData);
      pruneOldest(lastGoodByServer, MAX_ENTRIES);
      cache.set(consoleKey, { at: nowFn(), result, lastGood: consoleData });
      pruneOldest(cache, MAX_ENTRIES);
      return respond(result);
    }

    const entries = await readCredentialEntries(serverID);
    if (!entries) {
      return respond(
        keepLastGood(serverID, {
          state: "unavailable",
          message:
            serverID === DEFAULT_SERVER
              ? "Couldn't check your OpenCode connection."
              : "Couldn't check the remote OpenCode connection.",
        }),
      );
    }

    const choice = selectGoCredential(entries);
    if (choice.kind === "console-only") return respond({ state: "console-only" });
    if (choice.kind === "none") return respond({ state: "signed-out" });

    const credentialID =
      choice.source === "credential"
        ? choice.credentialID
        : `${choice.source}:${choice.key}`;
    const key = cacheKey(serverID, credentialID);
    const cached = cache.get(key);
    if (!force && cached && nowFn() - cached.at < cacheTtl(cached.result)) {
      return respond(cached.result);
    }

    const pending = inFlight.get(key);
    if (pending) return respond(await pending);

    const request = (async () => {
      const result = withStaleData(await requestUsage(choice.key, Http), cached?.lastGood);
      if (result.state === "ok") {
        lastGoodByServer.set(serverID, result.data);
        pruneOldest(lastGoodByServer, MAX_ENTRIES);
      }
      const lastGood = dataOf(result) ?? cached?.lastGood;
      cache.set(key, { at: nowFn(), result, lastGood });
      pruneOldest(cache, MAX_ENTRIES);
      return result;
    })();

    inFlight.set(key, request);
    void request.finally(() => inFlight.delete(key));
    return respond(await request);
  }

  async function consoleModels(input = {}) {
    const serverID = normalizeServerKey(input.server);
    const modelCacheKey = `${serverID}:${input.startAt ?? ""}:${
      input.since ?? `${input.from ?? "30d"}:${input.to ?? ""}`
    }`;
    const cached = consoleModelCache.get(modelCacheKey);
    if (
      input.force !== true &&
      cached &&
      nowFn() - cached.at < MODEL_CACHE_TTL_MS
    ) {
      return cached.result;
    }

    const candidates = [];
    if (serverID === DEFAULT_SERVER) {
      candidates.push({ id: DEFAULT_SERVER, source: "server" });
    } else {
      // The desktop (local server) holds the primary Console sign-in. A remote
      // SSH server may have an older or unrelated Console workspace, so prefer
      // this desktop first.
      candidates.push({ id: DEFAULT_SERVER, source: "desktop" });
      candidates.push({ id: serverID, source: "server" });
    }

    let lastError;
    for (const candidate of candidates) {
      const result = await fetchConsoleModels(
        candidate.id,
        candidate.source,
        input.from,
        input.to,
        input.since,
        input.startAt,
      );
      if (result.state === "ok") {
        if (candidate.source === "desktop" && typeof log.info === "function") {
          log.info("opencode-go console models using this desktop", {
            server: serverID,
          });
        }
        consoleModelCache.set(modelCacheKey, { at: nowFn(), result });
        pruneOldest(consoleModelCache, MAX_ENTRIES);
        return result;
      }
      lastError = result;
    }

    const failure =
      lastError ?? { state: "error", message: "Console model usage is unavailable." };
    if (typeof log.warn === "function") {
      log.warn("opencode-go console models unavailable", {
        server: serverID,
        message: failure.message,
      });
    }
    return failure;
  }

  return { get, consoleModels };
}

module.exports = { createBackend };
