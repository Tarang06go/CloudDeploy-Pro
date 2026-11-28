"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { updateProject } from "@/lib/api";

export function SettingsForm({ project }: { project: any }) {
  const router = useRouter();
  const [containerPort, setContainerPort] = useState(project.containerPort?.toString() ?? "");
  const [healthCheckPath, setHealthCheckPath] = useState(project.healthCheckPath);
  const [env, setEnv] = useState(Object.entries(project.env).map(([k, v]) => `${k}=${v}`).join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const envObj: Record<string, string> = {};
      for (const line of env.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq > 0) envObj[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1);
      }
      await updateProject(project.id, {
        containerPort: containerPort ? Number(containerPort) : null,
        healthCheckPath,
        env: envObj,
      });
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card">
      <div className="grid">
        <label>
          Container Port
          <input
            type="number"
            min={1}
            max={65535}
            value={containerPort}
            onChange={(e) => setContainerPort(e.target.value)}
            placeholder="auto-detect from EXPOSE"
          />
        </label>
        <label>
          Health Check Path
          <input
            value={healthCheckPath}
            onChange={(e) => setHealthCheckPath(e.target.value)}
            placeholder="/"
          />
        </label>
      </div>
      <label style={{ marginTop: "1rem" }}>
        Environment Variables <span className="hint">(one KEY=value per line)</span>
        <textarea
          rows={5}
          value={env}
          onChange={(e) => setEnv(e.target.value)}
          placeholder="GREETING=hello\nLOG_LEVEL=info"
        />
      </label>
      <p className="muted">Changes apply to the next deployment (redeploy, rollback, or start after crash).</p>
      {error && <p className="error">{error}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1rem" }}>
        <button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save Settings"}
        </button>
      </div>
    </form>
  );
}