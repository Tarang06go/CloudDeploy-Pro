"use client";

import { type ProjectStatus } from "@cloud-platform/contracts";

interface StatusPillProps {
  status: ProjectStatus;
}

const STATUS_LABELS: Record<ProjectStatus, string> = {
  live: "Live",
  pending: "Pending",
  building: "Building",
  deploying: "Deploying",
  failed: "Failed",
  superseded: "Superseded",
  cancelled: "Cancelled",
  stopped: "Stopped",
  deleting: "Deleting",
};

const STATUS_CLASSES: Record<ProjectStatus, string> = {
  live: "status-live",
  pending: "status-pending",
  building: "status-building",
  deploying: "status-deploying",
  failed: "status-failed",
  superseded: "status-superseded",
  cancelled: "status-cancelled",
  stopped: "status-stopped",
  deleting: "status-deleting",
};

export function StatusPill({ status }: StatusPillProps) {
  return (
    <span className={`status-pill ${STATUS_CLASSES[status] || ""}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}