import type {
  JobSubmitRequest,
  JobSubmitResponse,
  JobView,
  ListJobsResponse,
} from '@cloud-platform/contracts';
export type {
  JobView,
  JobSubmitRequest,
  JobSubmitResponse,
  ListJobsResponse,
} from '@cloud-platform/contracts';
export interface CloudDeployClientOptions {
  baseUrl: string;
  projectId: string;
  token?: string;
  fetch?: typeof fetch;
}
export class CloudDeployClient {
  private readonly fetchFn: typeof fetch;
  private readonly prefix: string;
  constructor(private readonly options: CloudDeployClientOptions) {
    this.prefix =
      options.baseUrl.replace(/\/$/, '') +
      '/api/projects/' +
      encodeURIComponent(options.projectId) +
      '/jobs';
    this.fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
  }
  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchFn(this.prefix + path, {
      ...init,
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        ...(this.options.token ? { authorization: 'Bearer ' + this.options.token } : {}),
        ...init.headers,
      },
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({}));
      throw Error(error?.error?.message ?? 'Jobs API returned ' + res.status);
    }
    return res.json();
  }
  submitJob(input: JobSubmitRequest) {
    return this.request<JobSubmitResponse>('', { method: 'POST', body: JSON.stringify(input) });
  }
  listJobs(cursor?: string) {
    return this.request<ListJobsResponse>(cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
  }
  getJob(id: string) {
    return this.request<JobView>('/' + encodeURIComponent(id));
  }
  async upload(file: File, idempotencyKey = crypto.randomUUID()) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
    const sha256 = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
    const contentType = file.type;
    if (contentType !== 'image/png' && contentType !== 'image/jpeg' && contentType !== 'image/webp')
      throw Error('Choose a PNG, JPEG or WebP image');
    const result = await this.submitJob({
      idempotencyKey,
      handler: 'thumbnail',
      input: { filename: file.name, contentType, size: file.size, sha256 },
    });
    if (result.uploadUrl && result.uploadFields) {
      const form = new FormData();
      for (const [key, value] of Object.entries(result.uploadFields)) form.append(key, value);
      form.append('file', file);
      const uploaded = await this.fetchFn(result.uploadUrl, { method: 'POST', body: form });
      if (!uploaded.ok) throw Error('Upload returned ' + uploaded.status);
      await this.request('/' + result.jobId + '/dispatch', { method: 'POST', body: '{}' });
    }
    return result.jobId;
  }
  async waitForJob(
    id: string,
    {
      intervalMs = 500,
      timeoutMs = 120000,
      onUpdate,
    }: { intervalMs?: number; timeoutMs?: number; onUpdate?: (job: JobView) => void } = {}
  ) {
    const end = Date.now() + timeoutMs;
    do {
      const job = await this.getJob(id);
      onUpdate?.(job);
      if (['completed', 'failed', 'dead_letter'].includes(job.status)) return job;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    } while (Date.now() < end);
    throw Error('Timed out waiting for thumbnail');
  }
  async uploadAndProcess(file: File) {
    return this.waitForJob(await this.upload(file));
  }
}
export const createClient = (baseUrl: string, projectId: string) =>
  new CloudDeployClient({ baseUrl, projectId });
