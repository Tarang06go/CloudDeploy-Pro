import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoutes, routedServices } from "./routes.js";
import type { ProjectRepository, ProjectWithLatest } from "@cloud-platform/platform";
import { createLogger } from "@cloud-platform/platform";

function createMockRepo(): ProjectRepository {
  return {
    ping: vi.fn(),
    create: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    markDeleted: vi.fn(),
    update: vi.fn(),
    setDesiredState: vi.fn(),
    markActive: vi.fn(),
    createDeployment: vi.fn(),
    listDeployments: vi.fn(),
    getDeployment: vi.fn(),
    getBuildLog: vi.fn(),
    setBuildLog: vi.fn(),
    findWork: vi.fn(),
    transition: vi.fn(),
    remove: vi.fn(),
    tryLockController: vi.fn(),
    unlockController: vi.fn(),
  };
}

function createTestEntry(overrides: Partial<ProjectWithLatest> = {}): ProjectWithLatest {
  return {
    project: {
      id: "proj-1",
      name: "test-app",
      source: { type: "repo", repoUrl: "https://github.com/owner/repo" },
      containerPort: null,
      healthCheckPath: "/",
      env: {},
      assignedPort: 8001,
      desiredState: "running",
      stopReason: null,
      lastActiveAt: new Date(),
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides.project,
    },
    latest: overrides.latest ?? {
      id: "deploy-1",
      projectId: "proj-1",
      status: "live",
      imageRef: "test:latest",
      commitSha: "abc123",
      dockerfilePath: "Dockerfile",
      contextPath: ".",
      containerPort: 3000,
      compose: null,
      rollbackOf: null,
      failureReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      startedAt: new Date(),
      deployStartedAt: new Date(),
      finishedAt: new Date(),
    },
    live: overrides.live ?? {
      id: "deploy-1",
      projectId: "proj-1",
      status: "live",
      imageRef: "test:latest",
      commitSha: "abc123",
      dockerfilePath: "Dockerfile",
      contextPath: ".",
      containerPort: 3000,
      compose: null,
      rollbackOf: null,
      failureReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      startedAt: new Date(),
      deployStartedAt: new Date(),
      finishedAt: new Date(),
    },
  };
}

describe("routedServices", () => {
  it("returns compose services that publish ports", () => {
    const entry = createTestEntry({
      live: {
        id: "deploy-1",
        projectId: "proj-1",
        status: "live",
        imageRef: "test:latest",
        commitSha: "abc123",
        dockerfilePath: "Dockerfile",
        contextPath: ".",
        containerPort: 3000,
        compose: {
          file: "compose.yaml",
          publicService: "web",
          services: [
            { name: "web", image: "web", pull: false, command: null, entrypoint: null, env: {}, volumes: [], tmpVolumes: [], workingDir: null, user: null, restart: "unless-stopped", dependsOn: [], httpPort: 3000 },
            { name: "api", image: "api", pull: false, command: null, entrypoint: null, env: {}, volumes: [], tmpVolumes: [], workingDir: null, user: null, restart: "unless-stopped", dependsOn: [], httpPort: 8000 },
            { name: "db", image: "postgres", pull: true, command: null, entrypoint: null, env: {}, volumes: [], tmpVolumes: [], workingDir: null, user: null, restart: "unless-stopped", dependsOn: [], httpPort: null },
          ],
        },
        rollbackOf: null,
        failureReason: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        startedAt: new Date(),
        deployStartedAt: new Date(),
        finishedAt: new Date(),
      },
    });

    const services = routedServices(entry);
    expect(services).toEqual([{ name: "api", port: 8000 }]);
  });

  it("returns empty for non-compose apps", () => {
    const entry = createTestEntry();
    expect(routedServices(entry)).toEqual([]);
  });

  it("excludes public service", () => {
    const entry = createTestEntry({
      live: {
        ...createTestEntry().live!,
        compose: {
          file: "compose.yaml",
          publicService: "web",
          services: [
            { name: "web", image: "web", pull: false, command: null, entrypoint: null, env: {}, volumes: [], tmpVolumes: [], workingDir: null, user: null, restart: "unless-stopped", dependsOn: [], httpPort: 3000 },
            { name: "api", image: "api", pull: false, command: null, entrypoint: null, env: {}, volumes: [], tmpVolumes: [], workingDir: null, user: null, restart: "unless-stopped", dependsOn: [], httpPort: 8000 },
          ],
        },
      },
    });

    const services = routedServices(entry);
    expect(services).toEqual([{ name: "api", port: 8000 }]);
  });
});

describe("createRoutes", () => {
  let repo: ProjectRepository;
  let routes: any;

  beforeEach(() => {
    repo = createMockRepo();
    routes = createRoutes(repo, "example.com");
  });

  it("returns 404 for unknown domain", async () => {
    vi.mocked(repo.list).mockResolvedValue([]);

    const req = { query: { domain: "unknown.example.com" } };
    const res = { status: vi.fn().mockReturnThis(), end: vi.fn() };

    await routes.stack[0].route.stack[0].handle(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("returns 200 for known domain", async () => {
    const entry = createTestEntry();
    vi.mocked(repo.list).mockResolvedValue([entry]);

    const req = { query: { domain: "test-app.example.com" } };
    const res = { status: vi.fn().mockReturnThis(), end: vi.fn() };

    await routes.stack[0].route.stack[0].handle(req, res);

    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("returns 404 for non-matching subdomain", async () => {
    const entry = createTestEntry();
    vi.mocked(repo.list).mockResolvedValue([entry]);

    const req = { query: { domain: "other.example.com" } };
    const res = { status: vi.fn().mockReturnThis(), end: vi.fn() };

    await routes.stack[0].route.stack[0].handle(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
  });

  it("resolves upstream for known domain", async () => {
    const entry = createTestEntry();
    vi.mocked(repo.list).mockResolvedValue([entry]);

    const req = { header: vi.fn().mockReturnValue("test-app.example.com") };
    const res = { status: vi.fn().mockReturnThis(), setHeader: vi.fn(), end: vi.fn(), type: vi.fn().mockReturnThis(), send: vi.fn() };

    await routes.stack[1].route.stack[0].handle(req, res);

    expect(res.setHeader).toHaveBeenCalledWith("x-cp-upstream", "cp-app-proj-1:3000");
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it("returns 503 for stopped app", async () => {
    const entry = createTestEntry({
      project: { ...createTestEntry().project, desiredState: "stopped" },
    });
    vi.mocked(repo.list).mockResolvedValue([entry]);

    const req = { header: vi.fn().mockReturnValue("test-app.example.com") };
    const res = { status: vi.fn().mockReturnThis(), setHeader: vi.fn(), end: vi.fn(), type: vi.fn().mockReturnThis(), send: vi.fn() };

    await routes.stack[1].route.stack[0].handle(req, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.send).toHaveBeenCalledWith("This app is stopped. Start it from the dashboard.\n");
  });

  it("returns 404 for unknown host", async () => {
    vi.mocked(repo.list).mockResolvedValue([]);

    const req = { header: vi.fn().mockReturnValue("unknown.example.com") };
    const res = { status: vi.fn().mockReturnThis(), setHeader: vi.fn(), end: vi.fn(), type: vi.fn().mockReturnThis(), send: vi.fn() };

    await routes.stack[1].route.stack[0].handle(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.send).toHaveBeenCalledWith("No app is deployed at this address.\n");
  });
});