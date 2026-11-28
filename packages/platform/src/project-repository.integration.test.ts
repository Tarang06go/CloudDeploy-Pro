import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { getPool, closePool, setPool } from "./database.js";
import { resetConfig } from "./config.js";
import { PostgresProjectRepository } from "./project-repository.js";
import { runMigrations } from "./migrations.js";
import { createLogger } from "./logger.js";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

if (!TEST_DB_URL) {
  console.log("Skipping project-repository integration tests: TEST_DATABASE_URL not set");
} else {
  describe("PostgresProjectRepository", () => {
    let repo: PostgresProjectRepository;

    beforeAll(async () => {
      resetConfig();
      process.env.DATABASE_URL = TEST_DB_URL;
      await runMigrations();
      repo = new PostgresProjectRepository(getPool());
    });

    afterAll(async () => {
      await closePool();
    });

    beforeEach(async () => {
      const pool = getPool();
      await pool.query("TRUNCATE projects, deployments, schema_migrations CASCADE");
      await runMigrations();
    });

    const repoSource = {
      type: "repo" as const,
      repoUrl: "https://github.com/owner/repo",
      branch: "main",
    };

    const imageSource = {
      type: "image" as const,
      image: "nginx:alpine",
    };

    it("creates a repo project with deployment", async () => {
      const result = await repo.create(
        {
          name: "test-repo",
          source: repoSource,
          containerPort: null,
          healthCheckPath: "/",
          env: {},
        },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      expect(result.project.name).toBe("test-repo");
      expect(result.project.source.type).toBe("repo");
      expect(result.project.assignedPort).toBeGreaterThanOrEqual(8001);
      expect(result.project.assignedPort).toBeLessThanOrEqual(8050);
      expect(result.deployment.status).toBe("pending");
      expect(result.deployment.projectId).toBe(result.project.id);
    });

    it("creates an image project with deployment", async () => {
      const result = await repo.create(
        {
          name: "test-image",
          source: imageSource,
          containerPort: 80,
          healthCheckPath: "/",
          env: {},
        },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      expect(result.project.name).toBe("test-image");
      expect(result.project.source.type).toBe("image");
      expect((result.project.source as { image: string }).image).toContain("nginx:alpine");
      expect(result.project.containerPort).toBe(80);
    });

    it("rejects duplicate project names", async () => {
      await repo.create(
        { name: "dup", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      await expect(
        repo.create(
          { name: "dup", source: imageSource, containerPort: 80, healthCheckPath: "/", env: {} },
          { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
        ),
      ).rejects.toThrow("already exists");
    });

    it("enforces project limit", async () => {
      for (let i = 0; i < 3; i++) {
        await repo.create(
          { name: `proj${i}`, source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
          { portRange: { min: 8001, max: 8050 }, maxProjects: 3 },
        );
      }

      await expect(
        repo.create(
          { name: "proj3", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
          { portRange: { min: 8001, max: 8050 }, maxProjects: 3 },
        ),
      ).rejects.toThrow("at most 3 projects");
    });

    it("assigns unique ports", async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          repo.create(
            { name: `port${i}`, source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
            { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
          ),
        ),
      );

      const ports = results.map((r) => r.project.assignedPort);
      expect(new Set(ports).size).toBe(5);
    });

    it("lists projects with latest and live deployments", async () => {
      await repo.create(
        { name: "list-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const list = await repo.list();
      expect(list.length).toBeGreaterThanOrEqual(1);
      const found = list.find((p) => p.project.name === "list-test");
      expect(found).toBeDefined();
      expect(found!.latest).toBeDefined();
      expect(found!.latest!.status).toBe("pending");
      expect(found!.live).toBeNull();
    });

    it("gets a project by id", async () => {
      const created = await repo.create(
        { name: "get-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const found = await repo.get(created.project.id);
      expect(found).toBeDefined();
      expect(found!.project.name).toBe("get-test");
      expect(found!.latest).toBeDefined();
    });

    it("marks project as deleted", async () => {
      const created = await repo.create(
        { name: "delete-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const marked = await repo.markDeleted(created.project.id);
      expect(marked).toBe(true);

      const found = await repo.get(created.project.id);
      expect(found).toBeDefined();
      expect(found!.project.deletedAt).not.toBeNull();
    });

    it("updates project settings", async () => {
      const created = await repo.create(
        { name: "update-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const updated = await repo.update(created.project.id, {
        containerPort: 3000,
        healthCheckPath: "/health",
        env: { FOO: "bar" },
      });

      expect(updated).toBeDefined();
      expect(updated!.containerPort).toBe(3000);
      expect(updated!.healthCheckPath).toBe("/health");
      expect(updated!.env).toEqual({ FOO: "bar" });
    });

    it("sets desired state", async () => {
      const created = await repo.create(
        { name: "state-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const stopped = await repo.setDesiredState(created.project.id, "stopped", "user");
      expect(stopped).toBeDefined();
      expect(stopped!.desiredState).toBe("stopped");
      expect(stopped!.stopReason).toBe("user");

      const started = await repo.setDesiredState(created.project.id, "running", null);
      expect(started).toBeDefined();
      expect(started!.desiredState).toBe("running");
      expect(started!.stopReason).toBeNull();
    });

    it("creates a new deployment (redeploy)", async () => {
      const created = await repo.create(
        { name: "redeploy-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const dep1 = await repo.createDeployment(created.project.id);
      expect(dep1).toBeDefined();
      expect(dep1!.id).not.toBe(created.deployment.id);
      expect(dep1!.status).toBe("pending");

      const list = await repo.listDeployments(created.project.id);
      expect(list.length).toBe(2);
    });

    it("prevents concurrent deployments", async () => {
      const created = await repo.create(
        { name: "concurrent-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      await repo.createDeployment(created.project.id);

      await expect(repo.createDeployment(created.project.id)).rejects.toThrow(
        "deployment of this project is already in progress",
      );
    });

    it("transitions deployment status correctly", async () => {
      const created = await repo.create(
        { name: "transition-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      // pending -> building
      let dep = await repo.transition(created.deployment.id, "pending", "building");
      expect(dep).toBeDefined();
      expect(dep!.status).toBe("building");

      // building -> deploying
      dep = await repo.transition(dep!.id, "building", "deploying", { imageRef: "test:image" });
      expect(dep).toBeDefined();
      expect(dep!.status).toBe("deploying");
      expect(dep!.imageRef).toBe("test:image");

      // deploying -> live
      dep = await repo.transition(dep!.id, "deploying", "live");
      expect(dep).toBeDefined();
      expect(dep!.status).toBe("live");
    });

    it("rejects invalid status transitions", async () => {
      const created = await repo.create(
        { name: "invalid-transition", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      // Try to go from pending to live (skipping building/deploying)
      await expect(
        repo.transition(created.deployment.id, "pending", "live"),
      ).rejects.toThrow("invalid deployment transition");
    });

    it("supersedes previous live deployment on new live", async () => {
      const created = await repo.create(
        { name: "supersede-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      // Create and make live
      const dep1 = await repo.createDeployment(created.project.id);
      await repo.transition(dep1!.id, "pending", "deploying", { imageRef: "v1" });
      await repo.transition(dep1!.id, "deploying", "live");

      // Create another and make live
      const dep2 = await repo.createDeployment(created.project.id);
      await repo.transition(dep2!.id, "pending", "deploying", { imageRef: "v2" });
      await repo.transition(dep2!.id, "deploying", "live");

      // First should be superseded
      const dep1Updated = await repo.getDeployment(dep1!.id);
      expect(dep1Updated!.status).toBe("superseded");

      // Second should be live
      const dep2Updated = await repo.getDeployment(dep2!.id);
      expect(dep2Updated!.status).toBe("live");

      // Project live should be the second
      const project = await repo.get(created.project.id);
      expect(project!.live!.id).toBe(dep2!.id);
    });

    it("stores and retrieves build logs", async () => {
      const created = await repo.create(
        { name: "log-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const logText = "Step 1: cloning\nStep 2: building\nStep 3: done";
      await repo.setBuildLog(created.deployment.id, logText);

      const retrieved = await repo.getBuildLog(created.deployment.id);
      expect(retrieved).toBe(logText);
    });

    it("truncates build logs to max size", async () => {
      const created = await repo.create(
        { name: "log-truncate", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      });

      const longLog = "x".repeat(300 * 1024); // 300 KB
      await repo.setBuildLog(created.deployment.id, longLog);

      const retrieved = await repo.getBuildLog(created.deployment.id);
      expect(retrieved!.length).toBeLessThanOrEqual(256 * 1024);
    });

    it("controller lock works", async () => {
      const hasLock1 = await repo.tryLockController();
      expect(hasLock1).toBe(true);

      const repo2 = new PostgresProjectRepository(getPool());
      const hasLock2 = await repo2.tryLockController();
      expect(hasLock2).toBe(false);

      await repo.unlockController();

      const hasLock3 = await repo2.tryLockController();
      expect(hasLock3).toBe(true);

      await repo2.unlockController();
    });

    it("findWork returns correct work items", async () => {
      // Create a project with pending deployment
      const created = await repo.create(
        { name: "work-test", source: repoSource, containerPort: null, healthCheckPath: "/", env: {} },
        { portRange: { min: 8001, max: 8050 }, maxProjects: 10 },
      );

      const work = await repo.findWork();
      expect(work.deployments.length).toBe(1);
      expect(work.deployments[0].project.id).toBe(created.project.id);
      expect(work.deployments[0].deployment.status).toBe("pending");
      expect(work.deletions.length).toBe(0);
      expect(work.settled.length).toBe(0);
    });
  });
}