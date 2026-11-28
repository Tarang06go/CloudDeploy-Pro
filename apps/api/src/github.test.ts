import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { createLogger,createPool,runMigrations,PostgresProjectRepository } from "@cloud-platform/platform";
import { githubPushes,dispatchPush } from "./github.js";

test("signed push replay, wrong branch and stale head across a durable dispatch", {skip:!process.env.TEST_DATABASE_URL}, async()=>{
  const db=new URL(process.env.TEST_DATABASE_URL!);
  const admin=createPool(db.toString()), schema="push_"+randomUUID().replaceAll("-","");
  await admin.query("CREATE SCHEMA "+schema);
  db.searchParams.set("options","-c search_path="+schema);
  const pool=createPool(db.toString()), secret=randomUUID(),sha="a".repeat(40);
  const server=express().use(githubPushes(pool,secret)).listen(0,"127.0.0.1");
  try {
    await runMigrations(pool,createLogger("test","silent"));
    const repo=new PostgresProjectRepository(pool);
    const project=await repo.create({name:"demo",source:{type:"repo",repoUrl:"https://github.com/owner/demo",branch:"main"},containerPort:3000,env:{},healthCheckPath:"/"},{maxProjects:1,portRange:{min:8001,max:8002}});
    await repo.transition(project.deployment.id,"pending","failed");
    async function send(delivery:string,ref:string,after:string,valid=true){
      const body=JSON.stringify({ref,after,repository:{html_url:"https://github.com/owner/demo",default_branch:"main"}});
      const signature="sha256="+createHmac("sha256",valid?secret:"wrong").update(body).digest("hex");
      return (await fetch("http://127.0.0.1:"+(server.address() as AddressInfo).port+"/webhooks/github/"+project.project.id,{method:"POST",headers:{"Content-Type":"application/json","X-GitHub-Event":"push","X-GitHub-Delivery":delivery,"X-Hub-Signature-256":signature},body})).status;
    }
    assert.equal(await send("bad","refs/heads/main",sha,false),401);
    await send("wrong","refs/heads/dev",sha);
    await send("old","refs/heads/main","b".repeat(40));
    assert.deepEqual(await Promise.all([send("new","refs/heads/main",sha),send("new","refs/heads/main",sha)]),[202,202]);
    assert.equal((await pool.query("SELECT count(*) FROM webhook_events")).rows[0].count,"2");
    await dispatchPush(pool,async()=>sha);
    await dispatchPush(pool,async()=>sha);
    const deployments=await repo.listDeployments(project.project.id);
    assert.equal(deployments.length,2);assert.equal(deployments[0]?.commitSha,sha);
  } finally {server.close();await pool.end();await admin.query("DROP SCHEMA "+schema+" CASCADE");await admin.end();}
});
