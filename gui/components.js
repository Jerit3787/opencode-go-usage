// Shared native UI building blocks for the composer card and Settings page.

const usage = require("./usage");

/**
 * @param {any} ui
 * @param {any} [system]
 */
function createComponents(ui, system) {
  function utcOffsetAt(ms) {
    if (system && typeof system.UtcOffset === "function") {
      try {
        const value = system.UtcOffset(ms);
        if (typeof value === "number" && Number.isFinite(value)) return value;
      } catch {
        // Fall back to local Date getters.
      }
    }
    return undefined;
  }

  function timeOptions(ms, kind) {
    /** @type {Record<string, any>} */
    const options = kind ? { kind } : {};
    if (system && typeof system.UtcOffset === "function") {
      options.utcOffset = utcOffsetAt;
    }
    return options;
  }

  function cardFrame(key, children, extra) {
    return ui.frame(
      {
        key,
        w: "full",
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 0.5,
        radius: 8,
        direction: "col",
        clip: true,
        ...(extra || {}),
      },
      children,
    );
  }

  function clampTrackHeight(height) {
    return Math.max(2, Math.min(32, Math.round(height)));
  }

  function progressTone(tone) {
    switch (tone) {
      case "warning":
        return "warning";
      case "danger":
        return "danger";
      case "success":
        return "success";
      case "neutral":
        return "neutral";
      case "accent":
        return "accent";
      default:
        return undefined;
    }
  }

  function track(percent, color, opts = {}) {
    const height = typeof opts.height === "number" ? opts.height : 4;
    const value = usage.clampPercent(percent);
    const tone = typeof opts.tone === "string" ? progressTone(opts.tone) || "accent" : undefined;
    if (tone && typeof ui.progressBar === "function") {
      return ui.progressBar({
        key: opts.key || "usage-track",
        w: "full",
        value,
        max: 100,
        tone,
        height: clampTrackHeight(height),
        ...(opts.label ? { label: opts.label } : {}),
      });
    }
    // Per-model breakdown bars keep their own colors, so they still use the
    // two-segment track when no semantic tone is given.
    const fraction = value / 100;
    const children = [];
    if (fraction > 0) {
      children.push(
        ui.box({
          key: "fill",
          h: height,
          grow: Math.min(1, fraction),
          fill: color,
        }),
      );
    }
    if (fraction < 1) {
      children.push(ui.spacer({ key: "rest", grow: Math.max(0.0001, 1 - fraction) }));
    }
    return ui.row(
      {
        key: opts.key || "usage-track",
        w: "full",
        h: height,
        radius: height / 2,
        fill: "surface-3",
        clip: true,
      },
      children,
    );
  }

  function meterRow(opts) {
    const { kind, label, window: win, now, large, key } = opts;
    const tone = usage.usageTone(win.percent, win.limited);
    const height = large ? 6 : 4;
    const children = [
      ui.row(
        {
          key: `${key}-head`,
          w: "full",
          gap: 8,
          align: "center",
          justify: "between",
        },
        [
          ui.text(label, {
            key: `${key}-label`,
            size: large ? 13 : 12,
            weight: "medium",
            lineHeight: large ? 18 : 16,
            color: "text-base",
            noWrap: true,
            truncate: true,
            shrink: true,
            minW: 0,
          }),
          ui.row(
            {
              key: `${key}-values`,
              gap: 8,
              align: "center",
              shrink: false,
            },
            [
              ui.text(usage.formatReset(win.resetsAt, now, timeOptions(win.resetsAt, kind)), {
                key: `${key}-reset`,
                size: large ? 12 : 11,
                lineHeight: large ? 16 : 14,
                color: "text-muted",
                noWrap: true,
              }),
              ui.text(usage.formatPercent(win.percent), {
                key: `${key}-percent`,
                size: large ? 13 : 12,
                weight: "semibold",
                lineHeight: large ? 18 : 16,
                color: usage.usageColor(tone),
                tabular: true,
                noWrap: true,
              }),
            ],
          ),
        ],
      ),
    ];
    if (win.limited) {
      children.push(
        ui.text("Limit reached", {
          key: `${key}-limited`,
          size: 11,
          weight: "medium",
          lineHeight: 14,
          color: "status-danger",
        }),
      );
    }
    children.push(
      track(win.percent, null, {
        key: `${key}-track`,
        height,
        tone,
        label: label,
      }),
    );
    return ui.col({ key, w: "full", gap: 6 }, children);
  }

  function inlineNotice(copy, run) {
    const children = [
      ui.text(copy.title, {
        key: "usage-notice-text",
        size: 11,
        weight: "medium",
        lineHeight: 15,
        color: "status-warning",
        wrap: true,
        grow: 1,
        minW: 0,
      }),
    ];
    if (copy.action !== "none") {
      children.push(
        ui.button({
          key: "usage-notice-action",
          text: usage.actionLabel(copy.action),
          variant: "ghost",
          size: "small",
          onPress: () => run(copy.action),
        }),
      );
    }
    return ui.row(
      {
        key: "usage-notice",
        w: "full",
        px: 10,
        py: 8,
        gap: 8,
        align: "center",
        justify: "between",
        wrap: true,
        radius: 6,
        fill: "status-warning-bg",
        border: "border-weak",
        borderWidth: 0.5,
      },
      children,
    );
  }

  function statusBlock(copy, run, loading) {
    if (loading) {
      return ui.row(
        { key: "usage-status-loading", w: "full", center: true, py: 12 },
        [ui.loader({ key: "usage-status-loader", size: 16 })],
      );
    }
    const children = [
      ui.text(copy.title, {
        key: "usage-status-title",
        size: 13,
        weight: "semibold",
        lineHeight: 18,
        color: "text-strong",
        wrap: true,
      }),
      ui.text(copy.body, {
        key: "usage-status-body",
        size: 12,
        lineHeight: 17,
        color: "text-muted",
        wrap: true,
      }),
    ];
    if (copy.action !== "none") {
      children.push(
        ui.row({ key: "usage-status-action-row", w: "full", pt: 2 }, [
          ui.button({
            key: "usage-status-action",
            text: usage.actionLabel(copy.action),
            variant: "neutral",
            size: "normal",
            onPress: () => run(copy.action),
          }),
        ]),
      );
    }
    return ui.col({ key: "usage-status", w: "full", gap: 8, px: 4, py: 4 }, children);
  }

  return {
    cardFrame,
    track,
    meterRow,
    inlineNotice,
    statusBlock,
    timeOptions,
  };
}

module.exports = { createComponents };
