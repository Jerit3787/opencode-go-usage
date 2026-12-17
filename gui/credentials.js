// Credential selection ported from `src/credentials.ts`. The legacy local
// `auth.json` reader was removed: the GUI window has no filesystem access and
// reads credentials through the OpenCode server's `/api/credential` endpoint.

function isRecord(value) {
  return typeof value === "object" && value !== null;
}

function selectGoCredential(entries) {
  if (!Array.isArray(entries)) return { kind: "none" };

  let consoleOnly;

  for (const entry of entries) {
    if (
      !isRecord(entry) ||
      entry.integrationID !== "opencode-go" ||
      entry.active !== true ||
      !isRecord(entry.value)
    ) {
      continue;
    }

    const credentialID = String(entry.id ?? "unknown");
    if (
      entry.value.type === "key" &&
      typeof entry.value.key === "string" &&
      entry.value.key.length > 0
    ) {
      return {
        kind: "key",
        key: entry.value.key,
        credentialID,
        source: "credential",
      };
    }

    if (consoleOnly === undefined) consoleOnly = credentialID;
  }

  if (consoleOnly) return { kind: "console-only", credentialID: consoleOnly };
  return { kind: "none" };
}

function selectConsoleCredential(entries) {
  if (!Array.isArray(entries)) return undefined;

  for (const entry of entries) {
    if (
      !isRecord(entry) ||
      entry.integrationID !== "opencode" ||
      entry.active !== true ||
      !isRecord(entry.value)
    ) {
      continue;
    }

    const value = entry.value;
    if (
      value.type !== "oauth" ||
      typeof value.access !== "string" ||
      value.access.length === 0
    ) {
      continue;
    }

    const metadata = isRecord(value.metadata) ? value.metadata : {};
    if (typeof metadata.orgID !== "string" || metadata.orgID.length === 0) continue;

    return {
      access: value.access,
      orgID: metadata.orgID,
      server:
        typeof metadata.server === "string" && metadata.server.length > 0
          ? metadata.server
          : "https://opencode.ai/console",
      orgName:
        typeof metadata.orgName === "string" && metadata.orgName.length > 0
          ? metadata.orgName
          : undefined,
      credentialID: String(entry.id ?? "unknown"),
    };
  }

  return undefined;
}

module.exports = {
  selectGoCredential,
  selectConsoleCredential,
};
