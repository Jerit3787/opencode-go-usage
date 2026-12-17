// Console and local per-model breakdown cards ported from
// `src/console-breakdown.tsx` and `src/model-breakdown.tsx`.

const usage = require("./usage");
const { createComponents } = require("./components");

const MODEL_COLORS = [
  "accent",
  "status-warning",
  "status-success",
  "status-danger",
  "text-base",
];

function formatDelta(value) {
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)} pts`;
}

function consoleOverrides(options) {
  const value = options && options.allowances;
  if (!value || typeof value !== "object") return {};
  const allowances = {};
  for (const modelID of Object.keys(value)) {
    const amount = value[modelID];
    if (typeof amount === "number" && Number.isFinite(amount) && amount > 0) {
      allowances[modelID] = amount;
    }
  }
  return allowances;
}

function localOverrides(options) {
  const value = options && options.allowances;
  if (!value || typeof value !== "object") return {};
  const allowances = {};
  for (const modelID of Object.keys(value)) {
    const amount = value[modelID];
    if (typeof amount === "number" && Number.isFinite(amount)) {
      allowances[modelID] = amount;
    }
  }
  return allowances;
}

function adjustedConsoleModels(data) {
  if (!data || !Array.isArray(data.models)) return [];
  return data.models.map((model) =>
    usage.adjustForPeriodStart(model, data.startAt, data.from, data.firstDayModels),
  );
}

function consoleRows(data, overrides, plan) {
  return adjustedConsoleModels(data)
    .map((model, index) => {
      const limit = usage.modelAllowance(model.modelID, overrides, plan);
      return {
        model,
        limit,
        percent: usage.windowPercent(model.cost, limit, "monthly"),
        color: MODEL_COLORS[index % MODEL_COLORS.length],
      };
    })
    .filter((row) => row.limit !== undefined || row.model.cost > 0);
}

function consoleSummary(data, overrides, plan, serverPercent) {
  const rows = consoleRows(data, overrides, plan);
  const limitedRows = rows.filter((row) => row.limit !== undefined);
  const calculated = limitedRows.reduce((total, row) => total + (row.percent ?? 0), 0);
  const server = serverPercent;
  const delta = server === undefined ? undefined : server - calculated;
  const deltaSmall = delta !== undefined && Math.abs(delta) < 1;
  const excluded = rows.filter((row) => row.limit === undefined).length;
  const totalCost = adjustedConsoleModels(data).reduce(
    (total, model) => total + model.cost,
    0,
  );
  return {
    rows,
    limitedRows,
    calculated,
    server,
    delta,
    deltaSmall,
    excluded,
    totalCost,
  };
}

function localModelRows(models, overrides, plan) {
  return models.map((model, index) => ({
    model,
    allowance: usage.modelAllowance(model.modelID, overrides, plan),
    color: MODEL_COLORS[index % MODEL_COLORS.length],
  }));
}

function localSummary(models, overrides, plan, serverMonthlyPercent) {
  const totalMonthly = usage.totalModelPercent(models, overrides, "monthly", plan);
  const totalWeekly = usage.totalModelPercent(models, overrides, "weekly", plan);
  const totalRolling = usage.totalModelPercent(models, overrides, "rolling", plan);
  const totalCost = models.reduce((total, model) => total + model.monthlyCost, 0);
  const contributions = models.map((model, index) => ({
    model,
    percent:
      usage.windowPercent(
        model.monthlyCost,
        usage.modelAllowance(model.modelID, overrides, plan),
        "monthly",
      ) ?? 0,
    color: MODEL_COLORS[index % MODEL_COLORS.length],
  }));
  return {
    totalMonthly,
    totalWeekly,
    totalRolling,
    totalCost,
    contributions,
    serverMonthlyPercent,
  };
}

function stackedTrack(ui, key, segments, total) {
  const height = 6;
  const scale = total > 100 ? 100 / total : 1;
  const children = [];
  let used = 0;
  for (const seg of segments) {
    const value = Math.max(0, (seg.percent || 0) * scale);
    if (value <= 0) continue;
    used += value;
    children.push(
      ui.box({
        key: seg.key,
        h: height,
        grow: value,
        fill: seg.color,
      }),
    );
  }
  const remaining = Math.max(0, 100 - used);
  if (remaining > 0) {
    children.push(ui.spacer({ key: `${key}-remaining`, grow: remaining }));
  }
  if (children.length === 0) {
    children.push(ui.spacer({ key: `${key}-empty`, grow: 1 }));
  }
  return ui.row(
    {
      key,
      w: "full",
      h: height,
      radius: height / 2,
      fill: "surface-3",
      clip: true,
      gap: 0,
    },
    children,
  );
}

const META_TEXT = Object.freeze({
  size: 11,
  lineHeight: 14,
  color: "text-faint",
  noWrap: true,
});

/**
 * @param {{ ui: any, options?: Record<string, any>, components?: any }} env
 */
function createBreakdowns(env) {
  const ui = env.ui;
  const options = env.options || {};
  const components = env.components || createComponents(ui);

  function header(title, subtitle, right) {
    return ui.row(
      {
        key: "breakdown-header",
        w: "full",
        px: 16,
        py: 16,
        gap: 16,
        align: "center",
        justify: "between",
        wrap: true,
      },
      [
        ui.col({ key: "breakdown-header-text", gap: 3, shrink: true, minW: 0, grow: 1 }, [
          ui.text(title, {
            key: "breakdown-title",
            size: 15,
            weight: "semibold",
            lineHeight: 20,
            color: "text-strong",
          }),
          ui.text(subtitle, {
            key: "breakdown-subtitle",
            size: 12,
            lineHeight: 16,
            color: "text-muted",
            wrap: true,
          }),
        ]),
        ui.text(right, {
          key: "breakdown-server",
          size: 12,
          lineHeight: 16,
          color: "text-muted",
          noWrap: true,
          shrink: false,
        }),
      ],
    );
  }

  function metaRow(key, items) {
    return ui.row(
      { key, w: "full", gap: 12, wrap: true, align: "center" },
      items.map((text, index) =>
        ui.text(text, {
          key: `${key}-${index}`,
          ...META_TEXT,
        }),
      ),
    );
  }

  function consoleRow(row, index) {
    const model = row.model;
    const percent = row.percent;
    const percentColor =
      percent === undefined
        ? "text-muted"
        : usage.usageColor(usage.usageTone(percent, false));
    const perMillion =
      model.tokens > 0 ? (model.cost / model.tokens) * 1_000_000 : undefined;
    const perRequest = model.requests > 0 ? model.cost / model.requests : undefined;
    const meta = [
      `${usage.formatTokens(model.tokens)} tokens`,
      `${usage.formatCount(model.requests)} requests`,
    ];
    if (perMillion !== undefined) meta.push(`avg ${usage.formatUnitUSD(perMillion)} / 1M tokens`);
    if (perRequest !== undefined) meta.push(`avg ${usage.formatUnitUSD(perRequest)} / request`);
    if (row.limit === undefined) meta.push("excluded from total");

    const children = [
      ui.row(
        {
          key: `${index}-head`,
          w: "full",
          gap: 12,
          align: "center",
          justify: "between",
        },
        [
          ui.col({ key: `${index}-info`, gap: 3, shrink: true, minW: 0, grow: 1 }, [
            ui.row({ key: `${index}-name-row`, gap: 7, align: "center", minW: 0 }, [
              ui.box({
                key: `${index}-dot`,
                w: 8,
                h: 8,
                radius: 4,
                fill: row.color,
                shrink: false,
              }),
              ui.text(model.name, {
                key: `${index}-name`,
                size: 13,
                weight: "medium",
                lineHeight: 17,
                color: "text-base",
                truncate: true,
                shrink: true,
                minW: 0,
              }),
            ]),
            ui.text(
              `${usage.formatUSD(model.cost)} Console${
                row.limit
                  ? ` · ${usage.formatUSD(row.limit)}/mo limit`
                  : " · no published limit"
              }`,
              {
                key: `${index}-detail`,
                size: 11,
                lineHeight: 15,
                color: "text-muted",
                wrap: true,
              },
            ),
          ]),
          ui.col({ key: `${index}-right`, gap: 3, align: "end", shrink: false }, [
            ui.text(percent !== undefined ? usage.formatPercent1(percent) : "—", {
              key: `${index}-percent`,
              size: 13,
              weight: "semibold",
              lineHeight: 17,
              color: percentColor,
              tabular: true,
              noWrap: true,
            }),
            ui.text("contribution", {
              key: `${index}-contribution`,
              size: 11,
              lineHeight: 14,
              color: "text-muted",
              noWrap: true,
            }),
          ]),
        ],
      ),
    ];

    if (percent !== undefined) {
      children.push(
        ui.col({ key: `${index}-track-wrap`, w: "full", mt: 8 }, [
          components.track(percent, row.color, {
            key: `${index}-track`,
            height: 5,
          }),
        ]),
      );
    }
    children.push(ui.col({ key: `${index}-meta-wrap`, w: "full", mt: 6 }, [metaRow(`${index}-meta`, meta)]));

    return ui.col(
      {
        key: `console-row-${model.modelID}-${index}`,
        w: "full",
        px: 16,
        py: 14,
        gap: 0,
      },
      children,
    );
  }

  function consoleSummaryNode(summary) {
    const deltaColor =
      summary.delta === undefined || summary.deltaSmall
        ? "text-muted"
        : "status-warning";
    const children = [
      ui.row(
        {
          key: "console-summary-head",
          w: "full",
          gap: 12,
          align: "center",
          justify: "between",
        },
        [
          ui.col({ key: "console-summary-info", gap: 3, shrink: true, minW: 0, grow: 1 }, [
            ui.text("Calculated from Console", {
              key: "console-summary-title",
              size: 13,
              weight: "semibold",
              lineHeight: 17,
              color: "text-strong",
            }),
            ui.text(
              `${usage.formatUSD(summary.totalCost)} Console · sum of cost ÷ model limit`,
              {
                key: "console-summary-sub",
                size: 11,
                lineHeight: 15,
                color: "text-muted",
                wrap: true,
              },
            ),
          ]),
          ui.col({ key: "console-summary-right", gap: 3, align: "end", shrink: false }, [
            ui.text(usage.formatPercent1(summary.calculated), {
              key: "console-summary-percent",
              size: 13,
              weight: "semibold",
              lineHeight: 17,
              color: "text-strong",
              tabular: true,
              noWrap: true,
            }),
            ui.text("calculated monthly", {
              key: "console-summary-percent-label",
              size: 11,
              lineHeight: 14,
              color: "text-muted",
              noWrap: true,
            }),
          ]),
        ],
      ),
      stackedTrack(
        ui,
        "console-calculated-track",
        summary.limitedRows.map((row, index) => ({
          key: `seg-${row.model.modelID}-${index}`,
          percent: row.percent ?? 0,
          color: row.color,
        })),
        summary.calculated,
      ),
      ui.row(
        {
          key: "console-summary-server-row",
          w: "full",
          gap: 12,
          align: "center",
          justify: "between",
        },
        [
          ui.text("Server monthly", {
            key: "console-summary-server-label",
            size: 11,
            lineHeight: 15,
            color: "text-muted",
          }),
          ui.text(
            summary.server !== undefined
              ? usage.formatPercent1(summary.server)
              : "—",
            {
              key: "console-summary-server-value",
              size: 11,
              weight: "medium",
              lineHeight: 15,
              color: "text-base",
              tabular: true,
            },
          ),
        ],
      ),
      ui.row(
        {
          key: "console-summary-delta-row",
          w: "full",
          gap: 12,
          align: "center",
          justify: "between",
        },
        [
          ui.text("Difference", {
            key: "console-summary-delta-label",
            size: 11,
            lineHeight: 15,
            color: "text-muted",
          }),
          ui.text(
            summary.delta === undefined
              ? "—"
              : summary.deltaSmall
                ? "Within 1 pt"
                : formatDelta(summary.delta),
            {
              key: "console-summary-delta-value",
              size: 11,
              weight: "semibold",
              lineHeight: 15,
              color: deltaColor,
              tabular: true,
            },
          ),
        ],
      ),
    ];
    if (summary.excluded > 0) {
      children.push(
        ui.text(
          `${summary.excluded} model${
            summary.excluded === 1 ? "" : "s"
          } without a published limit excluded from the total.`,
          {
            key: "console-summary-excluded",
            size: 11,
            lineHeight: 15,
            color: "text-faint",
            wrap: true,
          },
        ),
      );
    }
    return ui.col({ key: "console-summary", w: "full", gap: 8 }, children);
  }

  function renderConsole(state) {
    const result = state.consoleModels();
    const data = result?.state === "ok" ? result.data : undefined;
    if (!data) return null;
    const plan = data.plan ?? "go";
    const overrides = consoleOverrides(options);
    const serverPercent = usage.dataOf(state.result())?.windows.monthly.percent;
    const summary = consoleSummary(data, overrides, plan, serverPercent);
    const staleServer = data.plan === undefined;

    const children = [
      header(
        "Model breakdown",
        `Console · ${usage.goPlanName(plan)} · ${
          data.range === "period" ? "current Go month" : "last 30 days"
        }${data.source === "desktop" ? " · via this desktop" : ""}`,
        `Server monthly ${
          summary.server !== undefined ? usage.formatPercent1(summary.server) : "—"
        }`,
      ),
    ];

    if (staleServer) {
      children.push(ui.divider({ key: "console-stale-divider" }));
      children.push(
        ui.col({ key: "console-stale", w: "full", px: 16, py: 14 }, [
          ui.text(
            "This card is using the previous plugin server. Restart OpenCode Desktop to load Go Plus/Go Teams plan detection and the current Go month.",
            {
              size: 11,
              lineHeight: 16,
              color: "status-warning",
              wrap: true,
            },
          ),
        ]),
      );
    }

    if (summary.rows.length === 0) {
      children.push(ui.divider({ key: "console-empty-divider" }));
      children.push(
        ui.col({ key: "console-empty", w: "full", px: 16, py: 16 }, [
          ui.text("No OpenCode Go model usage in the last 30 days.", {
            size: 12,
            lineHeight: 16,
            color: "text-muted",
            wrap: true,
          }),
        ]),
      );
    } else {
      summary.rows.forEach((row, index) => {
        children.push(ui.divider({ key: `console-row-divider-${index}` }));
        children.push(consoleRow(row, index));
      });
      children.push(ui.divider({ key: "console-summary-divider" }));
      children.push(
        ui.col({ key: "console-summary-wrap", w: "full", px: 16, py: 14 }, [
          consoleSummaryNode(summary),
        ]),
      );
    }

    return components.cardFrame("usage-console-breakdown", children);
  }

  function modelRow(row, index) {
    const model = row.model;
    const monthlyPct = usage.windowPercent(model.monthlyCost, row.allowance, "monthly");
    const weeklyPct = usage.windowPercent(model.weeklyCost, row.allowance, "weekly");
    const rollingPct = usage.windowPercent(model.rollingCost, row.allowance, "rolling");
    const tone = monthlyPct === undefined ? "none" : usage.usageTone(monthlyPct, false);
    const percentColor = usage.usageColor(tone);

    const children = [
      ui.row(
        {
          key: `${index}-head`,
          w: "full",
          gap: 12,
          align: "center",
          justify: "between",
        },
        [
          ui.col({ key: `${index}-info`, gap: 3, shrink: true, minW: 0, grow: 1 }, [
            ui.row({ key: `${index}-name-row`, gap: 7, align: "center", minW: 0 }, [
              ui.box({
                key: `${index}-dot`,
                w: 8,
                h: 8,
                radius: 4,
                fill: row.color,
                shrink: false,
              }),
              ui.text(model.name, {
                key: `${index}-name`,
                size: 13,
                weight: "medium",
                lineHeight: 17,
                color: "text-base",
                truncate: true,
                shrink: true,
                minW: 0,
              }),
            ]),
            ui.text(
              `${usage.formatUSD(model.monthlyCost)} this period${
                row.allowance
                  ? ` · ${usage.formatUSD(row.allowance)}/mo allowance`
                  : ""
              }`,
              {
                key: `${index}-detail`,
                size: 11,
                lineHeight: 15,
                color: "text-muted",
                wrap: true,
              },
            ),
          ]),
          ui.col({ key: `${index}-right`, gap: 3, align: "end", shrink: false }, [
            ui.text(monthlyPct !== undefined ? usage.formatPercent1(monthlyPct) : "—", {
              key: `${index}-percent`,
              size: 13,
              weight: "semibold",
              lineHeight: 17,
              color: percentColor,
              tabular: true,
              noWrap: true,
            }),
            ui.text("contribution", {
              key: `${index}-contribution`,
              size: 11,
              lineHeight: 14,
              color: "text-muted",
              noWrap: true,
            }),
          ]),
        ],
      ),
    ];

    if (monthlyPct !== undefined) {
      children.push(
        ui.col({ key: `${index}-track-wrap`, w: "full", mt: 8 }, [
          components.track(monthlyPct, row.color, {
            key: `${index}-track`,
            height: 5,
          }),
        ]),
      );
    }

    children.push(
      ui.col({ key: `${index}-meta-wrap`, w: "full", mt: 6 }, [
        metaRow(`${index}-meta`, [
          `5h ${rollingPct !== undefined ? usage.formatPercent1(rollingPct) : "—"}`,
          `wk ${weeklyPct !== undefined ? usage.formatPercent1(weeklyPct) : "—"}`,
          `${usage.formatTokens(model.monthlyTokens)} tokens`,
        ]),
      ]),
    );

    return ui.col(
      {
        key: `local-row-${model.modelID}-${index}`,
        w: "full",
        px: 16,
        py: 14,
        gap: 0,
      },
      children,
    );
  }

  function localSummaryNode(summary, totalTone) {
    const children = [
      ui.row(
        {
          key: "local-summary-head",
          w: "full",
          gap: 12,
          align: "center",
          justify: "between",
        },
        [
          ui.col({ key: "local-summary-info", gap: 3, shrink: true, minW: 0, grow: 1 }, [
            ui.text("Local pooled total", {
              key: "local-summary-title",
              size: 13,
              weight: "semibold",
              lineHeight: 17,
              color: "text-strong",
            }),
            ui.text(
              `${usage.formatUSD(summary.totalCost)} local · sum of model contributions`,
              {
                key: "local-summary-sub",
                size: 11,
                lineHeight: 15,
                color: "text-muted",
                wrap: true,
              },
            ),
          ]),
          ui.col({ key: "local-summary-right", gap: 3, align: "end", shrink: false }, [
            ui.text(usage.formatPercent1(summary.totalMonthly), {
              key: "local-summary-percent",
              size: 13,
              weight: "semibold",
              lineHeight: 17,
              color: usage.usageColor(totalTone),
              tabular: true,
              noWrap: true,
            }),
            ui.text("of monthly", {
              key: "local-summary-percent-label",
              size: 11,
              lineHeight: 14,
              color: "text-muted",
              noWrap: true,
            }),
          ]),
        ],
      ),
      stackedTrack(
        ui,
        "local-pooled-track",
        summary.contributions.map((contribution, index) => ({
          key: `seg-${contribution.model.modelID}-${index}`,
          percent: contribution.percent,
          color: contribution.color,
        })),
        summary.totalMonthly,
      ),
      metaRow("local-summary-meta", [
        `5h ${usage.formatPercent1(summary.totalRolling)}`,
        `wk ${usage.formatPercent1(summary.totalWeekly)}`,
        "Pooled monthly",
      ]),
    ];
    return ui.col({ key: "local-summary", w: "full", gap: 8 }, children);
  }

  function renderLocal(state) {
    const result = state.models();
    const analytics = result?.state === "ok" ? result.data : undefined;
    const models = analytics?.models ?? [];
    const overrides = localOverrides(options);
    const plan = state.plan();
    const serverMonthly =
      usage.dataOf(state.result())?.windows.monthly.percent ??
      analytics?.serverMonthlyPercent ??
      0;
    const loading = state.modelsLoading();
    const modelError = result?.state === "error" ? result.message : undefined;

    const children = [
      header(
        "Model breakdown",
        "Local recorded spend in this allowance period.",
        `Server monthly ${serverMonthly > 0 ? usage.formatPercent1(serverMonthly) : "—"}`,
      ),
    ];

    if (models.length === 0) {
      const fallbackChildren = [];
      if (loading) {
        fallbackChildren.push(
          ui.row({ key: "local-loading", gap: 8, align: "center" }, [
            ui.loader({ key: "local-loading-loader", size: 14 }),
            ui.text("Loading model usage…", {
              key: "local-loading-text",
              size: 12,
              lineHeight: 16,
              color: "text-muted",
            }),
          ]),
        );
      } else {
        fallbackChildren.push(
          ui.text(modelError ?? "No OpenCode Go model usage in this period.", {
            key: "local-empty-text",
            size: 12,
            lineHeight: 16,
            color: "text-muted",
            wrap: true,
            grow: 1,
            minW: 0,
          }),
        );
        if (modelError) {
          fallbackChildren.push(
            ui.button({
              key: "local-retry",
              text: "Retry",
              variant: "ghost",
              size: "small",
              onPress: () => void state.refreshModels({ force: true }),
            }),
          );
        }
      }
      children.push(ui.divider({ key: "local-empty-divider" }));
      children.push(
        ui.row(
          {
            key: "local-empty",
            w: "full",
            px: 16,
            py: 16,
            gap: 12,
            align: "center",
            justify: "between",
            wrap: true,
          },
          fallbackChildren,
        ),
      );
    } else {
      const summary = localSummary(models, overrides, plan, serverMonthly);
      const totalTone = usage.usageTone(summary.totalMonthly, false);
      const rows = localModelRows(models, overrides, plan);
      rows.forEach((row, index) => {
        children.push(ui.divider({ key: `local-row-divider-${index}` }));
        children.push(modelRow(row, index));
      });
      children.push(ui.divider({ key: "local-summary-divider" }));
      children.push(
        ui.col({ key: "local-summary-wrap", w: "full", px: 16, py: 14 }, [
          localSummaryNode(summary, totalTone),
        ]),
      );
    }

    return components.cardFrame("usage-local-breakdown", children);
  }

  return {
    renderConsole,
    renderLocal,
  };
}

module.exports = {
  MODEL_COLORS,
  formatDelta,
  consoleOverrides,
  localOverrides,
  adjustedConsoleModels,
  consoleRows,
  consoleSummary,
  localModelRows,
  localSummary,
  stackedTrack,
  createBreakdowns,
};
