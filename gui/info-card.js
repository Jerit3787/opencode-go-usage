// "How this is calculated" info card ported from `src/info-card.tsx`.

const usage = require("./usage");
const { createComponents } = require("./components");

const INFO_ROWS = [
  {
    key: "monthly",
    label: "Monthly",
    body: "Each model's Console cost ÷ that model's monthly limit. Each model has its own limit; there is no shared dollar pool. The first calendar day is prorated from the exact Go period start.",
  },
  {
    key: "rolling",
    label: "5-hour",
    body: "20% of the monthly limit. The window starts at the first request after reset.",
  },
  {
    key: "weekly",
    label: "Weekly",
    body: "50% of the monthly limit. The window is the UTC calendar week.",
  },
  {
    key: "peak",
    label: "Peak pricing",
    body: "2× on weekdays 01:00–04:00 and 06:00–10:00 UTC. The Console Activity table does not split it out.",
  },
  {
    key: "meter",
    label: "Server meter",
    body: "Authoritative and shown as a whole percentage. The model calculation prorates the first calendar day from the exact Go period start, so remaining differences should be within meter rounding.",
  },
  {
    key: "plan",
    label: "Plan",
    body: "Go, Go Plus, or Go Teams is detected from the latest Console billing invoice. Each plan has different per-model limits.",
  },
  {
    key: "source",
    label: "Source",
    body: "Console activity for the current Go monthly period, or the last 30 days when the reset is unknown. If the active server is remote and has no Console sign-in, the desktop's Console account is used. Otherwise the card falls back to local session stats.",
  },
];

/**
 * @param {{ ui: any, System?: any, system?: any, components?: any }} env
 */
function createInfoCard(env) {
  const ui = env.ui;
  const system = env.System || env.system;
  const components = env.components || createComponents(ui);

  function render() {
    const children = [
      ui.col({ key: "usage-info-header", w: "full", px: 16, pt: 16, pb: 10, gap: 3 }, [
        ui.text("How this is calculated", {
          key: "usage-info-title",
          size: 15,
          weight: "semibold",
          lineHeight: 20,
          color: "text-strong",
        }),
        ui.text("Method and data sources", {
          key: "usage-info-subtitle",
          size: 12,
          lineHeight: 16,
          color: "text-muted",
        }),
      ]),
    ];

    INFO_ROWS.forEach((row, index) => {
      children.push(ui.divider({ key: `usage-info-divider-${index}` }));
      children.push(
        ui.row(
          {
            key: `usage-info-row-${row.key}`,
            w: "full",
            px: 16,
            py: 14,
            gap: 12,
            align: "start",
          },
          [
            ui.text(row.label, {
              key: `usage-info-label-${row.key}`,
              w: 92,
              shrink: false,
              size: 12,
              weight: "medium",
              lineHeight: 17,
              color: "text-base",
              wrap: true,
            }),
            ui.text(row.body, {
              key: `usage-info-body-${row.key}`,
              grow: 1,
              shrink: true,
              minW: 0,
              size: 12,
              lineHeight: 17,
              color: "text-muted",
              wrap: true,
            }),
          ],
        ),
      );
    });

    children.push(ui.divider({ key: "usage-info-pricing-divider" }));
    children.push(
      ui.row(
        { key: "usage-info-footer", w: "full", px: 16, py: 12, align: "center" },
        [
          ui.row(
            {
              key: "usage-pricing-link",
              role: "link",
              label: "OpenCode Go pricing",
              px: 6,
              py: 4,
              ml: -6,
              radius: 4,
              hover: "surface-hover",
              align: "center",
              onPress: () => {
                if (system && typeof system.OpenExternal === "function") {
                  system.OpenExternal(usage.GO_PRICING_URL);
                }
              },
            },
            [
              ui.text("OpenCode Go pricing ↗", {
                key: "usage-pricing-link-text",
                size: 11,
                weight: "medium",
                lineHeight: 15,
                color: "text-interactive",
                noWrap: true,
              }),
            ],
          ),
        ],
      ),
    );

    return components.cardFrame("usage-info-card", children);
  }

  return { render };
}

module.exports = {
  INFO_ROWS,
  createInfoCard,
};
