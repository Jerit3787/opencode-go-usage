// Usage projection card and SVG builder ported from `src/usage-graph.tsx`.
// The legacy inline SVG is rendered through the host `Images.FromSvg`
// service; labels stay native because the host SVG image draws geometry only.

const usage = require("./usage");
const projectionLib = require("./projection");
const { createComponents } = require("./components");

const {
  BOTTOM,
  DAY_MS,
  HEIGHT,
  LEFT,
  RIGHT,
  TOP,
  WIDTH,
  buildProjection,
} = projectionLib;

const SVG_PAD = 4;
const VIEW_X = LEFT - SVG_PAD;
const VIEW_Y = TOP - SVG_PAD;
const VIEW_W = WIDTH - LEFT - RIGHT + SVG_PAD * 2;
const VIEW_H = HEIGHT - TOP - BOTTOM + SVG_PAD * 2;
const PLOT_ASPECT = VIEW_W / VIEW_H;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TOOLTIP_WIDTH = 156;
// The projection moves sub-pixel per minute, while the host re-runs plugin
// renders on pointer input. Bucket the clock so those renders reuse the same
// SVG image handle instead of replacing the surface texture every frame.
const PROJECTION_BUCKET_MS = 60_000;

function dateLabel(ms) {
  const date = new Date(ms);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function fullDateLabel(ms) {
  const date = new Date(ms);
  return `${WEEKDAYS[date.getUTCDay()]}, ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function valueAtUsageDay(points, day) {
  if (!Array.isArray(points) || points.length === 0) return 0;
  if (day <= points[0].day) return points[0].value;
  for (let index = 1; index < points.length; index += 1) {
    const left = points[index - 1];
    const right = points[index];
    if (day <= right.day) {
      const span = right.day - left.day;
      if (span <= 0) return right.value;
      return left.value + ((right.value - left.value) * (day - left.day)) / span;
    }
  }
  return points[points.length - 1].value;
}

function hoverInfoAt(graph, rawDay) {
  let hoverDay = Math.round(rawDay);
  if (graph.forecast === undefined) {
    hoverDay = Math.min(hoverDay, Math.max(0, Math.floor(graph.elapsedDays)));
  }
  hoverDay = Math.max(0, Math.min(graph.periodDays, hoverDay));
  const isForecast = graph.forecast !== undefined && hoverDay > graph.elapsedDays;
  let value;
  if (isForecast) {
    const span = Math.max(1e-6, graph.periodDays - graph.elapsedDays);
    const progress = Math.max(0, Math.min(1, (hoverDay - graph.elapsedDays) / span));
    value = graph.percent + (graph.forecast - graph.percent) * progress;
  } else {
    value = valueAtUsageDay(graph.points, Math.min(hoverDay, graph.elapsedDays));
  }
  const date = graph.start + hoverDay * DAY_MS;
  return {
    day: hoverDay,
    date,
    dateText: fullDateLabel(date),
    value,
    isForecast,
  };
}

function graphHover(graph, nx) {
  const normalized = Math.max(0, Math.min(1, Number.isFinite(nx) ? nx : 0));
  const plotX = VIEW_X + normalized * VIEW_W;
  const fraction = (plotX - LEFT) / (WIDTH - LEFT - RIGHT);
  return hoverInfoAt(graph, fraction * graph.periodDays);
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function parseColor(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.charAt(0) === "#") {
    const hex = text.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex.charAt(0) + hex.charAt(0), 16);
      const g = parseInt(hex.charAt(1) + hex.charAt(1), 16);
      const b = parseInt(hex.charAt(2) + hex.charAt(2), 16);
      const a = hex.length === 4 ? parseInt(hex.charAt(3) + hex.charAt(3), 16) / 255 : 1;
      if ([r, g, b, a].every((part) => Number.isFinite(part))) return { r, g, b, a };
      return null;
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].every((part) => Number.isFinite(part))) return { r, g, b, a };
      return null;
    }
    return null;
  }
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(text);
  if (!match) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const a = match[4] === undefined ? 1 : Number(match[4]);
  if (![r, g, b, a].every((part) => Number.isFinite(part))) return null;
  return { r, g, b, a };
}

function hexPart(value) {
  const rounded = Math.max(0, Math.min(255, Math.round(value)));
  return (rounded < 16 ? "0" : "") + rounded.toString(16);
}

function compositeColor(value, backdrop) {
  const fg = parseColor(value);
  if (!fg) return "#888888";
  if (fg.a >= 1) return `#${hexPart(fg.r)}${hexPart(fg.g)}${hexPart(fg.b)}`;
  const bg = parseColor(backdrop) || { r: 0, g: 0, b: 0, a: 1 };
  const alpha = Math.max(0, Math.min(1, fg.a));
  const r = fg.r * alpha + bg.r * (1 - alpha);
  const g = fg.g * alpha + bg.g * (1 - alpha);
  const b = fg.b * alpha + bg.b * (1 - alpha);
  return `#${hexPart(r)}${hexPart(g)}${hexPart(b)}`;
}

function resolvePalette(theme) {
  const raw = (token) => {
    try {
      const value =
        theme && typeof theme.Resolve === "function" ? theme.Resolve(token) : "";
      return typeof value === "string" && value.length > 0 ? value : "";
    } catch {
      return "";
    }
  };
  let key = "default";
  try {
    const info = theme && typeof theme.Current === "function" ? theme.Current() : null;
    const dark =
      theme && typeof theme.IsDark === "function" ? (theme.IsDark() ? "dark" : "light") : "";
    key = `${info && info.id ? info.id : ""}:${dark}`;
  } catch {
    key = "default";
  }
  const surface = compositeColor(raw("surface-1") || raw("bg-base") || "#151515ff", "#000000ff");
  const resolve = (token) => compositeColor(raw(token), surface);
  return {
    key,
    accent: resolve("accent"),
    accentText: resolve("text-interactive"),
    warning: resolve("status-warning"),
    faint: resolve("text-faint"),
    border: resolve("border-weak"),
    background: surface,
  };
}

function graphModel(state, now) {
  const result = state.consoleModels();
  const data = result?.state === "ok" ? result.data : undefined;
  const activity = data?.activity;
  const plan = data?.plan ?? state.plan();
  const dataResult = usage.dataOf(state.result());
  const reset =
    dataResult?.windows.monthly.resetsAt ??
    (activity ? Date.parse(activity.startsAt) + 30 * DAY_MS : now);
  const percent = dataResult?.windows.monthly.percent;
  const graph =
    activity && percent !== undefined
      ? buildProjection(activity, percent, reset, now)
      : undefined;
  return { data, activity, plan, reset, percent, graph };
}

// The host SVG image renderer draws vector geometry but not `<text>` elements.
// Axis labels, dates and callouts are native `ui.text` nodes around the plot;
// the SVG carries only lines, areas, dashed guides and markers.
function buildGraphSvg(graph, palette) {
  const ticks = [0, graph.maximum / 2, graph.maximum];
  const parts = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW_W}" height="${VIEW_H}" viewBox="${VIEW_X} ${VIEW_Y} ${VIEW_W} ${VIEW_H}">`,
  );
  parts.push(
    `<defs><linearGradient id="oc-go-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${palette.accent}" stop-opacity="0.14"/><stop offset="1" stop-color="${palette.accent}" stop-opacity="0"/></linearGradient></defs>`,
  );

  for (const tick of ticks) {
    const y = round(graph.y(tick));
    parts.push(
      `<line x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${y}" y2="${y}" stroke="${palette.border}" stroke-width="1"/>`,
    );
  }

  const limitY = round(graph.y(100));
  parts.push(
    `<line x1="${LEFT}" x2="${WIDTH - RIGHT}" y1="${limitY}" y2="${limitY}" stroke="${palette.faint}" stroke-width="1" stroke-dasharray="4 4"/>`,
  );

  parts.push(`<path d="${graph.areaPath}" fill="url(#oc-go-area)"/>`);
  parts.push(
    `<path d="${graph.usagePath}" fill="none" stroke="${palette.accent}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`,
  );
  if (graph.forecastPath) {
    parts.push(
      `<path d="${graph.forecastPath}" fill="none" stroke="${palette.warning}" stroke-width="1.5" stroke-dasharray="4 4"/>`,
    );
  }

  if (graph.runsOutX !== undefined) {
    const x = round(graph.runsOutX);
    parts.push(
      `<line x1="${x}" x2="${x}" y1="${limitY}" y2="${HEIGHT - BOTTOM}" stroke="${palette.warning}" stroke-width="1" stroke-dasharray="2 4" opacity="0.45"/>`,
    );
    parts.push(
      `<circle cx="${x}" cy="${limitY}" r="4" fill="${palette.background}" stroke="${palette.warning}" stroke-width="2"/>`,
    );
  }

  parts.push(
    `<circle cx="${round(graph.currentX)}" cy="${round(graph.currentY)}" r="3.5" fill="${palette.accent}" stroke="${palette.background}" stroke-width="1.5"/>`,
  );
  if (graph.forecastY !== undefined) {
    parts.push(
      `<circle cx="${round(graph.forecastX)}" cy="${round(graph.forecastY)}" r="3" fill="${palette.warning}"/>`,
    );
  }

  parts.push("</svg>");
  return parts.join("");
}

/**
 * @param {{ ui: any, Images?: any, images?: any, Theme?: any, theme?: any, components?: any, redraw?: () => void }} env
 */
function createUsageGraph(env) {
  const ui = env.ui;
  const images = env.Images || env.images;
  const theme = env.Theme || env.theme;
  const components = env.components || createComponents(ui);
  const redraw = typeof env.redraw === "function" ? env.redraw : () => {};
  let current = null;
  /** @type {{ day: number, width: number, height: number, domain: string } | null} */
  let hover = null;

  function plotDomain(graph) {
    return graph ? `${graph.start}:${graph.end}:${graph.maximum}` : "";
  }

  function releaseCurrent() {
    if (current && images && typeof images.Release === "function") {
      try {
        images.Release(current.id);
      } catch {
        // Already released by the host.
      }
    }
    current = null;
  }

  function prepare(state, now) {
    const clock = typeof now === "number" && Number.isFinite(now) ? now : Date.now();
    const projectionNow = Math.floor(clock / PROJECTION_BUCKET_MS) * PROJECTION_BUCKET_MS;
    const model = graphModel(state, projectionNow);
    const palette = resolvePalette(theme);
    const domain = plotDomain(model.graph);
    if (hover && (!model.graph || hover.domain !== domain)) hover = null;
    const hoverKey = hover
      ? `${hover.domain}|${hover.day}|${hover.width}|${hover.height}`
      : "";
    const renderKey = model.graph
      ? `${palette.key}:${model.graph.usagePath}:${model.graph.forecastPath || ""}:${
          model.graph.percent
        }:${model.graph.maximum}:${model.graph.runsOut ?? ""}`
      : `none:${palette.key}`;
    if (!model.graph) {
      releaseCurrent();
      return {
        ...model,
        palette,
        imageId: null,
        imageStatus: null,
        svgKey: null,
        renderKey,
        hoverKey,
      };
    }
    const svg = buildGraphSvg(model.graph, palette);
    const key = `${palette.key}\u0000${svg}`;
    if (!current || current.key !== key) {
      releaseCurrent();
      const id =
        images && typeof images.FromSvg === "function" ? images.FromSvg(svg) : null;
      current = id ? { svg, id, key } : null;
    }
    let status = null;
    if (current && images && typeof images.State === "function") {
      try {
        const st = images.State(current.id);
        status = st ? st.status : null;
      } catch {
        status = null;
      }
    }
    return {
      ...model,
      palette,
      imageId: current ? current.id : null,
      imageStatus: status,
      svgKey: key,
      renderKey,
      hoverKey,
    };
  }

  function updateHover(graph, event) {
    if (!graph || !event || event.inside === false) return;
    if (typeof event.nx !== "number" || !Number.isFinite(event.nx)) return;
    const info = graphHover(graph, event.nx);
    const width = typeof event.width === "number" && Number.isFinite(event.width) ? event.width : 0;
    const height =
      typeof event.height === "number" && Number.isFinite(event.height) ? event.height : 0;
    if (width <= 0 || height <= 0) return;
    const domain = plotDomain(graph);
    if (
      hover &&
      hover.day === info.day &&
      hover.width === width &&
      hover.height === height &&
      hover.domain === domain
    ) {
      return;
    }
    hover = { day: info.day, width, height, domain };
    redraw();
  }

  function clearHover() {
    if (!hover) return;
    hover = null;
    redraw();
  }

  function hoverTooltip(graph, info, left, visible) {
    const color = info.isForecast ? "status-warning" : "accent";
    const label = info.isForecast ? "Forecast" : "Usage";
    const rows = [
      ui.text(visible ? `${info.dateText} · ${label}` : "", {
        key: "usage-graph-tooltip-title",
        size: 11,
        lineHeight: 14,
        color: "text-muted",
        noWrap: true,
      }),
      ui.row(
        {
          key: "usage-graph-tooltip-value-row",
          w: "full",
          gap: 8,
          align: "center",
          justify: "between",
        },
        [
          ui.row(
            { key: "usage-graph-tooltip-label-row", gap: 6, align: "center", shrink: true, minW: 0 },
            [
              ui.box({
                key: "usage-graph-tooltip-dot",
                w: 8,
                h: 8,
                radius: 4,
                fill: color,
                shrink: false,
              }),
              ui.text(visible ? label : "", {
                key: "usage-graph-tooltip-label",
                size: 12,
                lineHeight: 16,
                color: "text-base",
                noWrap: true,
              }),
            ],
          ),
          ui.text(visible ? usage.formatPercent(info.value) : "", {
            key: "usage-graph-tooltip-value",
            size: 12,
            weight: "semibold",
            lineHeight: 16,
            color: "text-strong",
            tabular: true,
            noWrap: true,
          }),
        ],
      ),
    ];
    if (graph.perDay !== undefined) {
      rows.push(
        ui.row(
          {
            key: "usage-graph-tooltip-average-row",
            w: "full",
            gap: 8,
            align: "center",
            justify: "between",
          },
          [
            ui.text(visible ? "Daily average" : "", {
              key: "usage-graph-tooltip-average-label",
              size: 11,
              lineHeight: 14,
              color: "text-muted",
              noWrap: true,
            }),
            ui.text(visible ? `+${usage.formatPercent1(graph.perDay)}` : "", {
              key: "usage-graph-tooltip-average-value",
              size: 11,
              lineHeight: 14,
              color: "text-muted",
              tabular: true,
              noWrap: true,
            }),
          ],
        ),
      );
    }
    return ui.col(
      {
        key: "usage-graph-tooltip",
        w: TOOLTIP_WIDTH,
        px: 10,
        py: 8,
        gap: 4,
        radius: 6,
        fill: "surface-2",
        border: "border-weak",
        borderWidth: 0.5,
        shadow: "floating",
        opacity: visible ? 1 : 0,
        pin: { left, top: 6 },
      },
      rows,
    );
  }

  function hoverOverlays(graph, state) {
    if (!graph) return [];
    const active = Boolean(
      state &&
        state.domain === plotDomain(graph) &&
        state.width > 0 &&
        state.height > 0,
    );
    const width = active ? state.width : 1;
    const height = active ? state.height : 1;
    const info = hoverInfoAt(graph, active ? state.day : 0);
    const toX = (svgX) => ((svgX - VIEW_X) / VIEW_W) * width;
    const toY = (svgY) => ((svgY - VIEW_Y) / VIEW_H) * height;
    const x = toX(graph.x(info.day));
    const y = toY(graph.y(info.value));
    const plotTop = Math.max(0, toY(TOP));
    const plotBottom = Math.min(height, toY(HEIGHT - BOTTOM));
    const color = info.isForecast ? "status-warning" : "accent";

    let tooltipLeft = x - TOOLTIP_WIDTH - 12;
    if (tooltipLeft < 4) tooltipLeft = x + 12;
    tooltipLeft = Math.max(4, Math.min(width - TOOLTIP_WIDTH - 4, tooltipLeft));

    // Keep all overlay nodes mounted in the plot box for the graph's lifetime.
    // Inserting the first overlay sibling makes the host rebuild the GPU
    // surface for a frame or two, which shows up as a flash while hovering.
    return [
      ui.box({
        key: "usage-graph-crosshair",
        w: 1,
        h: Math.max(1, plotBottom - plotTop),
        fill: "border-strong",
        opacity: active ? 0.7 : 0,
        shrink: false,
        pin: { left: x - 0.5, top: plotTop },
      }),
      ui.box({
        key: "usage-graph-hover-dot",
        w: 10,
        h: 10,
        radius: 5,
        fill: color,
        border: "surface-1",
        borderWidth: 2,
        opacity: active ? 1 : 0,
        shrink: false,
        pin: { left: x - 5, top: y - 5 },
      }),
      hoverTooltip(graph, info, tooltipLeft, active),
    ];
  }

  function graphSurface(graph, prep, plan) {
    return ui.surface({
      key: "usage-graph-image",
      image: prep.imageId,
      w: "full",
      h: "full",
      fit: "fill",
      placeholder: "surface-1",
      cursor: "crosshair",
      label: `${usage.goPlanName(plan)} monthly usage and forecast`,
      onPointerMove: (event) => updateHover(graph, event),
    });
  }

  function surfaceVersion(prep, plan) {
    const imageKey =
      prep.imageId && typeof prep.imageId === "object"
        ? JSON.stringify(prep.imageId)
        : String(prep.imageId || "");
    return `${prep.svgKey || ""}:${imageKey}:${usage.goPlanName(plan)}`;
  }

  function render(_view, state, prepared, now) {
    const nowMs = typeof now === "number" ? now : Date.now();
    const prep = prepared || prepare(state, nowMs);
    const graph = prep.graph;
    const plan = prep.plan;

    const headerChildren = [
      ui.col({ key: "usage-graph-title-wrap", gap: 3, shrink: true, minW: 0, grow: 1 }, [
        ui.text("Usage projection", {
          key: "usage-graph-title",
          size: 15,
          weight: "semibold",
          lineHeight: 20,
          color: "text-strong",
        }),
        ui.text(`${usage.goPlanName(plan)} · current Go month`, {
          key: "usage-graph-subtitle",
          size: 12,
          lineHeight: 16,
          color: "text-muted",
          wrap: true,
        }),
      ]),
    ];

    if (graph) {
      headerChildren.push(
        ui.col({ key: "usage-graph-figure", gap: 2, align: "end", shrink: false }, [
          ui.text(usage.formatPercent1(graph.percent), {
            key: "usage-graph-percent",
            size: 20,
            weight: "semibold",
            lineHeight: 24,
            color: "text-strong",
            tabular: true,
            noWrap: true,
          }),
          ui.text("of monthly allowance", {
            key: "usage-graph-percent-label",
            size: 11,
            lineHeight: 14,
            color: "text-muted",
            noWrap: true,
          }),
        ]),
      );
    } else {
      headerChildren.push(
        ui.text("Projection unavailable", {
          key: "usage-graph-unavailable",
          size: 11,
          lineHeight: 14,
          color: "text-muted",
          noWrap: true,
          shrink: false,
        }),
      );
    }

    const children = [
      ui.row(
        {
          key: "usage-graph-header",
          w: "full",
          px: 16,
          pt: 16,
          pb: 8,
          gap: 16,
          align: "start",
          justify: "between",
        },
        headerChildren,
      ),
    ];

    if (!graph) {
      children.push(ui.divider({ key: "usage-graph-empty-divider" }));
      children.push(
        ui.col({ key: "usage-graph-empty", w: "full", px: 16, py: 16 }, [
          ui.text(
            "Console activity or the server monthly meter isn't available, so there is no projection to draw.",
            {
              size: 12,
              lineHeight: 16,
              color: "text-muted",
              wrap: true,
            },
          ),
        ]),
      );
      return components.cardFrame("usage-graph-card", children);
    }

    const meta = [
      ui.text(`Renews ${dateLabel(graph.end)}`, {
        key: "usage-graph-renew",
        size: 11,
        lineHeight: 15,
        color: "text-muted",
        noWrap: true,
      }),
      ui.text("Monthly limit 100%", {
        key: "usage-graph-limit-label",
        size: 11,
        lineHeight: 15,
        color: "text-faint",
        noWrap: true,
      }),
    ];
    if (graph.runsOut) {
      meta.push(
        ui.text(`On pace to hit the limit ${dateLabel(graph.runsOut)}`, {
          key: "usage-graph-runs-out",
          size: 11,
          lineHeight: 15,
          color: "status-warning",
          noWrap: true,
        }),
      );
    } else if (graph.forecast !== undefined) {
      meta.push(
        ui.text(`On pace for ${usage.formatPercent1(graph.forecast)}`, {
          key: "usage-graph-forecast",
          size: 11,
          lineHeight: 15,
          color: "text-muted",
          noWrap: true,
        }),
      );
    }
    children.push(
      ui.row(
        {
          key: "usage-graph-meta",
          w: "full",
          px: 16,
          pb: 10,
          gap: 12,
          wrap: true,
          align: "center",
        },
        meta,
      ),
    );

    if (prep.imageId && prep.imageStatus !== "failed") {
      const tickStyle = {
        size: 10,
        lineHeight: 12,
        color: "text-faint",
        tabular: true,
        noWrap: true,
      };
      const tickText = (key, value) =>
        ui.text(value, {
          key,
          ...tickStyle,
        });

      const yAxis = ui.col(
        {
          key: "usage-graph-y-axis",
          w: 34,
          shrink: false,
          align: "end",
          justify: "between",
        },
        [
          tickText("usage-graph-y-max", `${Math.round(graph.maximum)}%`),
          tickText("usage-graph-y-mid", `${Math.round(graph.maximum / 2)}%`),
          tickText("usage-graph-y-zero", "0%"),
        ],
      );

      const xAxis = ui.row(
        {
          key: "usage-graph-x-axis",
          w: "full",
          pl: 44,
          pr: 4,
          justify: "between",
          align: "center",
        },
        [
          tickText("usage-graph-x-start", dateLabel(graph.start)),
          tickText(
            "usage-graph-x-mid",
            dateLabel(graph.start + (graph.end - graph.start) / 2),
          ),
          tickText("usage-graph-x-end", dateLabel(graph.end)),
        ],
      );

      children.push(
        ui.col({ key: "usage-graph-frame", w: "full", px: 16, pb: 6, gap: 4 }, [
          ui.row(
            {
              key: "usage-graph-plot-row",
              w: "full",
              gap: 6,
              align: "stretch",
            },
            [
              yAxis,
              ui.box(
                {
                  key: "usage-graph-plot-col",
                  grow: 1,
                  shrink: true,
                  minW: 0,
                },
                [
                  ui.box(
                    {
                      key: "usage-graph-aspect",
                      w: "full",
                      aspect: PLOT_ASPECT,
                      shrink: false,
                      onHover: (event) => {
                        if (event && event.entered === false) clearHover();
                      },
                    },
                    [
                      _view && typeof _view.Memo === "function"
                        ? _view.Memo("usage-graph-surface", surfaceVersion(prep, plan), () =>
                            graphSurface(graph, prep, plan),
                          )
                        : graphSurface(graph, prep, plan),
                      ...hoverOverlays(graph, hover),
                    ],
                  ),
                ],
              ),
            ],
          ),
          xAxis,
        ]),
      );
    } else {
      children.push(
        ui.col({ key: "usage-graph-image-fallback", w: "full", px: 16, py: 24, align: "center" }, [
          ui.text("Projection unavailable", {
            size: 12,
            lineHeight: 16,
            color: "text-muted",
          }),
        ]),
      );
    }

    const footerLeft = ui.text(
      graph.perDay !== undefined
        ? `Averaging ${usage.formatPercent1(graph.perDay)} a day`
        : "Not enough elapsed time for a daily average",
      {
        key: "usage-graph-average",
        size: 11,
        lineHeight: 15,
        color: "text-faint",
        wrap: true,
        shrink: true,
        minW: 0,
        grow: 1,
      },
    );
    const legend = ui.row(
      { key: "usage-graph-legend", gap: 10, wrap: true, align: "center", shrink: false },
      [
        ui.text("Usage", {
          key: "usage-graph-legend-usage",
          size: 11,
          lineHeight: 15,
          color: "text-interactive",
        }),
        ui.text("Forecast", {
          key: "usage-graph-legend-forecast",
          size: 11,
          lineHeight: 15,
          color: "status-warning",
        }),
        ui.text("Monthly limit", {
          key: "usage-graph-legend-limit",
          size: 11,
          lineHeight: 15,
          color: "text-faint",
        }),
      ],
    );

    children.push(ui.divider({ key: "usage-graph-footer-divider" }));
    children.push(
      ui.row(
        {
          key: "usage-graph-footer",
          w: "full",
          px: 16,
          py: 12,
          gap: 12,
          wrap: true,
          align: "center",
          justify: "between",
        },
        [footerLeft, legend],
      ),
    );

    return components.cardFrame("usage-graph-card", children);
  }

  return {
    prepare,
    render,
    dispose: releaseCurrent,
  };
}

module.exports = {
  dateLabel,
  fullDateLabel,
  graphHover,
  graphModel,
  resolvePalette,
  buildGraphSvg,
  createUsageGraph,
  PLOT_ASPECT,
};
