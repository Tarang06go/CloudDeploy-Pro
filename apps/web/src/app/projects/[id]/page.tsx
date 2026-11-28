"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  type ProjectView,
  type DeploymentView,
  type JobView,
  isSettling,
  describeSource,
} from "@cloud-platform/contracts";
import { apiBaseUrl, getProject, listDeployments, getBuildLog, getRuntimeLogs, redeploy, rollback, setDesiredState, deleteProject, submitJob, listJobs, updateProject } from "@/lib/api";
import { StatusPill } from "../status-pill";

const POLL_MS = 2_000;

export default function ProjectPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.id as string;

  const [project, setProject] = useState<ProjectView | null>(null);
  const [deployments, setDeployments] = useState<DeploymentView[]>([]);
  const [jobs, setJobs] = useState<JobView[]>([]);
  const [activeTab, setActiveTab] = useState<"overview" | "deployments" | "logs" | "settings" | "jobs">("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [buildLog, setBuildLog] = useState<{ deploymentId: string; log: string } | null>(null);
  const [runtimeLog, setRuntimeLog] = useState<{ service: string | null; log: string; services: string[] } | null>(null);
  const [selectedDeployment, setSelectedDeployment] = useState<DeploymentView | null>(null);

  // Settings form state
  const [settings, setSettings] = useState({
    containerPort: "",
    healthCheckPath: "/",
    env: "",
  });
  const [saving, setSaving] = useState(false);

  // Job form state
  const [jobHandler, setJobHandler] = useState<"image_resize" | "image_compress" | "thumbnail" | "format_convert">("image_resize");
  const [jobParams, setJobParams] = useState("{}");
  const [jobFile, setJobFile] = useState<File | null>(null);
  const [submittingJob, setSubmittingJob] = useState(false);

  async function loadProject() {
    try {
      const data = await getProject(projectId);
      setProject(data);
      setSettings({
        containerPort: data.containerPort?.toString() ?? "",
        healthCheckPath: data.healthCheckPath,
        env: Object.entries(data.env).map(([k, v]) => `${k}=${v}`).join("\n"),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load project");
    }
  }

  async function loadDeployments() {
    try {
      const data = await listDeployments(projectId);
      setDeployments(data);
    } catch (err) {
      console.error("Failed to load deployments", err);
    }
  }

  async function loadJobs() {
    try {
      const data = await listJobs(projectId);
      setJobs(data.jobs);
    } catch (err) {
      console.error("Failed to load jobs", err);
    }
  }

  async function refresh() {
    await Promise.all([loadProject(), loadDeployments(), loadJobs()]);
    setLoading(false);
  }

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [projectId]);

  const handleStart = () => setDesiredState(projectId, "running", null).then(refresh);
  const handleStop = () => setDesiredState(projectId, "stopped", "user").then(refresh);
  const handleRedeploy = () => redeploy(projectId).then(refresh);
  const handleRollback = (deploymentId: string) => rollback(projectId, { deploymentId }).then(refresh);
  const handleDelete = async () => {
    if (confirm("Delete this project? This will stop the app and remove all its data.")) {
      await deleteProject(projectId);
      router.push("/");
    }
  };

  const handleViewBuildLog = async (deployment: DeploymentView) => {
    setSelectedDeployment(deployment);
    try {
      const log = await getBuildLog(deployment.id);
      setBuildLog({ deploymentId: deployment.id, log: log.log });
    } catch (err) {
      setBuildLog({ deploymentId: deployment.id, log: "Failed to load build log" });
    }
  };

  const handleViewRuntimeLog = async (service: string | null) => {
    if (!project) return;
    try {
      const log = await getRuntimeLogs(projectId, service, 200);
      setRuntimeLog({ service: log.service, log: log.log, services: log.services });
    } catch (err) {
      setRuntimeLog({ service, log: "Failed to load runtime log", services: [] });
    }
  };

  const handleSettingsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const env: Record<string, string> = {};
      for (const line of settings.env.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq > 0) env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1);
      }
      await updateProject(projectId, {
        containerPort: settings.containerPort ? Number(settings.containerPort) : null,
        healthCheckPath: settings.healthCheckPath,
        env,
      });
      await refresh();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleJobSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jobFile) return alert("Please select a file");
    setSubmittingJob(true);
    try {
      const params = JSON.parse(jobParams || "{}");
      const formData = new FormData();
      formData.append("file", jobFile);
      // In a real implementation, this would use the presigned URL from submitJob
      // For now, we'll show a placeholder
      alert("Job submission requires presigned URL flow. This is a placeholder.");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to submit job");
    } finally {
      setSubmittingJob(false);
    }
  };

  if (loading) {
    return (
      <main className="shell">
        <section className="hero">
          <div className="card" style={{ textAlign: "center" }}>
            <div className="status-pill status-pending" style={{ margin: "0 auto" }}>Loading…</div>
          </div>
        </section>
      </main>
    );
  }

  if (error || !project) {
    return (
      <main className="shell">
        <section className="hero">
          <div className="card">
            <h2>Project not found</h2>
            <p className="muted">{error ?? "Unknown error"}</p>
            <Link href="/" style={{ marginTop: "1rem", display: "inline-block" }}>
              ← Back to dashboard
            </Link>
          </div>
        </section>
      </main>
    );
  }

  const liveDeployment = project.liveDeployment;
  const latestDeployment = project.latestDeployment;

  return (
    <main className="shell">
      <section className="hero">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "1.5rem" }}>
          <div>
            <Link href="/" className="muted" style={{ fontSize: "0.875rem" }}>
              ← Dashboard
            </Link>
            <h1 style={{ marginTop: "0.5rem", fontSize: "1.75rem" }}>{project.name}</h1>
            <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginTop: "0.5rem" }}>
              <StatusPill status={project.status} />
              <span className="muted mono">{describeSource(project.source)}</span>
              <span className="muted">Port: {project.assignedPort}</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            {project.desiredState === "running" ? (
              <button onClick={handleStop} style={{ background: "#fef2f2", color: "#991b1b", border: "1px solid #fecaca" }}>
                Stop
              </button>
            ) : (
              <button onClick={handleStart} style={{ background: "#dcfce7", color: "#166534", border: "1px solid #bbf7d0" }}>
                Start
              </button>
            )}
            <button onClick={handleRedeploy} disabled={isSettling(project.status)}>Redeploy</button>
            <button onClick={handleDelete} style={{ background: "#fef2f2", color: "#991b1b", border: "1px solid #fecaca" }}>
              Delete
            </button>
          </div>
        </div>

        {liveDeployment && (
          <div className="card" style={{ marginBottom: "1.5rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <p className="muted" style={{ marginBottom: "0.25rem" }}>Live URL</p>
                <a href={project.url} target="_blank" rel="noreferrer" className="url" style={{ fontSize: "1.125rem" }}>
                  {project.url.replace(/^https?:\/\//, "")} ↗
                </a>
              </div>
              {project.serviceUrls && Object.keys(project.serviceUrls).length > 0 && (
                <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
                  {Object.entries(project.serviceUrls).map(([name, url]) => (
                    <a key={name} href={url} target="_blank" rel="noreferrer" className="url" style={{ fontSize: "0.875rem" }}>
                      {name}: {url.replace(/^https?:\/\//, "")} ↗
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="tabs-container">
          {[
            { id: "overview", label: "Overview" },
            { id: "deployments", label: "Deployments" },
            { id: "logs", label: "Logs" },
            { id: "settings", label: "Settings" },
            { id: "jobs", label: "Jobs" },
          ].map((tab) => (
            <button
              key={tab.id}
              className={`tab-btn ${activeTab === tab.id ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id as any)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "overview" && (
          <div className="card">
            <div className="metrics-grid">
              <div className="metric-card">
                <div className="metric-label">Status</div>
                <div className="metric-value">
                  <StatusPill status={project.status} />
                </div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Desired State</div>
                <div className="metric-value">{project.desiredState}</div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Assigned Port</div>
                <div className="metric-value">{project.assignedPort}</div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Created</div>
                <div className="metric-value" style={{ fontSize: "1rem" }}>{new Date(project.createdAt).toLocaleDateString()}</div>
              </div>
            </div>

            <div style={{ marginTop: "1.5rem" }}>
              <h3 style={{ marginBottom: "0.75rem" }}>Latest Deployment</h3>
              {latestDeployment ? (
                <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "center" }}>
                  <StatusPill status={latestDeployment.status} />
                  <span className="mono">{latestDeployment.id.slice(0, 8)}</span>
                  {latestDeployment.commitSha && <span className="muted mono">{latestDeployment.commitSha.slice(0, 7)}</span>}
                  {latestDeployment.imageRef && <span className="muted mono">{latestDeployment.imageRef}</span>}
                  <button onClick={() => handleViewBuildLog(latestDeployment)} style={{ marginLeft: "auto" }}>
                    View Build Log
                  </button>
                </div>
              ) : (
                <p className="muted">No deployments yet</p>
              )}
            </div>

            {project.status === "failed" && latestDeployment?.failureReason && (
              <div className="error" style={{ marginTop: "1rem" }}>
                <strong>Failure Reason:</strong> {latestDeployment.failureReason}
              </div>
            )}
          </div>
        )}

        {activeTab === "deployments" && (
          <div className="card">
            {deployments.length === 0 ? (
              <p className="muted">No deployments yet</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #e2e8f0" }}>
                    <th style={{ padding: "0.75rem" }}>ID</th>
                    <th style={{ padding: "0.75rem" }}>Status</th>
                    <th style={{ padding: "0.75rem" }}>Commit</th>
                    <th style={{ padding: "0.75rem" }}>Image</th>
                    <th style={{ padding: "0.75rem" }}>Created</th>
                    <th style={{ padding: "0.75rem" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {deployments.map((deployment) => (
                    <tr key={deployment.id} style={{ borderBottom: "1px solid #e2e8f0" }}>
                      <td style={{ padding: "0.75rem" }} className="mono">{deployment.id.slice(0, 12)}</td>
                      <td style={{ padding: "0.75rem" }}><StatusPill status={deployment.status} /></td>
                      <td style={{ padding: "0.75rem" }} className="mono">{deployment.commitSha?.slice(0, 7) ?? "—"}</td>
                      <td style={{ padding: "0.75rem" }} className="mono">{deployment.imageRef?.slice(0, 40) ?? "—"}</td>
                      <td style={{ padding: "0.75rem" }} className="muted">{new Date(deployment.createdAt).toLocaleString()}</td>
                      <td style={{ padding: "0.75rem" }}>
                        <div style={{ display: "flex", gap: "0.5rem" }}>
                          <button onClick={() => handleViewBuildLog(deployment)} style={{ fontSize: "0.75rem" }}>Log</button>
                          {deployment.status === "live" || deployment.status === "superseded" ? (
                            <button onClick={() => handleRollback(deployment.id)} style={{ fontSize: "0.75rem" }}>Rollback</button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === "logs" && (
          <div className="card">
            {buildLog && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.5rem" }}>
                  <h3>Build Log: {selectedDeployment?.id.slice(0, 8)}</h3>
                  <button onClick={() => setBuildLog(null)}>Close</button>
                </div>
                <pre className="logs-container">{buildLog.log}</pre>
              </>
            )}
            {runtimeLog && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                  <h3>Runtime Log: {runtimeLog.service ?? "app"}</h3>
                  <select value={runtimeLog.service ?? ""} onChange={(e) => handleViewRuntimeLog(e.target.value || null)} style={{ marginRight: "1rem" }}>
                    {runtimeLog.services.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                  <button onClick={() => setRuntimeLog(null)}>Close</button>
                </div>
                <pre className="logs-container">{runtimeLog.log}</pre>
              </>
            )}
            {!buildLog && !runtimeLog && (
              <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
                {deployments.length > 0 && (
                  <div>
                    <h4>Build Logs</h4>
                    {deployments.map((d) => (
                      <button key={d.id} onClick={() => handleViewBuildLog(d)} style={{ display: "block", marginBottom: "0.25rem", textAlign: "left", padding: "0.5rem", background: "none", border: "1px solid #e2e8f0", borderRadius: "0.25rem", cursor: "pointer" }}>
                        <span className="mono">{d.id.slice(0, 8)}</span> - <StatusPill status={d.status} />
                      </button>
                    ))}
                  </div>
                )}
                {project.liveDeployment && (
                  <div>
                    <h4>Runtime Logs</h4>
                    <button onClick={() => handleViewRuntimeLog(null)} style={{ display: "block", marginBottom: "0.25rem", padding: "0.5rem", background: "none", border: "1px solid #e2e8f0", borderRadius: "0.25rem", cursor: "pointer" }}>
                      Main app
                    </button>
                    {project.serviceUrls && Object.keys(project.serviceUrls).map((name) => (
                      <button key={name} onClick={() => handleViewRuntimeLog(name)} style={{ display: "block", marginBottom: "0.25rem", padding: "0.5rem", background: "none", border: "1px solid #e2e8f0", borderRadius: "0.25rem", cursor: "pointer" }}>
                        {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "settings" && (
          <form className="card" onSubmit={handleSettingsSubmit}>
            <div className="grid">
              <label>
                Container Port
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={settings.containerPort}
                  onChange={(e) => setSettings({ ...settings, containerPort: e.target.value })}
                  placeholder="auto-detect from EXPOSE"
                />
              </label>
              <label>
                Health Check Path
                <input
                  value={settings.healthCheckPath}
                  onChange={(e) => setSettings({ ...settings, healthCheckPath: e.target.value })}
                  placeholder="/"
                />
              </label>
            </div>
            <label style={{ marginTop: "1rem" }}>
              Environment Variables <span className="hint">(one KEY=value per line)</span>
              <textarea
                rows={5}
                value={settings.env}
                onChange={(e) => setSettings({ ...settings, env: e.target.value })}
                placeholder="GREETING=hello\nLOG_LEVEL=info"
              />
            </label>
            <p className="muted">Changes apply to the next deployment (redeploy, rollback, or start after crash).</p>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1rem" }}>
              <button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save Settings"}
              </button>
            </div>
          </form>
        )}

        {activeTab === "jobs" && (
          <div className="card">
            <form onSubmit={handleJobSubmit} style={{ marginBottom: "1.5rem", padding: "1rem", border: "1px solid #e2e8f0", borderRadius: "0.5rem" }}>
              <h3 style={{ marginBottom: "1rem" }}>Submit Job</h3>
              <div className="grid">
                <label>
                  Handler
                  <select value={jobHandler} onChange={(e) => setJobHandler(e.target.value as any)}>
                    <option value="image_resize">Image Resize</option>
                    <option value="image_compress">Image Compress</option>
                    <option value="thumbnail">Thumbnail</option>
                    <option value="format_convert">Format Convert</option>
                  </select>
                </label>
                <label>
                  Parameters (JSON)
                  <textarea
                    rows={3}
                    value={jobParams}
                    onChange={(e) => setJobParams(e.target.value)}
                    placeholder='{"width": 800, "height": 600}'
                  />
                </label>
              </div>
              <label style={{ marginTop: "1rem" }}>
                File
                <input type="file" onChange={(e) => setJobFile(e.target.files?.[0] ?? null)} required />
              </label>
              <button type="submit" disabled={submittingJob} style={{ marginTop: "1rem" }}>
                {submittingJob ? "Submitting…" : "Submit Job"}
              </button>
            </form>

            {jobs.length === 0 ? (
              <p className="muted">No jobs yet</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #e2e8f0" }}>
                    <th style={{ padding: "0.75rem" }}>ID</th>
                    <th style={{ padding: "0.75rem" }}>Handler</th>
                    <th style={{ padding: "0.75rem" }}>Status</th>
                    <th style={{ padding: "0.75rem" }}>Created</th>
                    <th style={{ padding: "0.75rem" }}>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id} style={{ borderBottom: "1px solid #e2e8f0" }}>
                      <td style={{ padding: "0.75rem" }} className="mono">{job.id.slice(0, 12)}</td>
                      <td style={{ padding: "0.75rem" }}>{job.handler}</td>
                      <td style={{ padding: "0.75rem" }}>
                        <StatusPill status={job.status} />
                      </td>
                      <td style={{ padding: "0.75rem" }} className="muted">{new Date(job.createdAt).toLocaleString()}</td>
                      <td style={{ padding: "0.75rem" }}>
                        {job.output ? "✓ Completed" : job.error ? "✗ Failed" : "⏳ Processing"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

      </section>

      <footer>API at {apiBaseUrl || "this site (same origin)"}</footer>
    </main>
  );
}