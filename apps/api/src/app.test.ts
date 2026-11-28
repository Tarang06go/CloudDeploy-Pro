import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { PostgresProjectRepository, getPool, closePool, runMigrations } from "@cloud-platform/platform";
import { LocalBuilder, LocalRuntime, LocalRouter } from "@cloud-platform/drivers";
import { DeploymentController } from "./controller.js";
import { ProjectsService } from "./projects-service.js";
import { createRoutes } from "./routes.js";
import { config, controllerOptions, runtimeOptions, routerOptions, builderOptions } from "./config.js";
import { resetConfig } from "@cloud-platform/platform";
import { createLogger } from "@cloud-platform/platform";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

if (!TEST_DB_URL) {
  console.log("Skipping API tests: TEST_DATABASE_URL not set");
} else {
  describe("API", () => {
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
      app.use(createRoutes(repository, "localhost"));

      app.get("/api/projects", async (req, res) => {
        const projects = await projectsService.listProjects();
        res.json({ projects });
      });

      app.post("/api/projects", async (req, res) => {
        const result = await projectsService.createProject(req.body);
        res.status(201).json(result);
      });

      app.get("/api/projects/:id", async (req, res) => {
        const project = await projectsService.getProject(req.params.id);
        if (!project) return res.status(404).json({ error: { code: "PROJECT_NOT_FOUND", message: "Project not found" } });
        res.json(project);
      });

      app.delete("/api/projects/:id", async (req, res) => {
        await projectsService.deleteProject(req.params.id);
        res.status(204).end();
      });

      // Error handler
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

    it("creates a repo project", async () => {
      const res = await request(app)
        .post("/api/projects")
        .send({
          source: { type: "repo", repoUrl: "https://github.com/owner/repo" },
        })
        .expect(201);

      expect(res.body.project.name).toBe("repo");
      expect(res.body.project.source.type).toBe("repo");
      expect(res.body.deployment.status).toBe("pending");
    });

    it("creates an image project", async () => {
      const res = await request(app)
        .post("/api/projects")
        .send({
          name: "my-nginx",
          source: { type: "image", image: "nginx:alpine" },
          containerPort: 80,
        })
        .expect(201);

      expect(res.body.project.name).toBe("my-nginx");
      expect(res.body.project.source.type).toBe("image");
      expect(res.body.project.containerPort).toBe(80);
    });

    it("lists projects", async () => {
      await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo1" } })
        .expect(201);

      const res = await request(app).get("/api/projects").expect(200);
      expect(res.body.projects.length).toBe(1);
    });

    it("gets a project by id", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo2" } })
        .expect(201);

      const res = await request(app).get(`/api/projects/${createRes.body.project.id}`).expect(200);
      expect(res.body.name).toBe("repo2");
    });

    it("deletes a project", async () => {
      const createRes = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://github.com/owner/repo3" } })
        .expect(201);

      await request(app).delete(`/api/projects/${createRes.body.project.id}`).expect(204);

      const res = await request(app).get(`/api/projects/${createRes.body.project.id}`).expect(404);
      expect(res.body.error.code).toBe("PROJECT_NOT_FOUND");
    });

    it("rejects invalid repo URL", async () => {
      const res = await request(app)
        .post("/api/projects")
        .send({ source: { type: "repo", repoUrl: "https://gitlab.com/owner/repo" } })
        .expect(400);

      expect(res.body.error.code).toBe("INVALID_INPUT");
    });

    it("rejects image project without containerPort", async () => {
      const res = await request(app)
        .post("/api/projects")
        .send({ name: "test", source: { type: "image", image: "nginx:alpine" } })
        .expect(400);

      expect(res.body.error.code).toBe("INVALID_INPUT");
    });
  });
}