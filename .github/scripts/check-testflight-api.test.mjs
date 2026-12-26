import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { waitForApi } from "./check-testflight-api.mjs";

const required = JSON.parse(
  await readFile(new URL("../../mobile/api-requirements.json", import.meta.url), "utf8"),
);
const app = "TEAM.com.asari194617.geekpoc";
const association = {
  webcredentials: { apps: [app] },
  applinks: { details: [{ appIDs: [app], components: [{ "/": "/auth/verify" }] }] },
};

function production(getContract, { status = "ok", aasa = association } = {}) {
  let waits = 0;
  return {
    fetcher: async (url) => {
      switch (new URL(url).pathname) {
        case "/healthz":
          return Response.json({ status });
        case "/.well-known/apple-app-site-association":
          return Response.json(aasa);
        case "/v1/capabilities":
          return getContract(waits);
        default:
          throw new Error("Unexpected route");
      }
    },
    wait: async (delay) => {
      assert.equal(delay, 15_000);
      waits++;
    },
    get waits() {
      return waits;
    },
  };
}

test("a healthy API with a valid association still needs every required capability", async () => {
  const old = production(() => Response.json({ capabilities: required.slice(1) }));
  await assert.rejects(waitForApi(required, app, old), new RegExp(required[0]));
  assert.equal(old.waits, 24);
});

test("a compatible later release can appear during deployment", async () => {
  const rollout = production((attempt) =>
    attempt === 0
      ? new Response(null, { status: 404 })
      : Response.json({ capabilities: [...required, "extra-v2"] }),
  );
  await waitForApi(required, app, rollout);
  assert.equal(rollout.waits, 1);
});

test("unavailable, malformed and versionless API responses block uploads", async () => {
  for (const reply of [
    () => new Response(null, { status: 503 }),
    () => new Response("invalid json"),
    () => Response.json({ status: "ok" }),
  ]) {
    const unavailable = production(reply);
    await assert.rejects(waitForApi(required, app, unavailable), /Cannot verify/);
    assert.equal(unavailable.waits, 24);
  }
});

test("health and associated domains remain mandatory", async () => {
  const ready = () => Response.json({ capabilities: required });
  await assert.rejects(waitForApi(required, app, production(ready, { status: "down" })), /not ready/);
  await assert.rejects(waitForApi(required, app, production(ready, { aasa: {} })), /association/);
  await waitForApi(required, app, production(ready));
});

test("an empty or malformed build contract cannot disable the check", async () => {
  const server = production(() => Response.json({ capabilities: required }));
  for (const invalid of [[], null, [""]]) {
    await assert.rejects(waitForApi(invalid, app, server), /Invalid mobile/);
  }
  assert.equal(server.waits, 0);
});

test("the workflow entrypoint exits with an error on invalid JSON", () => {
  const script = fileURLToPath(new URL("./check-testflight-api.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "/dev/null"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /::error::Invalid mobile/);
});
