import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { PostgresProjectRepository, getPool, closePool, runMigrations } from "@cloud-platform/platform";
import { LocalBuilder, LocalRuntime, LocalRouter } from "@cloud-platform/drivers";
import { DeploymentController } from "./controller.js";
import { ProjectsService } from "./projects-service.js";
import { config, controllerOptions, runtimeOptions, routerOptions, builderOptions } from "./config.js";
import { resetConfig } from "@cloud-platform/platform";
import { createLogger } from "@cloud-platform/platform";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

if (!TEST_DB_URL) {
  console.log("Skipping deployments tests: TEST_DATABASE_URL not set");
} else {
  describe("Deployments API", () => {
    let app: express.Express;
    let pool: any;
    let repository: PostgresProjectRepository;
    let builder: LocalBuilder;
    let runtime: LocalRuntime;
    let router: LocalRouter;
    let controller: DeploymentController;
    let projectsService: ProjectsService;

    beforeAll(async () => {
      resetConfig();
      process.env.DATABASE_URL = TEST_DB_URL;
      process.env.ADMIN_PASSWORD = "test-password";
      process.env.SESSION_SECRET = "test-secret";
      process.env.SECURE_COOKIES = "false";

      await runMigrations();
      pool = getPool();
      repository = new PostgresProjectRepository(pool);

      builder = new LocalBuilder(builderOptions);
      runtime = new LocalRuntime(runtimeOptions);
      router = new LocalRouter(routerOptions);
      await runtime.prepare();

      controller = new DeploymentController(
        repository,
        builder,
        runtime,
        router,
        createLogger("test-controller"),
        controllerOptions,
      );

      projectsService = new ProjectsService(repository, controller, router);

      app = express();
      app.use(express.json());

      app.post("/api/projects", async (req, res) => {
        const result = await projectsService.createProject(req.body);
        res.status(201).json(result);
      });

      app.post("/api/projects/:id/deployments", async (req, res) => {
        const deployment = await projectsService.redeploy(req.params.id);
        res.status(201).json(deployment);
      });

      app.post("/api/projects/:id/rollback", async (req, res) => {
        const deployment = await projectsService.rollback(req.params.id, req.body);
        res.json(deployment);
      });

      app.get("/api/projects/:id/deployments", async (req, res) => {
        const deployments = await projectsService.listDeployments(req.params.id);
        res.json({ deployments });
      });

      app.get("/api/deployments/:id", async (req, res) => {
        const deployment = await projectsService.getDeployment(req.params.id);
        if (!deployment) return res.status(404).json({ error: { code: "DEPLOYMENT_NOT_FOUND", message: "Deployment not found" } });
        res.json(deployment);
      });

      app.get("/api/deployments/:id/logs", async (req, res) => {
        const log = await projectsService.getBuildLog(req.params.id);
        res.json(log);
      });

      app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
        res.status(500).json({ error: { code: "INTERNAL_ERROR", message: err.message } });
      });
    });

    afterAll(async () => {
      await controller.stop();
      await closePool();
    });

    beforeEach(async () => {
      await pool.query("TRUNCATE projects, deployments CASCADE");
    });

    it("redeploys a project", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo" } })
        .expect(201);

      const projectId = createRes.body.project.id;

      const deployRes = await request(app)
        .post(`/api/projects/${projectId}/deployments`)
        .expect(201);

      expect(deployRes.body.id).not.toBe(createRes.body.deployment.id);
      expect(deployRes.body.status).toBe("pending");
    });

    it("lists deployments for a project", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo" } })
        .expect(201);

      await request(app)
        .post(`/api/projects/${createRes.body.project.id}/deployments`)
        .expect(201);

      const res = await request(app)
        .get(`/api/projects/${createRes.body.project.id}/deployments`)
        .expect(200);

      expect(res.body.deployments.length).toBe(2);
    });

    it("gets a deployment by id", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo" } })
        .expect(201);

      const res = await request(app)
        .get(`/api/deployments/${createRes.body.deployment.id}`)
        .expect(200);

      expect(res.body.id).toBe(createRes.body.deployment.id);
    });

    it("gets build logs for a deployment", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo" } })
        .expect(201);

      const res = await request(app)
        .get(`/api/deployments/${createRes.body.deployment.id}/logs`)
        .expect(200);

      expect(res.body.deploymentId).toBe(createRes.body.deployment.id);
      expect(res.body.status).toBe("pending");
    });

    it("rolls back to a previous deployment", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo" } })
        .expect(201);

      const projectId = createRes.body.project.id;
      const deploymentId1 = createRes.body.deployment.id;

      // Create second deployment (simulate a redeploy)
      const deployRes = await request(app)
        .post(`/api/projects/${projectId}/deployments`)
        .expect(201);

      const deploymentId2 = deployRes.body.id;

      // Rollback to first deployment
      const rollbackRes = await request(app)
        .post(`/api/projects/${projectId}/rollback`)
        .send({ deploymentId: deploymentId1 })
        .expect(200);

      expect(rollbackRes.body.rollbackOf).toBe(deploymentId1);
      expect(rollbackRes.body.status).toBe("pending");
    });

    it("rejects rollback to non-existent deployment", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo" } })
        .expect(201);

      const res = await request(app)
        .post(`/api/projects/${createRes.body.project.id}/rollback`)
        .send({ deploymentId: "00000000-0000-0000-0000-000000000000" })
        .expect(404);

      expect(res.body.error.code).toBe("DEPLOYMENT_NOT_FOUND");
    });
  });
}