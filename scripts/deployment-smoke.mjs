import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const api = process.env.TEST_API_URL || "http://127.0.0.1:3001";
let cookie;
async function call(path, body, method = body === undefined ? "GET" : "POST") {
  const res = await fetch(api + path, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  assert.ok(res.ok, method + " " + path + " returned " + res.status + " " + (res.ok ? "" : await res.text()));
  if (res.headers.has("set-cookie")) cookie = res.headers.get("set-cookie").split(";")[0];
  return res.status === 204 ? null : res.json();
}
async function wait(check, timeout = 180000) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    const result = await check();
    if (result) return result;
    await delay(350);
  }
  throw Error("Timed out waiting for " + check.toString());
}
if (process.env.TEST_ADMIN_PASSWORD) await call("/auth/login", {password: process.env.TEST_ADMIN_PASSWORD});
const created = await call("/api/projects", {
  name: "smoke-" + randomUUID().slice(0, 8),
  source: { type: "image", image: "nginx:stable-alpine" },
  containerPort: 80, healthCheckPath: "/",
});
const path = "/api/projects/" + created.project.id;
async function live(id) {
  return wait(async () => {
    const p = await call(path);
    if (p.latestDeployment?.status === "failed") throw Error(p.latestDeployment.failureReason);
    return p.liveDeployment?.id === id && p;
  });
}
try {
  let p = await live(created.deployment.id);
  assert.match(await (await fetch(p.url)).text(), /Welcome to nginx/);
  const logs = await call(path + "/logs");
  assert.ok(logs.log.length > 0);
  const release = await call(path + "/deployments", {});
  await live(release.id);
  const rollback = await call(path + "/rollback", { deploymentId: created.deployment.id });
  p = await live(rollback.id);
  assert.equal(p.liveDeployment.rollbackOf, created.deployment.id);
  await call(path + "/stop", {});
  await wait(async () => { try { return !(await fetch(p.url, {signal: AbortSignal.timeout(1000)})).ok; } catch { return true; } });
  await call(path + "/start", {});
  await wait(async () => { try { return (await fetch(p.url)).ok; } catch { return false; } });
  console.log("PASS: create, HTTP response, logs, redeploy, rollback, stop and start");
} finally {
  await call(path, undefined, "DELETE");
  await wait(async () => (await fetch(api + path, {headers: cookie ? {cookie} : {}})).status === 404);
}
