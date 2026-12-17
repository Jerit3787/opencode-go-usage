// OpenCode Go usage GUI plugin (OpenCode 2.6 Psychoscript window half).

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const usage = require("./usage");
const { createBackend } = require("./backend");
const { createUsageState } = require("./state");
const { createComponents } = require("./components");
const { createUsageCard } = require("./card");
const { createUsageGraph } = require("./usage-graph");
const { createSettingsPage } = require("./settings-page");

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Servers = ctx.GetService("Servers");
  const Sessions = ctx.GetService("Sessions");
  const Http = ctx.GetService("Http");
  const Layout = ctx.GetService("Layout");
  const Commands = ctx.GetService("Commands");
  const Toast = ctx.GetService("Toast");
  const System = ctx.GetService("System");
  const Composer = ctx.GetService("Composer");
  const I18n = ctx.GetService("I18n");
  const Theme = ctx.GetService("Theme");
  const Popover = ctx.GetService("Popover");
  const Images = ctx.GetService("Images");
  const Console = ctx.GetService("Console");

  const options = ctx.options || {};
  const changed = ctx.CreateSignal();
  const components = createComponents(ui, System);

  const log = {
    info: (...args) => {
      try {
        if (Console && typeof Console.Log === "function") Console.Log(...args);
      } catch {
        // Logging must never break usage loading.
      }
    },
    warn: (...args) => {
      try {
        if (Console && typeof Console.Warn === "function") Console.Warn(...args);
      } catch {
        // Logging must never break usage loading.
      }
    },
  };

  function directory() {
    let composerDir = "";
    try {
      if (Composer && typeof Composer.Directory === "function") {
        composerDir = Composer.Directory() || "";
      }
    } catch {
      composerDir = "";
    }
    if (composerDir) return composerDir;
    try {
      const routed = Sessions.Routed();
      return routed && typeof routed.directory === "string" ? routed.directory : "";
    } catch {
      return "";
    }
  }

  const backend = createBackend({ Server, Http, options, directory, log });
  const state = createUsageState({
    backend,
    Sessions,
    Servers,
    Server,
    Layout,
    Commands,
    Toast,
    System,
    options,
    changed,
  });

  // Refresh when the pill or popover opens and the reading is missing/stale.
  // A 5s cooldown and the state's last-attempt timestamp keep re-renders from
  // starting a refresh loop after a failed request.
  const REFRESH_RETRY_GAP_MS = 15_000;
  let lastUsageKick = 0;
  function kickUsageRefresh() {
    const now = Date.now();
    if (state.loading()) return;
    if (now - lastUsageKick < 5000) return;
    const data = usage.dataOf(state.result());
    const stale = !data || now - data.updatedAt > 30_000;
    if (!stale) return;
    if (now - state.lastRefreshAt() < REFRESH_RETRY_GAP_MS) return;
    lastUsageKick = now;
    task.delay(0, () => {
      const current = usage.dataOf(state.result());
      if (!current) void state.refresh();
      else void state.refresh({ force: true });
    });
  }

  // Settings has no mount callback in the declarative API, so the first render
  // (and a later render once the reading/model list is stale) schedules a load.
  let lastSettingsKick = 0;
  function kickSettingsRefresh() {
    const now = Date.now();
    if (now - lastSettingsKick < 5000) return;
    if (state.loading() || state.modelsLoading()) return;
    const data = usage.dataOf(state.result());
    const usageNeeds = data
      ? now - data.updatedAt > 30_000 &&
        now - state.lastRefreshAt() > REFRESH_RETRY_GAP_MS
      : now - state.lastRefreshAt() > REFRESH_RETRY_GAP_MS;
    const modelsNeed =
      state.models() === undefined || now - state.modelsCheckedAt() > 30_000;
    if (!usageNeeds && !modelsNeed) return;
    lastSettingsKick = now;
    task.delay(0, () => {
      const current = usage.dataOf(state.result());
      task.spawn(async () => {
        if (!current) await state.refresh();
        else if (Date.now() - current.updatedAt > 30_000) {
          await state.refresh({ force: true });
        }
        await state.refreshModels({ force: true });
      });
    });
  }

  const graph = createUsageGraph({
    ui,
    Images,
    Theme,
    components,
    redraw: () => changed.Fire(),
  });
  const card = createUsageCard({
    ui,
    state,
    Popover,
    Layout,
    components,
    kickRefresh: kickUsageRefresh,
    versionOf: () => state.version(),
  });
  const settings = createSettingsPage({
    ui,
    state,
    graph,
    System,
    options,
    components,
    onOpen: kickSettingsRefresh,
    versionOf: () => state.version(),
    locale: () => {
      try {
        return I18n.Locale().id;
      } catch {
        return "";
      }
    },
  });

  ctx.AddComposerPill({
    id: "usage",
    order: 0,
    show() {
      kickUsageRefresh();
      const result = state.result();
      const view = usage.pillView(result);
      const pill = {
        label: view.stale ? `${view.label} ·` : view.label,
        title: `${usage.USAGE_TITLE} · ${usage.goPlanName(state.plan())}`,
        icon: usage.ringIconName(view.percent),
      };
      if (view.tone === "warning" || view.tone === "danger") pill.tone = view.tone;
      else if (!view.stale && view.percent > 0) pill.tone = "accent";
      return pill;
    },
    renderMenu(view, props) {
      return card.renderMenu(view, props);
    },
  });

  ctx.AddSettingsPage({
    id: "opencode-go-usage",
    title: "OpenCode plan usage",
    description: "OpenCode Go limits, reset times, usage projection, and model breakdown",
    icon: "window-analytics",
    render: (view) => settings.render(view),
    renderActions: (view) => settings.renderActions(view),
  });

  ctx.AddCommand({
    id: "open",
    title: "OpenCode plan usage",
    description: "See your plan's 5-hour, weekly, and monthly limits",
    group: "View",
    run: () => {
      void state.refresh({ force: true });
      void state.refreshModels({ force: true });
      Layout.OpenSettings("opencode-go-usage");
    },
  });

  ctx.Disposing.Connect(() => {
    state.dispose();
    graph.dispose();
  });
});
