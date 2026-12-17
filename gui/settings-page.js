// Settings page renderer ported from `src/settings.tsx` to native UI nodes.

const usage = require("./usage");
const { createComponents } = require("./components");
const { createBreakdowns } = require("./breakdowns");
const { createInfoCard } = require("./info-card");

/**
 * @param {{
 *   ui: any,
 *   state: any,
 *   graph: any,
 *   System?: any,
 *   system?: any,
 *   options?: Record<string, any>,
 *   components?: any,
 *   breakdowns?: any,
 *   info?: any,
 *   onOpen?: () => void,
 *   versionOf?: () => string | number,
 *   locale?: () => string,
 * }} env
 */
function createSettingsPage(env) {
  const ui = env.ui;
  const state = env.state;
  const graph = env.graph;
  const options = env.options || {};
  const system = env.System || env.system;
  const components = env.components || createComponents(ui);
  const breakdowns =
    env.breakdowns || createBreakdowns({ ui, options, components });
  const info = env.info || createInfoCard({ ui, system, components });
  const onOpen = typeof env.onOpen === "function" ? env.onOpen : () => {};
  const versionOf =
    typeof env.versionOf === "function" ? env.versionOf : () => state.version?.() ?? 0;
  const locale = typeof env.locale === "function" ? env.locale : () => "";

  function runAction(action) {
    switch (action) {
      case "connect":
        state.connect();
        break;
      case "console":
        state.openConsole();
        break;
      case "retry":
        void state.refresh({ force: true });
        break;
      default:
        break;
    }
  }

  async function refreshAll() {
    await state.refresh({ force: true });
    await state.refreshModels({ force: true });
  }

  function summaryCard(data, planName, now) {
    const tight = usage.tightestWindow(data);
    const tone = usage.usageTone(tight.window.percent, tight.window.limited);
    const updated = `${usage.formatUpdated(
      data.updatedAt,
      now,
      components.timeOptions(data.updatedAt),
    )}${data.stale ? " · last reading" : ""}`;
    const workspace = data.workspace?.name;

    const textColChildren = [
      ui.row(
        {
          key: "usage-summary-title-row",
          w: "full",
          gap: 8,
          align: "center",
          justify: "between",
        },
        [
          ui.text(`OpenCode ${planName}`, {
            key: "usage-summary-plan",
            size: 15,
            weight: "semibold",
            lineHeight: 20,
            color: "text-strong",
            shrink: true,
            minW: 0,
            truncate: true,
          }),
          ui.metric({
            key: "usage-summary-percent",
            value: tight.window.percent,
            text: usage.formatPercent(tight.window.percent),
            size: 15,
            weight: "semibold",
            color: usage.usageColor(tone),
            tabular: true,
          }),
        ],
      ),
      ui.text(updated, {
        key: "usage-summary-updated",
        size: 12,
        lineHeight: 16,
        color: "text-muted",
        wrap: true,
      }),
    ];
    if (workspace) {
      textColChildren.push(
        ui.text(`Workspace · ${workspace}`, {
          key: "usage-summary-workspace",
          size: 11,
          lineHeight: 15,
          color: "text-faint",
          wrap: true,
        }),
      );
    }

    const rows = [
      ui.row(
        {
          key: "usage-summary-header",
          w: "full",
          px: 16,
          py: 16,
          gap: 16,
          align: "center",
        },
        [
          ui.progressCircle({
            key: "usage-summary-ring",
            appearance: "indicator",
            size: 64,
            strokeWidth: 6,
            percentage: usage.clampPercent(tight.window.percent),
            progress: usage.usageFill(tone),
            track: "surface-3",
            label: `Tightest limit ${usage.formatPercent(tight.window.percent)}`,
          }),
          ui.col(
            {
              key: "usage-summary-text",
              grow: 1,
              shrink: true,
              minW: 0,
              gap: 4,
            },
            textColChildren,
          ),
        ],
      ),
      ui.divider({ key: "usage-summary-divider-1" }),
      ui.col({ key: "usage-meter-rolling-wrap", w: "full", px: 16, py: 14 }, [
        components.meterRow({
          key: "usage-meter-rolling",
          kind: "rolling",
          label: usage.windowLabel("rolling"),
          window: data.windows.rolling,
          now,
          large: true,
        }),
      ]),
      ui.divider({ key: "usage-summary-divider-2" }),
      ui.col({ key: "usage-meter-weekly-wrap", w: "full", px: 16, py: 14 }, [
        components.meterRow({
          key: "usage-meter-weekly",
          kind: "weekly",
          label: usage.windowLabel("weekly"),
          window: data.windows.weekly,
          now,
          large: true,
        }),
      ]),
      ui.divider({ key: "usage-summary-divider-3" }),
      ui.col({ key: "usage-meter-monthly-wrap", w: "full", px: 16, py: 14 }, [
        components.meterRow({
          key: "usage-meter-monthly",
          kind: "monthly",
          label: usage.windowLabel("monthly"),
          window: data.windows.monthly,
          now,
          large: true,
        }),
      ]),
      ui.divider({ key: "usage-summary-divider-4" }),
      ui.row(
        {
          key: "usage-summary-actions",
          w: "full",
          px: 16,
          py: 12,
          gap: 8,
          justify: "end",
          align: "center",
          wrap: true,
        },
        [
          ui.button({
            key: "usage-view-console",
            text: "View in Console",
            variant: "neutral",
            onPress: () => state.openConsole(),
          }),
        ],
      ),
    ];

    return components.cardFrame("usage-summary-card", rows);
  }

  function fallbackSummaryCard(copy) {
    return components.cardFrame("usage-summary-card", [
      ui.col({ key: "usage-summary-fallback", w: "full", px: 16, py: 16 }, [
        components.statusBlock(copy, runAction, state.initialLoading()),
      ]),
    ]);
  }

  function consoleErrorBanner(message) {
    return ui.row(
      {
        key: "usage-console-error",
        w: "full",
        px: 12,
        py: 8,
        gap: 12,
        align: "center",
        justify: "between",
        wrap: true,
        radius: 6,
        fill: "status-warning-bg",
        border: "border-weak",
        borderWidth: 0.5,
      },
      [
        ui.text(
          `Console model data unavailable: ${message}. Showing local session data.`,
          {
            key: "usage-console-error-text",
            size: 11,
            lineHeight: 15,
            color: "status-warning",
            wrap: true,
            grow: 1,
            minW: 0,
          },
        ),
        ui.button({
          key: "usage-console-error-retry",
          text: "Retry",
          variant: "ghost",
          size: "small",
          onPress: () => {
            void state.refreshModels({ force: true });
          },
        }),
      ],
    );
  }

  function renderPage(view, now, prep) {
    const result = state.result();
    const data = usage.dataOf(result);
    const copy = usage.statusCopy(result);
    const notice = usage.noticeFor(result);
    const planName = usage.goPlanName(state.plan());
    const consoleResult = state.consoleModels();
    const consoleError =
      consoleResult?.state === "error" ? consoleResult.message : undefined;

    const children = [];

    if (notice && data) {
      children.push(components.inlineNotice(notice, runAction));
    }
    if (consoleError) {
      children.push(consoleErrorBanner(consoleError));
    }

    if (data) {
      children.push(summaryCard(data, planName, now));
    } else {
      children.push(fallbackSummaryCard(copy));
    }

    children.push(graph.render(view, state, prep, now));

    const consoleReady =
      consoleResult?.state === "ok" &&
      Array.isArray(consoleResult.data.models) &&
      consoleResult.data.models.length > 0;
    if (consoleReady) {
      const consoleNode = breakdowns.renderConsole(state);
      children.push(consoleNode || breakdowns.renderLocal(state));
    } else {
      children.push(breakdowns.renderLocal(state));
    }

    children.push(info.render());

    return ui.col({ key: "usage-settings-page", w: "full", gap: 16 }, children);
  }

  function actionsBusy() {
    return Boolean(
      state.loading() || state.modelsLoading() || state.consoleModelsLoading(),
    );
  }

  function renderActions(view) {
    const busy = actionsBusy();
    return view.Memo("usage-settings-actions", `${versionOf()}:${busy}`, () =>
      ui.button({
        key: "usage-refresh",
        text: "Refresh",
        variant: "neutral",
        size: "small",
        loading: busy,
        onPress: refreshAll,
      }),
    );
  }

  function render(view) {
    onOpen();
    const now = Date.now();
    const prep = graph.prepare(state, now);
    const dark = view && typeof view.dark === "boolean" ? view.dark : false;
    const version = `${versionOf()}:${locale()}:${dark}:${
      prep.imageStatus || ""
    }:${prep.renderKey || prep.svgKey || ""}:${prep.hoverKey || ""}:${Math.floor(
      now / 15000,
    )}`;
    return view.Memo("usage-settings-page", version, () => renderPage(view, now, prep));
  }

  return { render, renderActions };
}

module.exports = { createSettingsPage };
