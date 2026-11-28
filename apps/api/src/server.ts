import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { config, controllerOptions, runtimeOptions, routerOptions, builderOptions, portRange } from "./config.js";
import { createLogger } from "@cloud-platform/platform";
import { PostgresProjectRepository, getPool, runMigrations } from "@cloud-platform/platform";
import { LocalBuilder, LocalRuntime, LocalRouter } from "@cloud-platform/drivers";
import { DeploymentController } from "./controller.js";
import { ProjectsService } from "./projects-service.js";
import { createRoutes } from "./routes.js";
import { loginHandler, logoutHandler, sessionHandler, requireAuth } from "./auth.js";
import { handleError, asyncHandler } from "./errors.js";

const logger = createLogger("server");

async function createApp(): Promise<Express> {
  await runMigrations();

  const pool = getPool();
  const repository = new PostgresProjectRepository(pool);

  const builder = new LocalBuilder(builderOptions);
  const runtime = new LocalRuntime(runtimeOptions);
  const router = new LocalRouter(routerOptions);

  await runtime.prepare();

  const controller = new DeploymentController(
    repository,
    builder,
    runtime,
    router,
    logger,
    controllerOptions,
  );

  const projectsService = new ProjectsService(repository, controller, router);

  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  if (config.NODE_ENV === "production") {
    app.set("trust proxy", 1);
  }

  const limiter = rateLimit({
    windowMs: 60_000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use(limiter);

  app.get("/health/live", (_req, res) => res.status(200).json({ status: "ok" }));
  app.get("/health/ready", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.status(200).json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "not ready" });
    }
  });

  // Auth routes
  app.post("/api/auth/login", asyncHandler(loginHandler));
  app.post("/api/auth/logout", asyncHandler(logoutHandler));
  app.get("/api/auth/session", asyncHandler(sessionHandler));

  // Protected routes
  const protectedRouter = express.Router();
  protectedRouter.use(requireAuth);

  protectedRouter.get("/projects", asyncHandler(async (req: Request, res: Response) => {
    const projects = await projectsService.listProjects();
    res.json({ projects });
  }));

  protectedRouter.post("/projects", asyncHandler(async (req: Request, res: Response) => {
    const result = await projectsService.createProject(req.body);
    res.status(201).json(result);
  }));

  protectedRouter.get("/projects/:id", asyncHandler(async (req: Request, res: Response) => {
    const project = await projectsService.getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: { code: "PROJECT_NOT_FOUND", message: "Project not found" } });
      return;
    }
    res.json(project);
  }));

  protectedRouter.patch("/projects/:id", asyncHandler(async (req: Request, res: Response) => {
    const project = await projectsService.updateProject(req.params.id, req.body);
    if (!project) {
      res.status(404).json({ error: { code: "PROJECT_NOT_FOUND", message: "Project not found" } });
      return;
    }
    res.json(project);
  }));

  protectedRouter.post("/projects/:id/start", asyncHandler(async (req: Request, res: Response) => {
    const project = await projectsService.setDesiredState(req.params.id, "running", null);
    if (!project) {
      res.status(404).json({ error: { code: "PROJECT_NOT_FOUND", message: "Project not found" } });
      return;
    }
    res.json(project);
  }));

  protectedRouter.post("/projects/:id/stop", asyncHandler(async (req: Request, res: Response) => {
    const project = await projectsService.setDesiredState(req.params.id, "stopped", "user");
    if (!project) {
      res.status(404).json({ error: { code: "PROJECT_NOT_FOUND", message: "Project not found" } });
      return;
    }
    res.json(project);
  }));

  protectedRouter.post("/projects/:id/deployments", asyncHandler(async (req: Request, res: Response) => {
    const deployment = await projectsService.redeploy(req.params.id);
    res.status(201).json(deployment);
  }));

  protectedRouter.post("/projects/:id/rollback", asyncHandler(async (req: Request, res: Response) => {
    const deployment = await projectsService.rollback(req.params.id, req.body);
    res.json(deployment);
  }));

  protectedRouter.get("/projects/:id/deployments", asyncHandler(async (req: Request, res: Response) => {
    const deployments = await projectsService.listDeployments(req.params.id);
    res.json({ deployments });
  }));

  protectedRouter.get("/deployments/:id", asyncHandler(async (req: Request, res: Response) => {
    const deployment = await projectsService.getDeployment(req.params.id);
    if (!deployment) {
      res.status(404).json({ error: { code: "DEPLOYMENT_NOT_FOUND", message: "Deployment not found" } });
      return;
    }
    res.json(deployment);
  }));

  protectedRouter.get("/deployments/:id/logs", asyncHandler(async (req: Request, res: Response) => {
    const log = await projectsService.getBuildLog(req.params.id);
    res.json(log);
  }));

  protectedRouter.get("/projects/:id/logs", asyncHandler(async (req: Request, res: Response) => {
    const service = req.query.service as string | undefined;
    const tail = Number(req.query.tail ?? 100);
    const logs = await projectsService.getRuntimeLogs(req.params.id, service ?? null, tail);
    res.json(logs);
  }));

  protectedRouter.delete("/projects/:id", asyncHandler(async (req: Request, res: Response) => {
    await projectsService.deleteProject(req.params.id);
    res.status(204).end();
  }));

  // Job routes
  protectedRouter.post("/projects/:id/jobs", asyncHandler(async (req: Request, res: Response) => {
    const result = await projectsService.submitJob(req.params.id, req.body);
    res.status(201).json(result);
  }));

  protectedRouter.get("/projects/:id/jobs", asyncHandler(async (req: Request, res: Response) => {
    const cursor = req.query.cursor as string | undefined;
    const limit = Number(req.query.limit ?? 20);
    const result = await projectsService.listJobs(req.params.id, cursor, limit);
    res.json(result);
  }));

  protectedRouter.get("/projects/:id/jobs/:jobId", asyncHandler(async (req: Request, res: Response) => {
    const job = await projectsService.getJob(req.params.id, req.params.jobId);
    if (!job) {
      res.status(404).json({ error: { code: "JOB_NOT_FOUND", message: "Job not found" } });
      return;
    }
    res.json(job);
  }));

  app.use("/api", protectedRouter);

  // Caddy forward auth routes
  const domain = config.APP_DOMAIN ?? "localhost";
  app.use(createRoutes(repository, domain));

  // Error handling
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const apiError = handleError(err);
    logger.error({ err: errorSummary(err) }, err.message);
    res.status(apiError.statusCode).json(apiError.toResponse());
  });

  controller.start();

  return app;
}

function errorSummary(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function main(): Promise<void> {
  const app = await createApp();
  app.listen(config.API_PORT, () => {
    logger.info({ port: config.API_PORT }, "API server started");
  });
}

main().catch((error) => {
  logger.error({ err: errorSummary(error) }, "Failed to start server");
  process.exit(1);
});