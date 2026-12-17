// Pure usage logic ported from the legacy `src/usage.ts` GUI bundle: response
// parsing, formatting, plan allowances, Console/Go model helpers and copy.

const WINDOW_KEYS = ["rolling", "weekly", "monthly"];

const USAGE_TITLE = "Plan usage limits";
const DEFAULT_SERVER = "local";
const CONSOLE_FALLBACK_URL = "https://opencode.ai/console";

const GO_PLAN_NAMES = {
  go: "Go",
  "go-plus": "Go Plus",
  "go-teams": "Go Teams",
};

/**
 * The Console API's `since` query is capped to a recent window in practice.
 * Prefer the calendar date range so the whole Go period is included, and keep
 * `since` as a fallback.
 */
function consoleRangeAttempts(range) {
  const attempts = [];
  if (range.from && range.to) attempts.push({ from: range.from, to: range.to });
  if (range.since) attempts.push({ since: range.since });
  return attempts.length > 0 ? attempts : [{}];
}

// Monthly allowances from the Go plan table:
// https://opencode.ai/v2/docs/console/go#usage-limits
// Pulled 2026-11-02.
const GO_PRICING_URL = "https://opencode.ai/v2/docs/console/go#usage-limits";

// Per-model monthly allowances from the plan tables:
// https://opencode.ai/v2/docs/console/go#usage-limits
// Pulled 2026-11-05.
const GO_PLAN_ALLOWANCES = {
  go: {
    "glm-5.3-flash": 60,
    "glm-5.3": 15,
    "glm-5.2": 60,
    "kimi-k3.1-pro": 15,
    "kimi-k3": 15,
    "kimi-k2.7-code": 60,
    "longcat-2.0": 60,
    "step-5-preview": 15,
    "mimo-v2.6-flash": 60,
    "mimo-v2.6-pro": 15,
    "mimo-v2.5": 60,
    "mimo-v2.5-pro": 15,
    "minimax-m3.1-flash": 20,
    "minimax-m3": 60,
    "muse-spark-1.3-contributor": 60,
    "muse-spark-1.2-contributor": 60,
    "qwen3.8-max": 15,
    "qwen3.8-flash": 30,
    "qwen3.7-plus": 60,
    "deepseek-v4.1-flash": 100,
    "deepseek-v4-pro": 15,
    hy4: 60,
    "hy4-preview": 30,
    hy3: 60,
    "grok-4.7": 15,
    "gpt-6-luna": 15,
    "gpt-5.6-luna": 15,
    "claude-haiku-5-5": 15,
    "gemini-4-argon": 30,
  },
  "go-plus": {
    "glm-5.3-flash": 180,
    "glm-5.3": 120,
    "glm-5.2": 180,
    "kimi-k3.1-pro": 60,
    "kimi-k3": 60,
    "kimi-k2.7-code": 180,
    "longcat-2.0": 240,
    "step-5-preview": 60,
    "mimo-v2.6-flash": 120,
    "mimo-v2.6-pro": 60,
    "mimo-v2.5": 120,
    "mimo-v2.5-pro": 60,
    "minimax-m3.1-flash": 80,
    "minimax-m3": 180,
    "muse-spark-1.3-contributor": 120,
    "muse-spark-1.2-contributor": 120,
    "qwen3.8-max": 60,
    "qwen3.8-flash": 90,
    "qwen3.7-plus": 180,
    "deepseek-v4.1-flash": 200,
    "deepseek-v4-pro": 60,
    hy4: 240,
    "hy4-preview": 120,
    hy3: 240,
    "grok-4.7": 60,
    "gpt-6-luna": 60,
    "gpt-5.6-luna": 60,
    "claude-haiku-5-5": 60,
    "gemini-4-argon": 120,
  },
  "go-teams": {
    "glm-5.3-flash": 65,
    "glm-5.3": 20,
    "glm-5.2": 65,
    "kimi-k3.1-pro": 20,
    "kimi-k3": 20,
    "kimi-k2.7-code": 65,
    "longcat-2.0": 65,
    "step-5-preview": 20,
    "mimo-v2.6-flash": 65,
    "mimo-v2.6-pro": 20,
    "mimo-v2.5": 65,
    "mimo-v2.5-pro": 20,
    "minimax-m3.1-flash": 25,
    "minimax-m3": 65,
    "muse-spark-1.3-contributor": 65,
    "muse-spark-1.2-contributor": 65,
    "qwen3.8-max": 20,
    "qwen3.8-flash": 35,
    "qwen3.7-plus": 65,
    "deepseek-v4.1-flash": 105,
    "deepseek-v4-pro": 20,
    hy4: 65,
    "hy4-preview": 35,
    hy3: 65,
    "grok-4.7": 20,
    "gpt-6-luna": 20,
    "gpt-5.6-luna": 20,
    "claude-haiku-5-5": 20,
    "gemini-4-argon": 35,
  },
};

const GO_MONTHLY_ALLOWANCES = GO_PLAN_ALLOWANCES.go;

const GO_MODEL_NAMES = {
  "glm-5.3-flash": "GLM 5.3 Flash",
  "glm-5.3": "GLM 5.3",
  "glm-5.2": "GLM 5.2",
  "kimi-k3.1-pro": "Kimi K3.1 Pro",
  "kimi-k3": "Kimi K3",
  "kimi-k2.7-code": "Kimi K2.7 Code",
  "longcat-2.0": "LongCat 2.0",
  "step-5-preview": "Step 5 Preview",
  "mimo-v2.6-flash": "MiMo V2.6 Flash",
  "mimo-v2.6-pro": "MiMo V2.6 Pro",
  "mimo-v2.5": "MiMo V2.5",
  "mimo-v2.5-pro": "MiMo V2.5 Pro",
  "minimax-m3.1-flash": "MiniMax M3.1 Flash",
  "minimax-m3": "MiniMax M3",
  "muse-spark-1.3-contributor": "Muse Spark 1.3 Contributor",
  "muse-spark-1.2-contributor": "Muse Spark 1.2 Contributor",
  "qwen3.8-max": "Qwen3.8 Max",
  "qwen3.8-flash": "Qwen3.8 Flash",
  "qwen3.7-plus": "Qwen3.7 Plus",
  "deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "deepseek-v4-pro": "DeepSeek V4 Pro",
  hy4: "Hy4",
  "hy4-preview": "Hy4 Preview",
  hy3: "Hy3",
  "grok-4.7": "Grok 4.7",
  "gpt-6-luna": "GPT 6 Luna",
  "gpt-5.6-luna": "GPT 5.6 Luna",
  "claude-haiku-5-5": "Claude Haiku 5.5",
  "gemini-4-argon": "Gemini 4 Argon",
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function isRecord(value) {
  return typeof value === "object" && value !== null;
}

function parseTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function clampPercent(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function parseUsageResponse(body, now) {
  if (!isRecord(body)) return null;
  const usage = body.usage;
  if (!isRecord(usage)) return null;

  const windows = {};
  for (const key of WINDOW_KEYS) {
    const value = usage[key];
    if (!isRecord(value)) return null;
    if (typeof value.percent !== "number" || !Number.isFinite(value.percent)) return null;

    const status = typeof value.status === "string" ? value.status : undefined;
    windows[key] = {
      percent: clampPercent(value.percent),
      limited: value.limited === true || (status !== undefined && status !== "ok"),
      resetsAt: parseTimestamp(value.resetsAt),
    };
  }

  return { windows, updatedAt: now, stale: false };
}

function parseUsageLimits(body, now) {
  if (!isRecord(body) || !isRecord(body.data)) return null;
  const data = body.data;
  if (!isRecord(data.go)) return null;

  const windows = {};
  for (const key of WINDOW_KEYS) {
    const meter = data.go[key];
    if (!isRecord(meter)) return null;
    if (typeof meter.percent !== "number" || !Number.isFinite(meter.percent)) return null;
    windows[key] = {
      percent: clampPercent(meter.percent),
      limited: meter.limited === true,
      resetsAt:
        typeof meter.resetsAt === "number" && Number.isFinite(meter.resetsAt)
          ? meter.resetsAt
          : 0,
    };
  }

  let workspace;
  if (isRecord(data.workspace) && typeof data.workspace.usageURL === "string") {
    workspace = {
      id: typeof data.workspace.id === "string" ? data.workspace.id : "",
      name:
        typeof data.workspace.name === "string" ? data.workspace.name : undefined,
      usageURL: data.workspace.usageURL,
    };
  }

  return { windows, updatedAt: now, stale: false, workspace };
}

function tightestWindow(data) {
  let bestKey = "rolling";
  let best = data.windows[bestKey];

  for (const key of WINDOW_KEYS) {
    const candidate = data.windows[key];
    if (candidate.percent > best.percent) {
      bestKey = key;
      best = candidate;
    }
  }

  return { key: bestKey, window: best };
}

function windowShortLabel(key) {
  switch (key) {
    case "rolling":
      return "5h";
    case "weekly":
      return "wk";
    case "monthly":
      return "mo";
    default:
      return "5h";
  }
}

function windowLabel(key) {
  switch (key) {
    case "rolling":
      return "5-hour limit";
    case "weekly":
      return "Weekly · all models";
    case "monthly":
      return "Monthly";
    default:
      return key;
  }
}

function usageTone(percent, limited) {
  if (limited || percent >= 90) return "danger";
  if (percent >= 70) return "warning";
  return "none";
}

// Semantic tokens for the new `@opencode/ui` nodes (replacing the legacy CSS vars).
function usageColor(tone) {
  switch (tone) {
    case "none":
      return "text-interactive";
    case "warning":
      return "status-warning";
    case "danger":
      return "status-danger";
    default:
      return "text-interactive";
  }
}

function usageFill(tone) {
  switch (tone) {
    case "none":
      return "accent";
    case "warning":
      return "status-warning";
    case "danger":
      return "status-danger";
    default:
      return "accent";
  }
}

function formatPercent(percent) {
  return `${Math.round(clampPercent(percent))}%`;
}

// The Psychoscript sandbox has no `Intl`, so times, dates and numbers are
// formatted directly. Callers can pass `utcOffset` (seconds, or a function of
// ms using `System.UtcOffset`) to format in the host's local time zone; the
// `UTC` timeZone is also honored for tests and UTC-only callers.
function pad2(value) {
  return `${value < 10 ? "0" : ""}${value}`;
}

function compareText(left, right) {
  const a = String(left ?? "");
  const b = String(right ?? "");
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveUtcOffset(ms, options) {
  const value = options ? options.utcOffset : undefined;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "function") {
    try {
      const resolved = value(ms);
      if (typeof resolved === "number" && Number.isFinite(resolved)) return resolved;
    } catch {
      // Fall back to local Date getters.
    }
  }
  return undefined;
}

function dateParts(ms, options) {
  const opts = options || {};
  let offset = resolveUtcOffset(ms, opts);
  if (offset === undefined && typeof opts.timeZone === "string") {
    const zone = opts.timeZone.toUpperCase();
    if (zone === "UTC" || zone === "GMT" || zone === "ETC/UTC" || zone === "Z") offset = 0;
  }

  const date = new Date(offset === undefined ? ms : ms + offset * 1000);
  const useUtc = offset !== undefined;
  return {
    year: useUtc ? date.getUTCFullYear() : date.getFullYear(),
    month: useUtc ? date.getUTCMonth() : date.getMonth(),
    day: useUtc ? date.getUTCDate() : date.getDate(),
    weekday: useUtc ? date.getUTCDay() : date.getDay(),
    hour: useUtc ? date.getUTCHours() : date.getHours(),
    minute: useUtc ? date.getUTCMinutes() : date.getMinutes(),
  };
}

function timeLabel(ms, options) {
  const parts = dateParts(ms, options);
  const hour = parts.hour % 12 === 0 ? 12 : parts.hour % 12;
  const period = parts.hour >= 12 ? "PM" : "AM";
  return `${hour}:${pad2(parts.minute)} ${period}`;
}

function dayKey(ms, options) {
  const parts = dateParts(ms, options);
  return `${parts.year}-${pad2(parts.month + 1)}-${pad2(parts.day)}`;
}

function formatReset(resetsAt, now, options = {}) {
  if (!Number.isFinite(resetsAt) || resetsAt <= 0) return "Reset time unavailable";
  const reset = dateParts(resetsAt, options);

  if (options.kind === "weekly") {
    return `Resets ${WEEKDAYS[reset.weekday]} ${timeLabel(resetsAt, options)}`;
  }

  if (options.kind === "monthly") {
    return `Resets ${reset.day} ${MONTHS[reset.month]} ${timeLabel(resetsAt, options)}`;
  }

  if (dayKey(resetsAt, options) === dayKey(now, options)) {
    return `Resets at ${timeLabel(resetsAt, options)}`;
  }

  const delta = resetsAt - now;
  if (delta >= 0 && delta < 7 * DAY_MS) {
    return `Resets ${WEEKDAYS[reset.weekday]} ${timeLabel(resetsAt, options)}`;
  }

  return `Resets ${reset.day} ${MONTHS[reset.month]} ${timeLabel(resetsAt, options)}`;
}

function formatUpdated(updatedAt, now, options = {}) {
  const delta = now - updatedAt;
  if (delta < 60_000) return "Updated just now";
  if (delta < 60 * 60_000) return `Updated ${Math.floor(delta / 60_000)}m ago`;
  return `Updated ${timeLabel(updatedAt, options)}`;
}

function dataOf(result) {
  if (!result) return undefined;
  switch (result.state) {
    case "ok":
      return result.data;
    case "error":
    case "unavailable":
    case "no-plan":
      return result.data;
    default:
      return undefined;
  }
}

function pillView(result) {
  const data = dataOf(result);
  if (data) {
    const { key, window } = tightestWindow(data);
    const tone = usageTone(window.percent, window.limited);
    return {
      label: `${windowShortLabel(key)} ${formatPercent(window.percent)}`,
      tone: tone === "none" ? undefined : tone,
      stale: data.stale,
      percent: window.percent,
    };
  }

  return {
    label: "Go usage",
    tone:
      result?.state === "rejected"
        ? "danger"
        : result?.state === "error" || result?.state === "unavailable"
          ? "warning"
          : undefined,
    stale: false,
    percent: 0,
  };
}

function ringIconName(percent) {
  const bucket = Math.round(clampPercent(percent) / 5) * 5;
  return `usage-ring-${Math.min(100, Math.max(0, bucket))}`;
}

function withStaleData(result, lastGood) {
  if (!lastGood) return result;

  switch (result.state) {
    case "error":
    case "unavailable":
    case "no-plan":
      return { ...result, data: { ...lastGood, stale: true, error: result.message } };
    default:
      return result;
  }
}

function normalizeServerKey(server) {
  if (typeof server !== "string" || server.length === 0) return DEFAULT_SERVER;
  return server === "sidecar" ? DEFAULT_SERVER : server;
}

function cacheKey(server, credentialID) {
  return `${normalizeServerKey(server)}:${credentialID}`;
}

function cacheTtl(_result) {
  return 45_000;
}

function pruneOldest(map, max) {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

function ringOffset(percent, size, stroke) {
  const radius = (size - stroke) / 2;
  return 2 * Math.PI * radius * (1 - clampPercent(percent) / 100);
}

function modelDisplayName(modelID) {
  const known = GO_MODEL_NAMES[modelID];
  if (known) return known;
  return modelID
    .split("-")
    .map((part) => (part.length > 0 ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ");
}

function configuredPlan(value) {
  if (value === "go" || value === "go-plus" || value === "go-teams") return value;
  return undefined;
}

function parseGoPlan(body) {
  if (!Array.isArray(body)) return undefined;

  let latest;
  for (const entry of body) {
    if (
      !isRecord(entry) ||
      entry.status !== "paid" ||
      typeof entry.product !== "string" ||
      typeof entry.attemptType !== "string" ||
      !entry.attemptType.startsWith("go_")
    ) {
      continue;
    }

    const plan = configuredPlan(entry.product);
    if (!plan) continue;
    const paidAt = parseTimestamp(entry.paidAt);
    if (!latest || paidAt >= latest.paidAt) latest = { plan, paidAt };
  }

  return latest?.plan;
}

function goPlanName(plan) {
  return GO_PLAN_NAMES[plan];
}

function modelAllowance(modelID, overrides, plan = "go") {
  const override = overrides?.[modelID];
  if (typeof override === "number" && Number.isFinite(override) && override > 0) {
    return override;
  }
  return GO_PLAN_ALLOWANCES[plan][modelID];
}

function countTokens(tokens) {
  const number = (value) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
  const cache = isRecord(tokens.cache) ? tokens.cache : {};
  return (
    number(tokens.input) +
    number(tokens.output) +
    number(tokens.reasoning) +
    number(cache.read) +
    number(cache.write)
  );
}

function microCents(value) {
  const amount =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : 0;
  if (!Number.isFinite(amount)) return 0;
  return amount / 100_000_000;
}

function tokenCount(value) {
  const amount = typeof value === "number" ? value : Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function parseConsoleModels(body) {
  if (!isRecord(body) || !Array.isArray(body.items)) return [];

  const models = [];
  for (const entry of body.items) {
    if (!isRecord(entry)) continue;
    const providerID = entry.provider;
    const modelID = entry.model;
    if (providerID !== "opencode-go" || typeof modelID !== "string") continue;

    const inputTokens = tokenCount(entry.totalInputTokens);
    const outputTokens = tokenCount(entry.totalOutputTokens);
    const cacheReadTokens = tokenCount(entry.totalCacheReadTokens);
    const cacheWrite5mTokens = tokenCount(entry.totalCacheWrite5mTokens);
    const cacheWrite1hTokens = tokenCount(entry.totalCacheWrite1hTokens);
    models.push({
      providerID,
      modelID,
      name: modelDisplayName(modelID),
      cost: microCents(entry.totalCostMicroCents),
      requests: tokenCount(entry.totalRequests),
      tokens:
        inputTokens +
        outputTokens +
        cacheReadTokens +
        cacheWrite5mTokens +
        cacheWrite1hTokens,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWrite5mTokens,
      cacheWrite1hTokens,
    });
  }

  return models.sort(
    (left, right) => right.cost - left.cost || compareText(left.name, right.name),
  );
}

function parseConsoleActivity(body) {
  if (!isRecord(body) || typeof body.startsAt !== "string" || !Array.isArray(body.daily)) {
    return null;
  }

  const daily = [];
  for (const entry of body.daily) {
    if (!isRecord(entry) || typeof entry.date !== "string") continue;
    daily.push({
      date: entry.date,
      cost: microCents(entry.totalCostMicroCents),
      requests: tokenCount(entry.totalRequests),
    });
  }
  daily.sort((left, right) => compareText(left.date, right.date));
  return { startsAt: body.startsAt, daily };
}

function parseStatsModels(body) {
  const root = isRecord(body) && isRecord(body.data) ? body.data : body;
  if (!isRecord(root) || !Array.isArray(root.models)) return [];

  const models = [];
  for (const entry of root.models) {
    if (!isRecord(entry) || !isRecord(entry.model)) continue;
    const modelID = entry.model.id;
    const providerID = entry.model.providerID;
    if (typeof modelID !== "string" || typeof providerID !== "string") continue;
    const cost =
      typeof entry.cost === "number" && Number.isFinite(entry.cost) ? entry.cost : 0;
    const tokens = isRecord(entry.tokens) ? countTokens(entry.tokens) : 0;
    models.push({ providerID, modelID, cost, tokens });
  }
  return models;
}

function mergeModelUsage(monthly, weekly, rolling) {
  const models = new Map();

  const add = (entries, range) => {
    for (const entry of entries) {
      if (entry.providerID !== "opencode-go") continue;
      const key = `${entry.providerID}/${entry.modelID}`;
      let model = models.get(key);
      if (!model) {
        model = {
          providerID: entry.providerID,
          modelID: entry.modelID,
          name: modelDisplayName(entry.modelID),
          monthlyCost: 0,
          weeklyCost: 0,
          rollingCost: 0,
          monthlyTokens: 0,
        };
        models.set(key, model);
      }
      if (range === "monthly") {
        model.monthlyCost += entry.cost;
        model.monthlyTokens += entry.tokens;
      } else if (range === "weekly") {
        model.weeklyCost += entry.cost;
      } else {
        model.rollingCost += entry.cost;
      }
    }
  };

  add(monthly, "monthly");
  add(weekly, "weekly");
  add(rolling, "rolling");

  return [...models.values()].sort(
    (left, right) => right.monthlyCost - left.monthlyCost || compareText(left.name, right.name),
  );
}

function windowPercent(cost, allowance, kind) {
  if (!allowance || allowance <= 0) return undefined;
  const fraction = kind === "rolling" ? 0.2 : kind === "weekly" ? 0.5 : 1;
  const limit = allowance * fraction;
  if (limit <= 0) return undefined;
  return (cost / limit) * 100;
}

/**
 * Removes the estimated pre-period part of the first calendar day. Console
 * model usage is bucketed by whole UTC days, but a Go period can start in the
 * middle of the day (for example after a plan upgrade). The activity endpoint
 * gives the exact start; prorate the first day by elapsed time.
 */
function adjustForPeriodStart(model, startAt, from, firstDayModels) {
  if (!startAt || !from || !firstDayModels?.length) return model;
  const start = Date.parse(startAt);
  const dayStart = Date.parse(`${from}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(dayStart)) return model;
  if (start <= dayStart || start >= dayStart + DAY_MS) return model;

  const first = firstDayModels.find(
    (entry) => entry.providerID === model.providerID && entry.modelID === model.modelID,
  );
  if (!first) return model;

  const fraction = (start - dayStart) / DAY_MS;
  return {
    ...model,
    cost: Math.max(0, model.cost - first.cost * fraction),
    requests: Math.max(0, model.requests - first.requests * fraction),
    tokens: Math.max(0, model.tokens - first.tokens * fraction),
  };
}

function totalModelPercent(models, overrides, kind, plan = "go") {
  return models.reduce((total, model) => {
    const cost =
      kind === "rolling"
        ? model.rollingCost
        : kind === "weekly"
          ? model.weeklyCost
          : model.monthlyCost;
    const allowance = modelAllowance(model.modelID, overrides, plan);
    return total + (windowPercent(cost, allowance, kind) ?? 0);
  }, 0);
}

function groupDigits(text) {
  const dot = text.indexOf(".");
  if (dot !== -1) {
    return `${groupDigits(text.slice(0, dot))}.${text.slice(dot + 1)}`;
  }
  const negative = text.charAt(0) === "-";
  const digits = negative ? text.slice(1) : text;
  let out = "";
  for (let index = 0; index < digits.length; index += 1) {
    if (index > 0 && (digits.length - index) % 3 === 0) out += ",";
    out += digits.charAt(index);
  }
  return negative ? `-${out}` : out;
}

function groupInteger(value) {
  return groupDigits(String(Math.max(0, Math.round(Number.isFinite(value) ? value : 0))));
}

function formatUSD(value) {
  if (!Number.isFinite(value)) return "$0.00";
  if (value > 0 && value < 0.01) return `$${value.toFixed(4)}`;
  const fixed = Math.abs(value).toFixed(2);
  return `${value < 0 ? "-" : ""}$${groupDigits(fixed)}`;
}

function formatUnitUSD(value) {
  if (!Number.isFinite(value) || value <= 0) return "$0.00";
  let fixed = value.toFixed(6).replace(/0+$/, "");
  const dot = fixed.indexOf(".");
  if (dot === -1) {
    fixed += ".00";
  } else {
    const decimals = fixed.length - dot - 1;
    if (decimals < 2) {
      const padding = "00".slice(0, 2 - decimals);
      fixed += padding;
    }
  }
  const [whole, fraction] = fixed.split(".");
  return `$${groupDigits(whole)}.${fraction}`;
}

function formatPercent1(value) {
  return `${value.toFixed(1)}%`;
}

function trimFraction(text) {
  if (text.indexOf(".") === -1) return text;
  return text.replace(/0+$/, "").replace(/\.$/, "");
}

function formatCompactNumber(value, maximumFractionDigits) {
  if (!Number.isFinite(value)) return "0";
  const negative = value < 0;
  let scaled = Math.abs(value);
  if (scaled < 1000) {
    const rounded = Math.round(scaled);
    return `${negative && rounded !== 0 ? "-" : ""}${rounded}`;
  }

  const units = [
    { size: 1_000_000_000_000, suffix: "T" },
    { size: 1_000_000_000, suffix: "B" },
    { size: 1_000_000, suffix: "M" },
    { size: 1_000, suffix: "K" },
  ];
  let unitIndex = units.length - 1;
  for (let index = 0; index < units.length; index += 1) {
    if (scaled >= units[index].size) {
      unitIndex = index;
      break;
    }
  }

  let scaledUnit = scaled / units[unitIndex].size;
  let text =
    maximumFractionDigits > 0
      ? trimFraction(scaledUnit.toFixed(maximumFractionDigits))
      : scaledUnit.toFixed(0);
  if (Number(text) >= 1000 && unitIndex > 0) {
    unitIndex -= 1;
    scaledUnit = scaled / units[unitIndex].size;
    text =
      maximumFractionDigits > 0
        ? trimFraction(scaledUnit.toFixed(maximumFractionDigits))
        : scaledUnit.toFixed(0);
  }
  return `${negative ? "-" : ""}${text}${units[unitIndex].suffix}`;
}

function formatCount(value) {
  return groupInteger(value);
}

function formatTokens(value) {
  return formatCompactNumber(value, 1);
}

function subtractMonth(ms) {
  const date = new Date(ms);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - 1);
  const days = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, days));
  return date.getTime();
}

function actionLabel(action) {
  switch (action) {
    case "connect":
      return "Connect OpenCode Go";
    case "console":
      return "Open Console";
    case "retry":
      return "Retry";
    case "none":
      return "";
    default:
      return "";
  }
}

function noticeFor(result) {
  if (!result || result.state === "ok") return undefined;
  return statusCopy(result);
}

function statusCopy(result) {
  if (!result) {
    return {
      title: "Usage unavailable",
      body: "OpenCode Go usage is not available yet.",
      action: "retry",
    };
  }

  switch (result.state) {
    case "signed-out":
      return {
        title: "OpenCode Go isn't connected",
        body: "Connect OpenCode Go with an API key to see your usage.",
        action: "connect",
      };
    case "console-only":
      return {
        title: "Connected through Console",
        body: "Open Console to see Go usage and budgets.",
        action: "console",
      };
    case "rejected":
      return {
        title: "OpenCode Go rejected the stored key",
        body: "Reconnect OpenCode Go to keep tracking usage.",
        action: "connect",
      };
    case "no-plan":
      return {
        title: "No OpenCode Go allowance",
        body: "This key is valid, but it has no Go plan. Check your plan in Console.",
        action: "console",
      };
    case "unavailable":
      return {
        title: "Couldn't check your OpenCode connection",
        body: "The OpenCode server isn't reachable. Retry in a moment.",
        action: "retry",
      };
    case "error":
      return {
        title: "Usage couldn't be loaded",
        body: "OpenCode returned an error. Retry, or check Console.",
        action: "retry",
      };
    case "ok":
      return { title: "", body: "", action: "none" };
    default:
      return {
        title: "Usage unavailable",
        body: "OpenCode Go usage is not available yet.",
        action: "retry",
      };
  }
}

module.exports = {
  WINDOW_KEYS,
  USAGE_TITLE,
  DEFAULT_SERVER,
  CONSOLE_FALLBACK_URL,
  GO_PLAN_NAMES,
  GO_PRICING_URL,
  GO_PLAN_ALLOWANCES,
  GO_MONTHLY_ALLOWANCES,
  consoleRangeAttempts,
  clampPercent,
  parseUsageResponse,
  parseUsageLimits,
  tightestWindow,
  windowShortLabel,
  windowLabel,
  usageTone,
  usageColor,
  usageFill,
  formatPercent,
  formatReset,
  formatUpdated,
  dataOf,
  pillView,
  ringIconName,
  withStaleData,
  normalizeServerKey,
  cacheKey,
  cacheTtl,
  pruneOldest,
  ringOffset,
  modelDisplayName,
  configuredPlan,
  parseGoPlan,
  goPlanName,
  modelAllowance,
  parseConsoleModels,
  parseConsoleActivity,
  parseStatsModels,
  mergeModelUsage,
  windowPercent,
  adjustForPeriodStart,
  totalModelPercent,
  formatUSD,
  formatUnitUSD,
  formatPercent1,
  formatCount,
  formatTokens,
  groupDigits,
  subtractMonth,
  actionLabel,
  noticeFor,
  statusCopy,
};
