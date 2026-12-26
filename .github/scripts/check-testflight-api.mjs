import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";

const api = "https://api.geek-poc.asari194617.com";

async function request(path, fetcher) {
  try {
    const response = await fetcher(api + path, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
      cache: "no-store",
    });
    if (response.status === 200) return await response.json();
  } catch {
    // Do not print external response bodies in workflow logs.
  }
  return null;
}

function includesApp(ids, app) {
  return Array.isArray(ids) && ids.includes(app);
}

function associated(association, app) {
  const details = association?.applinks?.details;
  return (
    includesApp(association?.webcredentials?.apps, app) &&
    Array.isArray(details) &&
    details.some(
      (detail) =>
        includesApp(detail?.appIDs, app) &&
        Array.isArray(detail.components) &&
        detail.components.some((component) => component?.["/"] === "/auth/verify"),
    )
  );
}

export async function waitForApi(required, app, { fetcher = fetch, wait = sleep } = {}) {
  if (
    !Array.isArray(required) ||
    !required.length ||
    !required.every((name) => typeof name === "string" && /^[a-z0-9-]+$/.test(name))
  ) {
    throw new Error("Invalid mobile/api-requirements.json for this build.");
  }

  for (let attempt = 1; attempt <= 25; attempt++) {
    const [health, association, contract] = await Promise.all([
      request("/healthz", fetcher),
      request("/.well-known/apple-app-site-association", fetcher),
      request("/v1/capabilities", fetcher),
    ]);

    let reason;
    if (health?.status !== "ok") reason = "Production API is not ready.";
    else if (!associated(association, app)) reason = "iOS association is unavailable or invalid.";
    else if (!Array.isArray(contract?.capabilities)) reason = "Cannot verify /v1/capabilities.";
    else {
      const missing = required.filter((name) => !contract.capabilities.includes(name));
      if (!missing.length) return;
      reason = `Missing production API capabilities: ${missing.join(", ")}.`;
    }

    if (attempt === 25) throw new Error(reason);
    await wait(15_000);
  }
}

if (import.meta.main) {
  try {
    const required = JSON.parse(await readFile(process.argv[2], "utf8"));
    await waitForApi(required, `${process.env.APPLE_TEAM_ID}.com.asari194617.geekpoc`);
  } catch (error) {
    const reason = error instanceof SyntaxError ? "Invalid mobile/api-requirements.json." : error.message;
    console.error(`::error::${reason}`);
    process.exitCode = 1;
  }
}
