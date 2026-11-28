import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { setTimeout as delay } from "node:timers/promises";

const base = process.env.TEST_API_URL ?? "http://127.0.0.1:3001";
const compose = process.env.COMPOSE_PROJECT_NAME;
if (!compose) throw Error("Set COMPOSE_PROJECT_NAME to the disposable local stack to restart its executor");
let cookie;
async function api(path, method = "GET", body) {
  const response = await fetch(base + path,{method,headers:{"content-type":"application/json", ...(cookie ? {cookie} : {})},body:JSON.stringify(body)});
  assert.ok(response.ok,method+" "+path+" returned "+response.status);
  if (path === "/auth/login") cookie = response.headers.get("set-cookie")?.split(";")[0];
  return response.json();
}
async function until(query, timeout=180000) {
  const start=performance.now();
  while(performance.now()-start < timeout) {
    const result=await query();
    if(result) return result;
    await delay(80);
  }
  throw Error("Timed out waiting for "+query.toString());
}
if (process.env.TEST_ADMIN_PASSWORD) await api("/auth/login","POST",{password:process.env.TEST_ADMIN_PASSWORD});
const created = await api("/projects","POST",{name:process.env.BENCH_PROJECT_NAME || "bench-"+randomUUID().slice(0,8),source:{type:"image",image:"traefik/whoami:v1.11"},containerPort:80,healthCheckPath:"/"});
const path="/projects/"+created.project.id, url=created.project.url;
async function settled(id) {
  return until(async()=>{const d=await api("/deployments/"+id);return ["live","failed"].includes(d.status)&&d;});
}
const samples={};
let phase="idle", running=true;
async function read() {
  const r=await fetch(url,{signal:AbortSignal.timeout(3000)});
  const hostname=(await r.text()).match(/^Hostname: (.+)$/m)?.[1];
  if (!r.ok || !hostname) throw Error("Unexpected application response "+r.status);
  return hostname;
}
async function traffic() {
  while(running) {
    const p=phase;
    const s=samples[p]??={requests:0,errors:0,hosts:new Set()};
    try {s.hosts.add(await read());} catch {s.errors++;}
    s.requests++;
    await delay(20);
  }
}
let monitor;
try {
  assert.equal((await settled(created.deployment.id)).status,"live");
  const original=await read();
  phase="healthy"; monitor=traffic();
  const next=await api(path+"/deployments","POST",{});
  assert.equal((await settled(next.id)).status,"live");
  const active=await read();
  assert.notEqual(active,original);
  phase="failed";
  // whoami returns 200 to most paths. Probe a port on which the app does not listen.
  await api(path,"PATCH",{containerPort:81});
  const bad=await api(path+"/deployments","POST",{});
  assert.equal((await settled(bad.id)).status,"failed");
  assert.equal(await read(),active);
  phase="rollback";
  const start=performance.now();
  const back=await api(path+"/rollback","POST",{deploymentId:created.deployment.id});
  assert.equal((await settled(back.id)).status,"live");
  await read();
  const rollbackMs=Math.round(performance.now()-start);
  phase="executorRestart";
  await api(path,"PATCH",{containerPort:80});
  const recover=await api(path+"/deployments","POST",{});
  const {spawn}=await import("node:child_process");
  await new Promise((resolve,reject)=>{
    const child=spawn("docker",["compose","-p",compose,"restart","executor"],{stdio:"ignore"});
    child.on("error",reject).on("exit",code=>code===0?resolve():reject(Error("restart failed")));
  });
  assert.equal((await settled(recover.id)).status,"live");
  await read();
  running=false; await monitor;
  for(const [name,s] of Object.entries(samples)){assert.ok(s.requests>0);assert.equal(s.errors,0,name); s.hosts=s.hosts.size;}
  assert.equal(samples.failed.hosts,1);
  console.log(JSON.stringify({rollbackMs,samples},null,2));
} finally {
  running=false; await monitor;
  await api(path,"DELETE");
}
