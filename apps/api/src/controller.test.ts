import { describe, it, expect, vi, beforeEach } from "vitest";
import { DeploymentController } from "./controller.js";
import type { ProjectRecord, DeploymentRecord, ProjectRepository, Logger } from "@cloud-platform/platform";
import type { Builder, Runtime, Router, AppSpec, AppState } from "@cloud-platform/drivers";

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
    tryLockController: vi.fn().mockResolvedValue(true),
    unlockController: vi.fn(),
  };
}

function createMockBuilder(): Builder {
  return {
    build: vi.fn(),
  };
}

function createMockRuntime(): Runtime {
  return {
    prepare: vi.fn(),
    ping: vi.fn(),
    deploy: vi.fn(),
    inspect: vi.fn().mockResolvedValue({ state: "missing" }),
    remove: vi.fn(),
    removeData: vi.fn(),
    stop: vi.fn(),
    start: vi.fn(),
    logs: vi.fn().mockResolvedValue(null),
    receivedBytes: vi.fn().mockResolvedValue(null),
    removeImage: vi.fn(),
  };
}

function createMockRouter(): Router {
  return {
    urlFor: vi.fn().mockReturnValue("http://localhost:8001"),
    probe: vi.fn().mockResolvedValue(true),
  };
}

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn().mockReturnThis(),
  } as any;
}

function createTestProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: "proj-1",
    name: "test-project",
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
    ...overrides,
  };
}

function createTestDeployment(overrides: Partial<DeploymentRecord> = {}): DeploymentRecord {
  return {
    id: "deploy-1",
    projectId: "proj-1",
    status: "pending",
    imageRef: null,
    commitSha: null,
    dockerfilePath: null,
    contextPath: null,
    containerPort: null,
    compose: null,
    rollbackOf: null,
    failureReason: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    startedAt: null,
    deployStartedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

describe("DeploymentController", () => {
  let repo: ProjectRepository;
  let builder: Builder;
  let runtime: Runtime;
  let router: Router;
  let logger: Logger;
  let controller: DeploymentController;

  beforeEach(() => {
    repo = createMockRepo();
    builder = createMockBuilder();
    runtime = createMockRuntime();
    router = createMockRouter();
    logger = createMockLogger();

    controller = new DeploymentController(repo, builder, runtime, router, logger, {
      intervalMs: 100,
      buildTimeoutMs: 60_000,
      healthTimeoutMs: 30_000,
      deployTimeoutMs: 120_000,
    });
  });

  it("starts and stops cleanly", async () => {
    controller.start();
    await new Promise((r) => setTimeout(r, 50));
    await controller.stop();
    expect(repo.unlockController).toHaveBeenCalled();
  });

  it("processes pending repo deployment -> building", async () => {
    const project = createTestProject();
    const deployment = createTestDeployment({ status: "pending" });

    vi.mocked(repo.findWork).mockResolvedValueOnce({
      deployments: [{ project, deployment }],
      deletions: [],
      settled: [],
    });
    vi.mocked(repo.transition).mockResolvedValueOnce({ ...deployment, status: "building" });

    controller.start();
    await new Promise((r) => setTimeout(r, 100));
    await controller.stop();

    expect(repo.transition).toHaveBeenCalledWith(deployment.id, "pending", "building", undefined);
  });

  it("processes pending image deployment -> deploying", async () => {
    const project = createTestProject({ source: { type: "image", image: "nginx:alpine" } });
    const deployment = createTestDeployment({ status: "pending" });

    vi.mocked(repo.findWork).mockResolvedValueOnce({
      deployments: [{ project, deployment }],
      deletions: [],
      settled: [],
    });
    vi.mocked(repo.transition).mockResolvedValueOnce({ ...deployment, status: "deploying", imageRef: "docker.io/library/nginx:alpine" });

    controller.start();
    await new Promise((r) => setTimeout(r, 100));
    await controller.stop();

    expect(repo.transition).toHaveBeenCalledWith(
      deployment.id,
      "pending",
      "deploying",
      expect.objectContaining({ imageRef: "docker.io/library/nginx:alpine" }),
    );
  });

  it("starts build for building deployment", async () => {
    const project = createTestProject();
    const deployment = createTestDeployment({ status: "building" });

    vi.mocked(repo.findWork).mockResolvedValueOnce({
      deployments: [{ project, deployment }],
      deletions: [],
      settled: [],
    });
    vi.mocked(builder.build).mockResolvedValueOnce({
      image: "localhost/test:latest",
      commitSha: "abc123",
      dockerfilePath: "Dockerfile",
      contextPath: ".",
      exposedPort: 3000,
    });
    vi.mocked(repo.transition).mockResolvedValueOnce({ ...deployment, status: "deploying" });

    controller.start();
    await new Promise((r) => setTimeout(r, 200));
    await controller.idle();
    await controller.stop();

    expect(builder.build).toHaveBeenCalled();
    expect(repo.transition).toHaveBeenCalledWith(
      deployment.id,
      "building",
      "deploying",
      expect.objectContaining({ imageRef: "localhost/test:latest", commitSha: "abc123" }),
    );
  });

  it("handles build failure", async () => {
    const project = createTestProject();
    const deployment = createTestDeployment({ status: "building" });

    vi.mocked(repo.findWork).mockResolvedValueOnce({
      deployments: [{ project, deployment }],
      deletions: [],
      settled: [],
    });
    vi.mocked(builder.build).mockRejectedValueOnce(new Error("Build failed"));
    vi.mocked(repo.transition).mockResolvedValueOnce({ ...deployment, status: "failed", failureReason: "The build failed unexpectedly: Build failed" });

    controller.start();
    await new Promise((r) => setTimeout(r, 200));
    await controller.idle();
    await controller.stop();

    expect(repo.transition).toHaveBeenCalledWith(
      deployment.id,
      "building",
      "failed",
      expect.objectContaining({ failureReason: expect.stringContaining("Build failed") }),
    );
  });

  it("rolls back on deployment failure", async () => {
    const project = createTestProject();
    const deployment = createTestDeployment({ status: "deploying", imageRef: "test:v2" });
    const liveDeployment = createTestDeployment({ id: "deploy-live", status: "live", imageRef: "test:v1" });

    vi.mocked(repo.findWork).mockResolvedValueOnce({
      deployments: [{ project, deployment }],
      deletions: [],
      settled: [],
    });
    vi.mocked(runtime.inspect).mockResolvedValueOnce({ state: "exited", deploymentId: "deploy-1", exitCode: 1, restartCount: 0, startedAt: null });
    vi.mocked(repo.get).mockResolvedValueOnce({ project, latest: deployment, live: liveDeployment });
    vi.mocked(runtime.deploy).mockResolvedValueOnce(undefined);
    vi.mocked(repo.transition).mockResolvedValueOnce({ ...deployment, status: "failed" });

    controller.start();
    await new Promise((r) => setTimeout(r, 100));
    await controller.stop();

    expect(runtime.deploy).toHaveBeenCalledWith(expect.objectContaining({ image: "test:v1" }));
  });

  it("does not process work when not leader", async () => {
    vi.mocked(repo.tryLockController).mockResolvedValueOnce(false);
    vi.mocked(repo.findWork).mockResolvedValueOnce({
      deployments: [],
      deletions: [],
      settled: [],
    });

    controller.start();
    await new Promise((r) => setTimeout(r, 100));
    await controller.stop();

    expect(repo.findWork).not.toHaveBeenCalled();
  });

  it("respects per-project mutex", async () => {
    const project = createTestProject();
    const deployment = createTestDeployment();

    vi.mocked(repo.findWork).mockResolvedValue({
      deployments: [{ project, deployment }],
      deletions: [],
      settled: [],
    });
    vi.mocked(repo.transition).mockResolvedValue({ ...deployment, status: "building" });

    controller.start();
    await new Promise((r) => setTimeout(r, 200));
    await controller.stop();

    // Only one transition should happen despite multiple ticks
    expect(repo.transition).toHaveBeenCalledTimes(1);
  });
});