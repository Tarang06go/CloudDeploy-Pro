'use client';
import { useEffect, useState } from 'react';
import type { JobView } from '@cloud-platform/contracts';
import { apiBaseUrl } from '@/lib/api';
export function Processing({ id }: { id: string }) {
  const [jobs, setJobs] = useState<JobView[] | null>(null);
  const [usage, setUsage] = useState<{
    memoryBytes: number | null;
    cpuNs: number | null;
    sampledAt: string;
  } | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    const load = async () => {
      const get = async (part: string) => {
        const r = await fetch(apiBaseUrl + '/projects/' + id + '/' + part, {
          credentials: 'include',
          signal: abort.signal,
          cache: 'no-store',
        });
        if (!r.ok) throw Error(String(r.status));
        return r.json();
      };
      const [u, j] = await Promise.allSettled([get('usage'), get('jobs')]);
      if (abort.signal.aborted) return;
      setUsage(u.status === 'fulfilled' ? u.value : null);
      setUnavailable(j.status === 'rejected');
      setJobs(j.status === 'fulfilled' ? j.value.jobs : null);
    };
    void load();
    const interval = setInterval(load, 5000);
    return () => {
      abort.abort();
      clearInterval(interval);
    };
  }, [id]);
  const completed =
    jobs?.filter((j) => j.status === 'completed' && typeof j.durationMs === 'number') ?? [];
  return (
    <section className="card form">
      <h2>Runtime measurements</h2>
      <p>
        {usage?.memoryBytes != null
          ? Math.round(usage.memoryBytes / 1048576) + ' MiB in use'
          : 'Memory unavailable'}{' '}
        ·{' '}
        {usage?.cpuNs != null
          ? (usage.cpuNs / 1e9).toFixed(2) + ' CPU seconds'
          : 'CPU time unavailable'}
      </p>
      <h2>Thumbnail jobs</h2>
      {unavailable ? (
        <p>Job service unavailable</p>
      ) : !jobs ? (
        <p>Loading…</p>
      ) : (
        <>
          <p>
            {completed.length} completed in this page of {jobs.length} jobs
            {completed.length > 0
              ? ' · Mean processing time ' +
                Math.round(completed.reduce((s, j) => s + j.durationMs!, 0) / completed.length) +
                ' ms'
              : ''}
          </p>
          <ul>
            {jobs
              .slice()
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .map((j) => (
                <li key={j.id}>
                  {j.input.filename} · {j.status} · {j.attempts} attempts{' '}
                  {j.downloadUrl && <a href={j.downloadUrl}>Open result</a>}
                </li>
              ))}
          </ul>
        </>
      )}
    </section>
  );
}
