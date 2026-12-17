// Composer pill popover card: the three Go meters, stale notice and See all.

const {
  USAGE_TITLE,
  dataOf,
  formatUpdated,
  goPlanName,
  noticeFor,
  statusCopy,
  windowLabel,
} = require("./usage");
const { createComponents } = require("./components");

/**
 * @param {{
 *   ui: any,
 *   state: any,
 *   Popover?: any,
 *   Layout?: any,
 *   components?: any,
 *   kickRefresh?: () => void,
 *   versionOf?: () => string | number,
 * }} env
 */
function createUsageCard(env) {
  const ui = env.ui;
  const state = env.state;
  const Popover = env.Popover;
  const Layout = env.Layout;
  const components = env.components || createComponents(ui);
  const kickRefresh = typeof env.kickRefresh === "function" ? env.kickRefresh : () => {};
  const versionOf =
    typeof env.versionOf === "function" ? env.versionOf : () => state.version?.() ?? 0;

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

  function meter(key, kind, large) {
    const data = dataOf(state.result());
    if (!data) return null;
    return components.meterRow({
      key,
      kind,
      label: windowLabel(kind),
      window: data.windows[kind],
      now: Date.now(),
      large,
    });
  }

  function renderCard() {
    const result = state.result();
    const data = dataOf(result);
    const children = [
      ui.text(`${USAGE_TITLE} · ${goPlanName(state.plan())}`, {
        key: "usage-card-title",
        size: 12,
        weight: "medium",
        lineHeight: 16,
        color: "text-muted",
        wrap: true,
      }),
    ];

    if (!data) {
      const copy = statusCopy(result);
      children.push(
        components.statusBlock(
          copy,
          (action) => runAction(action),
          state.initialLoading(),
        ),
      );
      return ui.col({ key: "usage-card", w: "full", gap: 8, px: 8, pt: 4, pb: 8 }, children);
    }

    const notice = noticeFor(result);
    if (notice) {
      children.push(components.inlineNotice(notice, (action) => runAction(action)));
    }

    const now = Date.now();
    children.push(
      ui.col({ key: "usage-card-meters", w: "full", gap: 12 }, [
        meter("usage-card-rolling", "rolling", false),
        meter("usage-card-weekly", "weekly", false),
        meter("usage-card-monthly", "monthly", false),
      ]),
    );

    const updated = `${formatUpdated(
      data.updatedAt,
      now,
      components.timeOptions(data.updatedAt),
    )}${data.stale ? " · stale" : ""}`;
    children.push(
      ui.row(
        {
          key: "usage-card-footer",
          w: "full",
          gap: 12,
          align: "center",
          justify: "between",
        },
        [
          ui.text(updated, {
            key: "usage-card-updated",
            size: 11,
            lineHeight: 14,
            color: "text-faint",
            noWrap: true,
            truncate: true,
            shrink: true,
            minW: 0,
          }),
          ui.button({
            key: "usage-see-all",
            text: "See all →",
            variant: "ghost",
            size: "small",
            shrink: false,
            onPress: () => {
              if (Popover && typeof Popover.Close === "function") Popover.Close();
              if (Layout && typeof Layout.OpenSettings === "function") {
                Layout.OpenSettings("opencode-go-usage");
              } else {
                state.openSettings();
              }
            },
          }),
        ],
      ),
    );

    return ui.col({ key: "usage-card", w: "full", gap: 12, px: 8, pt: 4, pb: 8 }, children);
  }

  function renderMenu(view, props) {
    kickRefresh();
    const sessionId = props && typeof props.sessionId === "string" ? props.sessionId : "";
    const version = `${versionOf()}:${state.plan()}:${state.server()}:${sessionId}`;
    return view.Memo(`usage-menu-${sessionId || "session"}`, version, () => renderCard());
  }

  return { renderMenu, renderCard };
}

module.exports = { createUsageCard };
