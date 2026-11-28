import { createHmac, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import express from "express";
import type { DatabasePool } from "@cloud-platform/platform";
import { BRANCH_PATTERN, normalizeRepoUrl } from "@cloud-platform/contracts";

const git = promisify(execFile);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function githubPushes(pool: DatabasePool, secret: string) {
  const router = express.Router();
  router.post("/webhooks/github/:id", express.raw({type:"application/json",limit:"1mb"}), async (req,res) => {
    if (!secret || !Buffer.isBuffer(req.body)) {res.sendStatus(403);return;}
    const expected = "sha256="+createHmac("sha256",secret).update(req.body).digest("hex");
    const signature = Buffer.from(req.get("x-hub-signature-256") ?? "");
    if (signature.length !== expected.length || !timingSafeEqual(signature,Buffer.from(expected))) {res.sendStatus(401);return;}
    if (req.get("x-github-event") !== "push") {res.sendStatus(204);return;}
    let push;
    try {push=JSON.parse(req.body.toString("utf8"));} catch {res.sendStatus(400);return;}
    const delivery = req.get("x-github-delivery");
    if (!delivery || !/^[a-z0-9-]{1,100}$/i.test(delivery) || !uuid.test(req.params.id) || typeof push?.repository?.html_url !== "string") {res.sendStatus(400);return;}
    const repo = normalizeRepoUrl(push.repository.html_url);
    const branch = typeof push.ref === "string" && push.ref.startsWith("refs/heads/") && push.ref.slice(11);
    if (!repo || !branch || !BRANCH_PATTERN.test(branch) || push.deleted || !/^[a-f0-9]{40}$/.test(push.after) || /^0+$/.test(push.after)) {res.sendStatus(204);return;}
    await pool.query(
      "INSERT INTO webhook_events(delivery_id,event_type,project_id,payload) "+
      "SELECT $1,'push',id,$3::jsonb FROM projects WHERE id=$2 AND deleted_at IS NULL AND source_type='repo' "+
      "AND lower(repo_url)=lower($4) AND coalesce(branch,$5)=$6 ON CONFLICT(delivery_id) DO NOTHING",
      [delivery,req.params.id,JSON.stringify({repo,branch,sha:push.after}),repo,push.repository.default_branch,branch]);
    res.sendStatus(202);
  });
  return router;
}
export async function remoteHead(repo:string,branch:string) {
  if (normalizeRepoUrl(repo)!==repo || !BRANCH_PATTERN.test(branch)) throw Error("Invalid push source");
  const {stdout} = await git("git",["-c","credential.helper=","ls-remote","--heads","--",repo,"refs/heads/"+branch],{timeout:10000,env:{PATH:process.env.PATH,GIT_TERMINAL_PROMPT:"0"}});
  return stdout.trim().split(/\s+/)[0] || null;
}
export async function dispatchPush(pool:DatabasePool, readHead=remoteHead) {
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const {rows:[event]}=await client.query("SELECT w.id,w.project_id,w.payload,p.repo_url,p.branch FROM webhook_events w "+
      "JOIN projects p ON p.id=w.project_id WHERE w.processed_at IS NULL AND p.deleted_at IS NULL "+
      "AND w.event_type='push' AND w.payload ? 'sha' AND w.next_attempt_at <= now() "+
      "AND NOT EXISTS(SELECT 1 FROM deployments WHERE project_id=p.id AND status IN ('pending','building','deploying')) "+
      "ORDER BY w.id LIMIT 1 FOR UPDATE OF w,p SKIP LOCKED");
    if(event) {
      const {repo,branch,sha}=event.payload;
      let head;
      try {head=await readHead(repo,branch);} catch {
        await client.query("UPDATE webhook_events SET next_attempt_at=now()+interval '30 seconds' WHERE id=$1",[event.id]);
        await client.query("COMMIT");return;
      }
      if(head===sha && event.repo_url.toLowerCase()===repo.toLowerCase() && (!event.branch || event.branch===branch)) {
        await client.query("INSERT INTO deployments(id,project_id,commit_sha) "+
          "SELECT gen_random_uuid(),$1,$2 WHERE NOT EXISTS("+
          "SELECT 1 FROM (SELECT commit_sha,status FROM deployments WHERE project_id=$1 ORDER BY created_at DESC LIMIT 1) last "+
          "WHERE commit_sha=$2 AND status='live')",[event.project_id,sha]);
      }
      await client.query("UPDATE webhook_events SET processed_at=now() WHERE id=$1",[event.id]);
    }
    await client.query("COMMIT");
  } catch(err) {await client.query("ROLLBACK");throw err;} finally {client.release();}
}
