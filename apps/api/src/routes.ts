import { appName, serviceContainerName } from "@cloud-platform/drivers";
import type { ProjectRepository, ProjectWithLatest } from "@cloud-platform/platform";
import express, { type Router } from "express";

export const ROUTE_PATHS = ["/routes/check", "/routes/resolve"];
export const UPSTREAM_HEADER = "x-cp-upstream";
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const CACHE_MS = 3_000;

type Target = { upstream: string; running: boolean };

export function routedServices(entry: ProjectWithLatest): Array<{ name: string; port: number }> {
  const plan = entry.live?.compose;
  if (!plan) return [];
  return plan.services.flatMap((service) =>
    service.name !== plan.publicService &&
    service.httpPort &&
    DNS_LABEL.test(service.name.toLowerCase())
      ? [{ name: service.name, port: service.httpPort }]
      : [],
  );
}

export function createRoutes(repository: ProjectRepository, domain: string): Router {
  const suffix = `.${domain.toLowerCase()}`;
  let table = new Map<string, Target>();
  let loadedAt = 0;
  let loading: Promise<void> | null = null;

  async function load() {
    const next = new Map<string, Target>();
    for (const entry of await repository.list()) {
      const { project, live } = entry;
      if (project.deletedAt || !live?.containerPort) continue;
      const running = project.desiredState === "running";
      next.set(project.name, {
        upstream: `${appName(project.id)}:${live.containerPort}`,
        running,
      });
      for (const service of routedServices(entry)) {
        next.set(`${service.name.toLowerCase()}.${project.name}`, {
          upstream: `${serviceContainerName(project.id, service.name)}:${service.port}`,
          running,
        });
      }
    }
    table = next;
    loadedAt = Date.now();
  }

  async function lookup(host: string | undefined): Promise<Target | null> {
    const name = (host ?? "").toLowerCase().replace(/:\d+$/, "");
    if (!name.endsWith(suffix)) return null;
    if (Date.now() - loadedAt > CACHE_MS) {
      loading ??= load().finally(() => (loading = null));
      await loading;
    }
    return table.get(name.slice(0, -suffix.length)) ?? null;
  }

  const router = express.Router();

  router.get("/routes/check", async (req, res) => {
    const target = await lookup(String(req.query.domain ?? ""));
    res.status(target ? 200 : 404).end();
  });

  router.get("/routes/resolve", async (req, res) => {
    const target = await lookup(req.header("x-forwarded-host") ?? req.header("host"));
    if (!target) {
      res.status(404).type("text").send("No app is deployed at this address.\n");
      return;
    }
    if (!target.running) {
      res.status(503).type("text").send("This app is stopped. Start it from the dashboard.\n");
      return;
    }
    res.setHeader(UPSTREAM_HEADER, target.upstream);
    res.status(200).end();
  });

  return router;
}