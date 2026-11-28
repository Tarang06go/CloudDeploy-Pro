import type {
  CreateProjectRequest,
  CreateProjectResponse,
  ListProjectsResponse,
  ProjectView,
  DeploymentView,
  ListDeploymentsResponse,
  BuildLogResponse,
  RuntimeLogResponse,
  UpdateProjectRequest,
  RollbackRequest,
  JobSubmitRequest,
  JobSubmitResponse,
  JobView,
  ListJobsResponse,
} from "@cloud-platform/contracts";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

export const apiBaseUrl = API_BASE_URL;

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
    },
    credentials: "include",
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: { message: res.statusText } }));
    throw new Error(error.error?.message ?? `Request failed with ${res.status}`);
  }

  if (res.status === 204) return {} as T;
  return res.json();
}

export async function listProjects(): Promise<ProjectView[]> {
  const data = await request<ListProjectsResponse>("/api/projects");
  return data.projects;
}

export async function createProject(input: CreateProjectRequest): Promise<CreateProjectResponse> {
  return request<CreateProjectResponse>("/api/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function getProject(id: string): Promise<ProjectView> {
  return request<ProjectView>(`/api/projects/${id}`);
}

export async function updateProject(id: string, input: UpdateProjectRequest): Promise<ProjectView> {
  return request<ProjectView>(`/api/projects/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export async function setDesiredState(
  id: string,
  state: "running" | "stopped",
  reason: "user" | "idle" | null,
): Promise<ProjectView> {
  return request<ProjectView>(`/api/projects/${id}/${state}`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export async function redeploy(id: string): Promise<DeploymentView> {
  return request<DeploymentView>(`/api/projects/${id}/deployments`, { method: "POST" });
}

export async function rollback(id: string, input: RollbackRequest): Promise<DeploymentView> {
  return request<DeploymentView>(`/api/projects/${id}/rollback`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function listDeployments(projectId: string): Promise<DeploymentView[]> {
  const data = await request<ListDeploymentsResponse>(`/api/projects/${projectId}/deployments`);
  return data.deployments;
}

export async function getDeployment(id: string): Promise<DeploymentView> {
  return request<DeploymentView>(`/api/deployments/${id}`);
}

export async function getBuildLog(id: string): Promise<BuildLogResponse> {
  return request<BuildLogResponse>(`/api/deployments/${id}/logs`);
}

export async function getRuntimeLogs(
  projectId: string,
  service: string | null,
  tail: number,
): Promise<RuntimeLogResponse> {
  const params = new URLSearchParams();
  if (service) params.set("service", service);
  params.set("tail", String(tail));
  return request<RuntimeLogResponse>(`/api/projects/${projectId}/logs?${params}`);
}

export async function deleteProject(id: string): Promise<void> {
  await request(`/api/projects/${id}`, { method: "DELETE" });
}

export async function submitJob(projectId: string, input: JobSubmitRequest): Promise<JobSubmitResponse> {
  return request<JobSubmitResponse>(`/api/projects/${projectId}/jobs`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function listJobs(projectId: string, cursor?: string, limit = 20): Promise<ListJobsResponse> {
  const params = new URLSearchParams();
  if (cursor) params.set("cursor", cursor);
  params.set("limit", String(limit));
  return request<ListJobsResponse>(`/api/projects/${projectId}/jobs?${params}`);
}

export async function getJob(projectId: string, jobId: string): Promise<JobView> {
  return request<JobView>(`/api/projects/${projectId}/jobs/${jobId}`);
}

export function describeSource(source: ProjectView["source"]): string {
  if (source.type === "image") return source.image;
  return `${source.repoUrl}${source.branch ? `@${source.branch}` : ""}`;
}

export function isSettling(status: ProjectView["status"]): boolean {
  return ["pending", "building", "deploying"].includes(status);
}