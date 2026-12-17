// Go usage request ported from `src/request.ts`. The legacy `fetch` call with
// AbortSignal became `Http.FetchAsync` from the host window services.

const { parseUsageResponse } = require("./usage");

const USAGE_URL = "https://opencode.ai/zen/go/v1/usage";
const USER_AGENT = "opencode-go-usage/0.1.0";
const TIMEOUT_S = 10;

/**
 * @param {string} key
 * @param {{ FetchAsync: (request: any) => Promise<any> }} http
 */
async function requestUsage(key, http) {
  try {
    const response = await http.FetchAsync({
      url: USAGE_URL,
      headers: {
        Authorization: `Bearer ${key}`,
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      timeout: TIMEOUT_S,
    });

    if (!response || typeof response !== "object") {
      return { state: "error", message: "OpenCode usage couldn't be reached." };
    }

    if (response.status === 401) {
      return { state: "rejected", message: "OpenCode Go rejected the stored key." };
    }

    if (response.status === 403) {
      const body = typeof response.text === "string" ? response.text : "";
      const headers =
        response.headers && typeof response.headers === "object" ? response.headers : {};
      const type =
        typeof headers["content-type"] === "string" ? headers["content-type"] : "";
      if (/cloudflare|1010/i.test(body) || type.toLowerCase().includes("text/html")) {
        return { state: "error", message: "OpenCode couldn't reach the usage service." };
      }
      return { state: "no-plan", message: "This key has no OpenCode Go allowance." };
    }

    if (!response.ok) {
      return {
        state: "error",
        message: `OpenCode usage returned HTTP ${response.status}.`,
      };
    }

    const data = parseUsageResponse(response.json, Date.now());
    if (!data) {
      return { state: "error", message: "OpenCode usage returned an unexpected response." };
    }

    return { state: "ok", data };
  } catch {
    return { state: "error", message: "OpenCode usage couldn't be reached." };
  }
}

module.exports = {
  USAGE_URL,
  USER_AGENT,
  TIMEOUT_S,
  requestUsage,
};
