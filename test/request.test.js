import { expect, it, vi } from "vitest"
import requestLib from "../gui/request.js"

const { requestUsage, USAGE_URL, USER_AGENT, TIMEOUT_S } = requestLib

const okBody = {
  usage: {
    rolling: { status: "ok", percent: 27, resetsAt: "2026-11-02T18:40:00.000Z" },
    weekly: { status: "ok", percent: 10, resetsAt: "2026-11-08T18:00:00.000Z" },
    monthly: { status: "ok", percent: 78, resetsAt: "2026-11-22T04:08:19.000Z" },
  },
}

function response({ status = 200, json, text = "", headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    text,
    json,
  }
}

it("returns parsed data and sends the required headers", async () => {
  const fetchAsync = vi.fn(async (request) => {
    expect(request.url).toBe(USAGE_URL)
    expect(request.headers["User-Agent"]).toBe(USER_AGENT)
    expect(request.headers.Authorization).toBe("Bearer oc_sk_secret")
    expect(request.headers.Accept).toBe("application/json")
    expect(request.timeout).toBe(TIMEOUT_S)
    return response({ json: okBody })
  })
  const result = await requestUsage("oc_sk_secret", { FetchAsync: fetchAsync })
  expect(result.state).toBe("ok")
  expect(JSON.stringify(result)).not.toContain("oc_sk_secret")
})

it("maps 401 to rejected and plain 403 to no-plan", async () => {
  expect(
    (
      await requestUsage("oc_sk_secret", {
        FetchAsync: async () => response({ status: 401, text: "{}" }),
      })
    ).state,
  ).toBe("rejected")
  expect(
    (
      await requestUsage("oc_sk_secret", {
        FetchAsync: async () => response({ status: 403, text: '{"error":"no plan"}' }),
      })
    ).state,
  ).toBe("no-plan")
})

it("maps a Cloudflare 403 to a network error", async () => {
  const result = await requestUsage("oc_sk_secret", {
    FetchAsync: async () =>
      response({ status: 403, text: "<html>cloudflare error 1010</html>" }),
  })
  expect(result.state).toBe("error")

  const html = await requestUsage("oc_sk_secret", {
    FetchAsync: async () =>
      response({
        status: 403,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
  })
  expect(html.state).toBe("error")
})

it("maps network failures and bad JSON to errors without the key", async () => {
  const offline = await requestUsage("oc_sk_secret", {
    FetchAsync: async () => {
      throw new Error("offline")
    },
  })
  expect(offline.state).toBe("error")
  expect(JSON.stringify(offline)).not.toContain("oc_sk_secret")
  const bad = await requestUsage("oc_sk_secret", {
    FetchAsync: async () => response({ status: 200, text: "not json" }),
  })
  expect(bad.state).toBe("error")
})
