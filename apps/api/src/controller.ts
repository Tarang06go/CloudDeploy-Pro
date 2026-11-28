import { PORT_ENV_VAR } from "@cloud-platform/contracts";
import {
  DeployError,
  type AppSpec,
  type Builder,
  type Router,
  type Runtime,
} from "@cloud-platform/drivers";
import {
  BUILD_LOG_MAX_CHARS,
  errorSummary,
  type DeploymentRecord,
  type Logger,
  type ProjectRecord,
  type ProjectRepository,
} from "@cloud-platform/platform";

export interface ControllerOptions {
  intervalMs: number;
  buildTimeoutMs: number;
  healthTimeoutMs: number;
  deployTimeoutMs: number;
  logFlushMs?: number;
  idleTimeoutMs?: number;
  activityIntervalMs?: number;
  restartBackoffMs?: number;
  now?: () => number;
}

const COMPOSE_RESTARTS_ALLOWED = 5;

interface RunningBuild {
  projectId: string;
  abort: AbortController;
  done: Promise<void>;
}

export class DeploymentController {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private readonly busy = new Set<string>();
  private readonly builds = new Map<string, RunningBuild>();
  private readonly activity = new Map<
    string,
    { bytes: number; checkedAt: number; activeAt: number }
  >();
  private readonly restartAttempts = new Map<string, number>();
  private leader = false;
  private readonly now: () => number;

  constructor(
    private readonly repository: ProjectRepository,
    private readonly builder: Builder,
    private readonly runtime: Runtime,
    private readonly router: Router,
    private readonly logger: Logger,
    private readonly options: ControllerOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  start(): void {
    const loop = async () => {
      this.running = this.tick();
      await this.running;
      if (this.timer !== undefined) this.timer = setTimeout(loop, this.options.intervalMs);
    };
    this.timer = setTimeout(loop, 0);
  }

  async stop(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const build of this.builds.values()) build.abort.abort();
    await Promise.all([this.running, ...[...this.builds.values()].map((build) => build.done)]);
    await this.repository.unlockController().catch(() => {});
  }

  async idle(): Promise<void> {
    await Promise.all([...this.builds.values()].map((build) => build.done));
  }

  async tick(): Promise<void> {
    let leader = false;
    try {
      leader = await this.repository.tryLockController();
    } catch (error) {
      this.logger.warn({ err: errorSummary(error) }, "controller could not take its lock");
    }
    if (leader !== this.leader) {
      this.logger.info(
        leader
          ? "this instance runs the deployment controller"
          : "another instance runs the controller",
      );
      this.leader = leader;
    }
    if (!leader) return;

    let work;
    try {
      work = await this.repository.findWork();
    } catch (error) {
      this.logger.warn({ err: errorSummary(error) }, "controller could not load work");
      return;
    }
    await Promise.all([
      ...work.deletions.map((project) =>
        this.exclusive(project.id, () => this.removeProject(project)),
      ),
      ...work.deployments.map(({ project, deployment }) =>
        this.exclusive(project.id, () => this.advance(project, deployment)),
      ),
      ...work.settled.map(({ project, live }) =>
        this.exclusive(project.id, () => this.reconcile(project, live)),
      ),
    ]);
  }

  private async exclusive(projectId: string, step: () => Promise<void>): Promise<void> {
    if (this.busy.has(projectId)) return;
    this.busy.add(projectId);
    try {
      await step();
    } catch (error) {
      this.logger.error(
        { projectId, err: errorSummary(error) },
        "controller step failed; will retry",
      );
    } finally {
      this.busy.delete(projectId);
    }
  }

  private async advance(project: ProjectRecord, deployment: DeploymentRecord): Promise<void> {
    const log = this.logger.child({ projectId: project.id, deploymentId: deployment.id });

    switch (deployment.status) {
      case "pending":
        if (deployment.rollbackOf) {
          if (await this.repository.transition(deployment.id, "pending", "deploying")) {
            log.info(
              { rollbackOf: deployment.rollbackOf, image: deployment.imageRef },
              "rollback started",
            );
          }
        } else if (project.source.type === "repo") {
          if (await this.repository.transition(deployment.id, "pending", "building")) {
            log.info({ repoUrl: project.source.repoUrl }, "deployment started; building");
          }
        } else if (
          await this.repository.transition(deployment.id, "pending", "deploying", {
            imageRef: project.source.image,
            ...(project.containerPort ? { containerPort: project.containerPort } : {}),
          })
        ) {
          log.info({ image: project.source.image }, "deployment started");
        }
        return;
      case "building":
        if (!this.builds.has(deployment.id)) this.startBuild(project, deployment, log);
        return;
      case "deploying":
        return this.deploying(project, deployment, log);
      default:
        return;
    }
  }

  private startBuild(project: ProjectRecord, deployment: DeploymentRecord, log: Logger): void {
    if (project.source.type !== "repo") return;
    const source = project.source;
    const abort = new AbortController();
    const timeout = AbortSignal.timeout(this.options.buildTimeoutMs);
    const signal = AbortSignal.any([abort.signal, timeout]);

    let output = "";
    let dirty = false;
    const flush = async () => {
      if (!dirty) return;
      dirty = false;
      await this.repository.setBuildLog(deployment.id, output).catch((error) => {
        log.warn({ err: errorSummary(error) }, "could not save build log");
      });
    };
    const flusher = setInterval(() => void flush(), this.options.logFlushMs ?? 1_000);

    const fail = async (reason: string) => {
      output += `\n==> Failed: ${reason}\n`;
      dirty = true;
      if (
        await this.repository.transition(deployment.id, "building", "failed", {
          failureReason: reason,
        })
      ) {
        log.warn({ reason }, "build failed");
      }
    };

    const run = async () => {
      log.info({ repoUrl: source.repoUrl, branch: source.branch }, "build started");
      try {
        const result = await this.builder.build({
          projectId: project.id,
          deploymentId: deployment.id,
          repoUrl: source.repoUrl,
          branch: source.branch,
          dockerfilePath: source.dockerfilePath,
          composeService: source.composeService,
          env: project.env,
          signal,
          onLog: (text) => {
            output = (output + text).slice(-BUILD_LOG_MAX_CHARS);
            dirty = true;
          },
        });

        const port = project.containerPort ?? result.exposedPort;
        if (!port) {
          return await fail(
            result.compose
              ? `Service ${result.compose.publicService} in ${result.compose.file} has no ports or expose entry and its Dockerfile no EXPOSE, so the port it listens on is unknown. Set the container port and deploy again.`
              : `${result.dockerfilePath} has no EXPOSE instruction, so the port the app listens on is unknown. Set the container port and deploy again.`,
          );
        }
        output += `==> The app will listen on port ${port}${project.containerPort ? " (set by you)" : result.compose ? " (from the compose file)" : " (from EXPOSE)"}\n`;
        dirty = true;
        if (
          await this.repository.transition(deployment.id, "building", "deploying", {
            imageRef: result.image,
            commitSha: result.commitSha,
            dockerfilePath: result.dockerfilePath,
            contextPath: result.contextPath,
            containerPort: port,
            ...(result.compose ? { compose: result.compose } : {}),
          })
        ) {
          log.info(
            { image: result.image, commit: result.commitSha, dockerfile: result.dockerfilePath },
            "build finished",
          );
        }
      } catch (error) {
        if (timeout.aborted) {
          const minutes = Math.round(this.options.buildTimeoutMs / 60_000);
          await fail(`The build did not finish within ${minutes} min.`);
        } else if (abort.signal.aborted) {
          log.info("build interrupted");
        } else if (error instanceof DeployError) {
          await fail(error.reason);
        } else {
          log.error({ err: errorSummary(error) }, "build crashed");
          await fail(`The build failed unexpectedly: ${errorSummary(error)}`);
        }
      } finally {
        clearInterval(flusher);
        await flush();
        this.builds.delete(deployment.id);
      }
    };

    this.builds.set(deployment.id, { projectId: project.id, abort, done: run() });
  }

  private appSpec(project: ProjectRecord, deployment: DeploymentRecord): AppSpec {
    const containerPort = deployment.containerPort ?? project.containerPort!;
    return {
      projectId: project.id,
      deploymentId: deployment.id,
      image: deployment.imageRef!,
      containerPort,
      env: deployment.compose ? {} : { [PORT_ENV_VAR]: String(containerPort), ...project.env },
      publicPort: project.assignedPort,
      pull: project.source.type === "image",
      ...(deployment.compose ? { compose: deployment.compose } : {}),
    };
  }

  private async deploying(
    project: ProjectRecord,
    deployment: DeploymentRecord,
    log: Logger,
  ): Promise<void> {
    const spec = this.appSpec(project, deployment);

    const fail = async (reason: string) => {
      const state = await this.runtime.inspect(project.id);
      if (state.state !== "missing" && state.deploymentId === deployment.id) {
        await this.runtime.remove(project.id);
      }
      if (
        await this.repository.transition(deployment.id, "deploying", "failed", {
          failureReason: reason,
        })
      ) {
        log.warn({ reason }, "deployment failed");
        await this.restorePrevious(project, deployment, log);
      }
    };

    const deployStart = (deployment.deployStartedAt ?? deployment.createdAt).getTime();
    if (this.now() - deployStart > this.options.deployTimeoutMs) {
      const minutes = Math.round(this.options.deployTimeoutMs / 60_000);
      return fail(`The deployment did not finish within ${minutes} min.`);
    }

    const state = await this.runtime.inspect(project.id);

    if (state.state === "missing" || state.deploymentId !== deployment.id) {
      log.info({ image: spec.image, port: spec.containerPort }, "starting app");
      try {
        await this.runtime.deploy(spec);
      } catch (error) {
        if (error instanceof DeployError) return fail(error.reason);
        throw error;
      }
      return;
    }

    const crashLimit = deployment.compose ? COMPOSE_RESTARTS_ALLOWED : 0;
    if (
      state.state === "exited" ||
      (state.state === "restarting" && !deployment.compose) ||
      state.restartCount > crashLimit
    ) {
      return fail(
        `The app exited${state.exitCode !== null ? ` with code ${state.exitCode}` : ""} right after starting. Check that the image runs on its own.`,
      );
    }

    if (state.state === "running") {
      const healthy = await this.router.probe({
        projectId: project.id,
        containerPort: spec.containerPort,
        publicPort: project.assignedPort,
        healthCheckPath: project.healthCheckPath,
      });
      if (healthy) {
        if (await this.repository.transition(deployment.id, "deploying", "live")) {
          log.info(
            { url: this.router.urlFor({ name: project.name, publicPort: project.assignedPort }) },
            "deployment live",
          );
        }
        return;
      }
    }

    const startedAt = state.startedAt?.getTime() ?? deployStart;
    if (this.now() - startedAt > this.options.healthTimeoutMs) {
      const seconds = Math.round(this.options.healthTimeoutMs / 1000);
      return fail(
        `The app did not answer on port ${spec.containerPort} at ${project.healthCheckPath} within ${seconds} s. Check the container port.`,
      );
    }
  }

  private async reconcile(project: ProjectRecord, live: DeploymentRecord): Promise<void> {
    const log = this.logger.child({ projectId: project.id, deploymentId: live.id });
    const state = await this.runtime.inspect(project.id);

    if (project.desiredState === "stopped") {
      this.activity.delete(project.id);
      if (state.state === "running" || state.state === "restarting" || state.state === "starting") {
        await this.runtime.stop(project.id);
        log.info({ reason: project.stopReason }, "app stopped");
      }
      return;
    }

    if (state.state === "missing" || state.state === "exited" || state.deploymentId !== live.id) {
      const now = this.now();
      const last = this.restartAttempts.get(project.id) ?? 0;
      if (now - last < (this.options.restartBackoffMs ?? 30_000)) return;
      this.restartAttempts.set(project.id, now);
      log.info({ state: state.state }, "starting the live version");
      try {
        await this.runtime.start({ ...this.appSpec(project, live), pull: false });
      } catch (error) {
        log.warn({ err: errorSummary(error) }, "could not start the live version; will retry");
      }
      return;
    }
    this.restartAttempts.delete(project.id);
    if (state.state === "running") await this.checkIdle(project, log);
  }

  private async checkIdle(project: ProjectRecord, log: Logger): Promise<void> {
    const idleTimeoutMs = this.options.idleTimeoutMs ?? 0;
    if (idleTimeoutMs <= 0) return;
    const now = this.now();
    const seen = this.activity.get(project.id);
    if (seen && now - seen.checkedAt < (this.options.activityIntervalMs ?? 60_000)) return;

    const bytes = await this.runtime.receivedBytes(project.id);
    if (bytes === null) return;
    let activeAt = Math.max(seen?.activeAt ?? 0, project.lastActiveAt.getTime());
    if (seen && bytes !== seen.bytes) {
      activeAt = now;
      await this.repository.markActive(project.id, new Date(now));
    }
    this.activity.set(project.id, { bytes, checkedAt: now, activeAt });

    if (now - activeAt >= idleTimeoutMs) {
      this.activity.delete(project.id);
      if (await this.repository.setDesiredState(project.id, "stopped", "idle")) {
        await this.runtime.stop(project.id);
        log.info(
          { idleMinutes: Math.round((now - activeAt) / 60_000) },
          "app stopped after being idle",
        );
      }
    }
  }

  private async restorePrevious(
    project: ProjectRecord,
    failed: DeploymentRecord,
    log: Logger,
  ): Promise<void> {
    const live = (await this.repository.get(project.id))?.live;
    if (!live || live.id === failed.id || !live.imageRef) return;
    try {
      await this.runtime.deploy({ ...this.appSpec(project, live), pull: false });
      log.info({ liveDeploymentId: live.id }, "previous version restored");
    } catch (error) {
      log.error(
        { liveDeploymentId: live.id, err: errorSummary(error) },
        "could not restore the previous version",
      );
    }
  }

  private async removeProject(project: ProjectRecord): Promise<void> {
    for (const build of this.builds.values()) {
      if (build.projectId === project.id) build.abort.abort();
    }
    const deployments = await this.repository.listDeployments(project.id, 1_000);
    const images = deployments.flatMap((deployment) =>
      deployment.compose
        ? deployment.compose.services.filter((s) => !s.pull).map((s) => s.image)
        : project.source.type === "repo" && deployment.imageRef
        ? [deployment.imageRef]
        : [],
    );
    await this.runtime.remove(project.id);
    await this.runtime.removeData(project.id);
    for (const image of new Set(images)) await this.runtime.removeImage(image);
    await this.repository.remove(project.id);
    this.activity.delete(project.id);
    this.restartAttempts.delete(project.id);
    this.logger.info({ projectId: project.id, name: project.name }, "project deleted");
  }
}