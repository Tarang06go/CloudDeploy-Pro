"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { getRuntimeLogs } from "@/lib/api";

interface RuntimeLogResponse {
  projectId: string;
  service: string | null;
  services: string[];
  log: string;
}

export function RuntimeLogs() {
  const params = useParams();
  const projectId = params.id as string;
  const [logs, setLogs] = useState<RuntimeLogResponse | null>(null);
  const [service, setService] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadLogs();
  }, [projectId, service]);

  async function loadLogs() {
    setLoading(true);
    setError(null);
    try {
      const data = await getRuntimeLogs(projectId, service, 500);
      setLogs(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load logs");
    } finally {
      setLoading(false);
    }
  }

  if (!logs) return null;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
        <h3>Runtime Logs: {service ?? "app"}</h3>
        <select value={service ?? ""} onChange={(e) => setService(e.target.value || null)} style={{ padding: "0.25rem 0.5rem" }}>
          {logs.services.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
      {loading ? (
        <div className="logs-container">Loading…</div>
      ) : error ? (
        <div className="logs-container" style={{ color: "#f87171" }}>{error}</div>
      ) : (
        <pre className="logs-container">{logs.log || "No logs available"}</pre>
      )}
    </div>
  );
}