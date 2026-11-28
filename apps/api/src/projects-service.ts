import { randomUUID } from "node:crypto";
import {
  createProjectRequestSchema,
  updateProjectRequestSchema,
  rollbackRequestSchema,
  jobSubmitSchema,
  type CreateProjectInput,
  type UpdateProjectInput,
  type RollbackRequest,
  type JobSubmitInput,
  type JobHandler,
  type ProjectView,
  type DeploymentView,
  type JobView,
  type ListJobsResponse,
} from "@cloud-platform/contracts";
import type { ProjectRepository, DeploymentRecord } from "@cloud-platform/platform";
import { createLogger } from "@cloud-platform/platform";

const logger = createLogger("projects-service");

function toProjectView(entry: { project: any; latest: any; live: any }): ProjectView {
  const { project, latest, live } = entry;
  const status = project.deletedAt ? "deleting" : project.desiredState === "stopped" ? "stopped" : latest?.status ?? "pending";
  const url = live
    ? `http://${project.name}.${project.assignedPort}` // Will be replaced by router
    : `http://${project.name}.${project.assignedPort}`;

  return {
    id: project.id,
    name: project.name,
    source: project.source,
    containerPort: project.containerPort,
    healthCheckPath: project.healthCheckPath,
    env: project.env,
    url,
    serviceUrls: {},
    status,
    desiredState: project.desiredState,
    stopReason: project.stopReason,
    lastActiveAt: project.lastActiveAt.toISOString(),
    latestDeployment: latest ? toDeploymentView(latest) : null,
    liveDeployment: live ? toDeploymentView(live) : null,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}

function toDeploymentView(d: DeploymentRecord): DeploymentView {
  return {
    id: d.id,
    projectId: d.projectId,
    status: d.status,
    imageRef: d.imageRef,
    commitSha: d.commitSha,
    dockerfilePath: d.dockerfilePath,
    compose: d.compose
      ? { file: d.compose.file, publicService: d.compose.publicService, services: d.compose.services.map((s) => s.name) }
      : null,
    containerPort: d.containerPort,
    rollbackOf: d.rollbackOf,
    failureReason: d.failureReason,
    createdAt: d.createdAt.toISOString(),
    startedAt: d.startedAt?.toISOString() ?? null,
    finishedAt: d.finishedAt?.toISOString() ?? null,
  };
}

export class ProjectsService {
  constructor(
    private readonly repository: ProjectRepository,
    private readonly controller: { createDeployment: (projectId: string, rollbackOf?: DeploymentRecord) => Promise<DeploymentRecord | null> },
    private readonly router: { urlFor: (project: { name: string; publicPort: number }, service?: string) => string },
  ) {}

  async createProject(input: CreateProjectInput): Promise<{ project: ProjectView; deployment: DeploymentView }> {
    const validated = createProjectRequestSchema.parse(input);
    const { project, deployment } = await this.repository.create(validated, {
      portRange: { min: 8001, max: 8050 },
      maxProjects: 10,
    });
    const fullProject = await this.repository.get(project.id);
    return {
      project: toProjectView(fullProject!),
      deployment: toDeploymentView(deployment),
    };
  }

  async listProjects(): Promise<ProjectView[]> {
    const entries = await this.repository.list();
    return entries.map(toProjectView);
  }

  async getProject(id: string): Promise<ProjectView | null> {
    const entry = await this.repository.get(id);
    return entry ? toProjectView(entry) : null;
  }

  async updateProject(id: string, input: UpdateProjectInput): Promise<ProjectView | null> {
    const validated = updateProjectRequestSchema.parse(input);
    const updated = await this.repository.update(id, validated);
    if (!updated) return null;
    const entry = await this.repository.get(id);
    return entry ? toProjectView(entry) : null;
  }

  async setDesiredState(id: string, state: "running" | "stopped", reason: "user" | "idle" | null): Promise<ProjectView | null> {
    const updated = await this.repository.setDesiredState(id, state, reason);
    if (!updated) return null;
    const entry = await this.repository.get(id);
    return entry ? toProjectView(entry) : null;
  }

  async redeploy(id: string): Promise<DeploymentView> {
    const project = await this.repository.get(id);
    if (!project) throw new Error("Project not found");
    const deployment = await this.controller.createDeployment(id);
    if (!deployment) throw new Error("Deployment in progress or project not found");
    return toDeploymentView(deployment);
  }

  async rollback(id: string, input: RollbackRequest): Promise<DeploymentView> {
    const validated = rollbackRequestSchema.parse(input);
    const project = await this.repository.get(id);
    if (!project) throw new Error("Project not found");
    const rollbackOf = await this.repository.getDeployment(validated.deploymentId);
    if (!rollbackOf) throw new Error("Rollback target not found");
    if (!rollbackOf.imageRef) throw new Error("Rollback target has no image");
    const deployment = await this.controller.createDeployment(id, rollbackOf);
    if (!deployment) throw new Error("Deployment in progress or project not found");
    return toDeploymentView(deployment);
  }

  async listDeployments(projectId: string): Promise<DeploymentView[]> {
    const deployments = await this.repository.listDeployments(projectId);
    return deployments.map(toDeploymentView);
  }

  async getDeployment(id: string): Promise<DeploymentView | null> {
    const deployment = await this.repository.getDeployment(id);
    return deployment ? toDeploymentView(deployment) : null;
  }

  async getBuildLog(id: string): Promise<{ deploymentId: string; status: string; log: string; truncated: boolean }> {
    const deployment = await this.repository.getDeployment(id);
    if (!deployment) throw new Error("Deployment not found");
    const log = await this.repository.getBuildLog(id);
    return {
      deploymentId: id,
      status: deployment.status,
      log: log ?? "",
      truncated: (log?.length ?? 0) >= 256 * 1024,
    };
  }

  async getRuntimeLogs(projectId: string, service: string | null, tail: number): Promise<{
    projectId: string;
    service: string | null;
    services: string[];
    log: string;
  }> {
    // This would be implemented with the runtime
    return { projectId, service, services: [], log: "" };
  }

  async deleteProject(id: string): Promise<void> {
    await this.repository.markDeleted(id);
    // Controller will handle cleanup
  }

  // Job methods
  async submitJob(projectId: string, input: JobSubmitInput): Promise<{ jobId: string; status: string; uploadUrl: string; uploadFields: Record<string, string> }> {
    const validated = jobSubmitSchema.parse(input);

    // Check idempotency
    // TODO: Implement idempotency check with DynamoDB

    // Generate presigned URL for S3 upload
    // TODO: Implement S3 presigned URL generation

    return {
      jobId: randomUUID(),
      status: "pending",
      uploadUrl: "https://example.com/presigned-url",
      uploadFields: {},
    };
  }

  async getJob(projectId: string, jobId: string): Promise<JobView | null> {
    // TODO: Implement DynamoDB query
    return null;
  }

  async listJobs(projectId: string, cursor?: string, limit = 20): Promise<ListJobsResponse> {
    // TODO: Implement DynamoDB query
    return { jobs: [], nextCursor: null };
  }
}