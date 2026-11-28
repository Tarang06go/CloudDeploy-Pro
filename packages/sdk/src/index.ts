import type {
  JobHandler,
  JobSubmitRequest,
  JobSubmitResponse,
  JobView,
  ListJobsResponse,
  JobInput,
  JobOutput,
} from "@cloud-platform/contracts";

export interface CloudDeployClientOptions {
  baseUrl: string;
  projectId: string;
  fetch?: typeof fetch;
}

export class CloudDeployClient {
  private readonly baseUrl: string;
  private readonly projectId: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: CloudDeployClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.projectId = options.projectId;
    this.fetchFn = options.fetch ?? fetch;
  }

  private async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}/api/projects/${this.projectId}${path}`;
    const res = await this.fetchFn(url, {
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

  async submitJob(input: JobSubmitRequest): Promise<JobSubmitResponse> {
    return this.request<JobSubmitResponse>("/jobs", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async listJobs(cursor?: string, limit = 20): Promise<ListJobsResponse> {
    const params = new URLSearchParams();
    if (cursor) params.set("cursor", cursor);
    params.set("limit", String(limit));
    return this.request<ListJobsResponse>(`/jobs?${params}`);
  }

  async getJob(jobId: string): Promise<JobView> {
    return this.request<JobView>(`/jobs/${jobId}`);
  }

  async waitForJob(jobId: string, options: { intervalMs?: number; timeoutMs?: number } = {}): Promise<JobView> {
    const { intervalMs = 2000, timeoutMs = 60000 } = options;
    const start = Date.now();

    while (Date.now() - start < timeoutMs) {
      const job = await this.getJob(jobId);
      if (job.status === "completed" || job.status === "failed" || job.status === "dead_letter") {
        return job;
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(`Job ${jobId} did not complete within ${timeoutMs}ms`);
  }

  async uploadAndProcess(
    file: File | Blob,
    handler: JobHandler,
    params: Record<string, unknown> = {},
    options: { onProgress?: (progress: number) => void } = {},
  ): Promise<JobView> {
    const idempotencyKey = crypto.randomUUID();

    const submitRes = await this.submitJob({
      idempotencyKey,
      handler,
      params,
      input: {
        key: "", // Will be filled after upload
        filename: file instanceof File ? file.name : "upload",
        contentType: file instanceof File ? file.type : "application/octet-stream",
        size: file.size,
      },
    });

    if (!submitRes.uploadUrl) {
      throw new Error("No upload URL returned from server");
    }

    await this.uploadToPresignedUrl(submitRes.uploadUrl, submitRes.uploadFields, file, options.onProgress);

    const job = await this.waitForJob(submitRes.jobId);
    return job;
  }

  private async uploadToPresignedUrl(
    url: string,
    fields: Record<string, string>,
    file: File | Blob,
    onProgress?: (progress: number) => void,
  ): Promise<void> {
    const formData = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      formData.append(key, value);
    }
    formData.append("file", file);

    const res = await this.fetchFn(url, {
      method: "POST",
      body: formData,
    });

    if (!res.ok) {
      throw new Error(`Upload failed: ${res.statusText}`);
    }
  }
}

export function createClient(baseUrl: string, projectId: string): CloudDeployClient {
  return new CloudDeployClient({ baseUrl, projectId });
}

export type {
  JobHandler,
  JobSubmitRequest,
  JobSubmitResponse,
  JobView,
  ListJobsResponse,
  JobInput,
  JobOutput,
} from "@cloud-platform/contracts";