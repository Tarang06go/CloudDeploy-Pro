import { randomUUID } from "node:crypto";
import type { ProjectRecord, DeploymentRecord, DeploymentStatus, ComposePlan, ProjectSource, DesiredState, StopReason } from "@cloud-platform/contracts";

export function createTestProject(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  const now = new Date();
  return {
    id: randomUUID(),
    name: "test-project",
    source: { type: "repo", repoUrl: "https://github.com/owner/repo" },
    containerPort: null,
    healthCheckPath: "/",
    env: {},
    assignedPort: 8001,
    desiredState: "running",
    stopReason: null,
    lastActiveAt: now,
    deletedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function createTestDeployment(overrides: Partial<DeploymentRecord> = {}): DeploymentRecord {
  const now = new Date();
  return {
    id: randomUUID(),
    projectId: randomUUID(),
    status: "pending",
    imageRef: null,
    commitSha: null,
    dockerfilePath: null,
    contextPath: null,
    containerPort: null,
    compose: null,
    rollbackOf: null,
    failureReason: null,
    createdAt: now,
    updatedAt: now,
    startedAt: null,
    deployStartedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

export function createTestComposePlan(overrides: Partial<ComposePlan> = {}): ComposePlan {
  return {
    file: "compose.yaml",
    publicService: "web",
    services: [
      {
        name: "web",
        image: "localhost/test-web:latest",
        pull: false,
        command: null,
        entrypoint: null,
        env: {},
        volumes: [],
        tmpVolumes: [],
        workingDir: null,
        user: null,
        restart: "unless-stopped",
        dependsOn: [],
        httpPort: 3000,
      },
    ],
    ...overrides,
  };
}

export function createTestSource(type: "repo" | "image" = "repo"): ProjectSource {
  if (type === "repo") {
    return { type: "repo", repoUrl: "https://github.com/owner/repo", branch: "main" };
  }
  return { type: "image", image: "nginx:alpine" };
}

export function assertValidTransition(from: DeploymentStatus, to: DeploymentStatus): void {
  const valid: Record<DeploymentStatus, DeploymentStatus[]> = {
    pending: ["building", "deploying", "failed", "cancelled"],
    building: ["deploying", "failed", "cancelled"],
    deploying: ["live", "failed", "cancelled"],
    live: ["superseded"],
    failed: [],
    superseded: [],
    cancelled: [],
  };
  if (!valid[from].includes(to)) {
    throw new Error(`Invalid transition: ${from} -> ${to}`);
  }
}

export function createTestProjectUpdate(): Partial<ProjectRecord> {
  return {
    containerPort: 3000,
    healthCheckPath: "/health",
    env: { TEST: "value" },
  };
}