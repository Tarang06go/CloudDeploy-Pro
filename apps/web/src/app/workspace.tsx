'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { DeploymentView, JobView, ProjectView } from '@cloud-platform/contracts';
import {
  apiBaseUrl,
  describeSource,
  getSession,
  isSettling,
  listDeployments,
  listProjects,
} from '@/lib/api';
import { StatusPill } from './status-pill';
import { RuntimeLogs } from './projects/[id]/runtime-logs';

type Usage = { cpuNs: number | null; memoryBytes: number | null };
function Playground({ url }: { url: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(460);
  const origin = new URL(url).origin;
  function syncTheme() {
    frame.current?.contentWindow?.postMessage(
      { theme: document.documentElement.dataset.theme || 'dark' },
      origin
    );
  }
  useEffect(() => {
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    function resize(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const value = event.data?.mediaLabHeight;
      if (Number.isFinite(value)) setHeight(Math.min(1600, Math.max(240, Math.ceil(value))));
    }
    window.addEventListener('message', resize);
    return () => {
      observer.disconnect();
      window.removeEventListener('message', resize);
    };
  }, [origin]);
  return (
    <iframe
      ref={frame}
      onLoad={syncTheme}
      style={{ height }}
      title="MediaLab thumbnail playground"
      src={url + '/?embedded=1'}
      className="playground"
      sandbox="allow-scripts allow-same-origin allow-downloads allow-popups allow-popups-to-escape-sandbox"
    />
  );
}
type Row = {
  app: ProjectView;
  releases: DeploymentView[] | null;
  jobs: JobView[] | null;
  usage: Usage | null;
};
async function read<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(apiBaseUrl + path, { credentials: 'include', cache: 'no-store' });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}
const when = (s: string) =>
  new Date(s).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
function Stats({ items }: { items: [string, string | number, string][] }) {
  return (
    <div className="stats">
      {items.map(([label, value, unit]) => (
        <div key={label}>
          <small>{label}</small>
          <strong>{value}</strong>
          <span>{unit}</span>
        </div>
      ))}
    </div>
  );
}
export default function Workspace({ section }: { section: string }) {
  const [config, setConfig] = useState<{
    compute: string;
    region: string | null;
    signedPushes: boolean;
    secureCookies: boolean;
  } | null>(null);
  const [rows, setRows] = useState<Row[]>([]),
    [ready, setReady] = useState<{ status: string; checks: Record<string, string> } | null>(null),
    [session, setSession] = useState<Awaited<ReturnType<typeof getSession>> | null>(null),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [id, setId] = useState(''),
    [seq, setSeq] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const [apps, health, auth, cfg] = await Promise.all([
          listProjects(),
          read<{ status: string; checks: Record<string, string> }>('/health/ready'),
          getSession(),
          ['Infrastructure', 'Settings'].includes(section)
            ? read<NonNullable<typeof config>>('/workspace/configuration')
            : null,
        ]);
        const data = await Promise.all(
          apps.map(async (app) => {
            const [releases, jobs, usage] = await Promise.all([
              ['Overview', 'Deployments'].includes(section)
                ? listDeployments(app.id).catch(() => null)
                : null,
              ['Overview', 'Compute', 'Infrastructure'].includes(section)
                ? read<{ jobs: JobView[] }>('/projects/' + app.id + '/jobs')
                : null,
              ['Overview', 'Observability'].includes(section)
                ? read<Usage>('/projects/' + app.id + '/usage')
                : null,
            ]);
            return { app, releases, jobs: jobs?.jobs ?? null, usage };
          })
        );
        if (!cancelled) {
          setConfig(cfg);
          setRows(data);
          setReady(health);
          setSession(auth);
          setLoaded(true);
          setError('');
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Workspace unavailable');
      } finally {
        if (!cancelled) timer = setTimeout(load, 10000);
      }
    }
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [seq, section]);
  const history = rows
    .flatMap((r) => (r.releases ?? []).map((d) => ({ d, app: r.app })))
    .sort((a, b) => b.d.createdAt.localeCompare(a.d.createdAt));
  const jobs = rows
    .flatMap((r) => (r.jobs ?? []).map((j) => ({ j, app: r.app })))
    .sort((a, b) => b.j.createdAt.localeCompare(a.j.createdAt));
  const live = rows.filter((r) => r.app.liveDeployment && r.app.desiredState === 'running').length,
    partialJobs = rows.some((r) => !r.jobs),
    partialHistory = rows.some((r) => !r.releases);
  const memories = rows.flatMap((r) => (r.usage?.memoryBytes == null ? [] : [r.usage.memoryBytes]));
  const selected = rows.find((r) => r.app.id === id) || rows[0];
  const media = rows.find(
    (r) => r.app.name === 'medialab' && r.app.liveDeployment && r.app.desiredState === 'running'
  );
  const subtitle: Record<string, string> = {
    Overview: 'Release health and processing activity across your workspace.',
    Deployments: 'Follow releases from build to live traffic.',
    Compute: 'Run thumbnail jobs and inspect their execution.',
    Observability: 'Inspect container measurements and runtime output.',
    Infrastructure: 'Connection checks reported by this platform.',
    Settings: 'Review access and integration settings for this workspace.',
  };
  const counts = Array.from({ length: 7 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - 6 + i);
    return {
      label: day.toLocaleDateString(undefined, { weekday: 'short' }),
      value: history.filter(({ d }) => new Date(d.createdAt).toDateString() === day.toDateString())
        .length,
    };
  });
  function releases(limit: number) {
    return (
      <div className="feed">
        {history.slice(0, limit).map(({ d, app }) => (
          <Link key={d.id} href={'/projects/' + app.id}>
            <span className="event-icon">↗</span>
            <span>
              <b>{app.name}</b>
              <small>
                {d.rollbackOf ? 'Rollback' : describeSource(app.source)} ·{' '}
                {d.commitSha?.slice(0, 7) || d.id.slice(0, 8)}
              </small>
            </span>
            <time>{when(d.createdAt)}</time>
            <StatusPill status={d.status} />
          </Link>
        ))}
        {!history.length && <p className="empty">No releases recorded.</p>}
      </div>
    );
  }
  return (
    <main className="shell">
      <section className="hero">
        <div className="heading-row">
          <div>
            <h1>{section === 'Overview' ? 'Workspace overview' : section}</h1>
            <p className="intro">{subtitle[section]}</p>
          </div>
          {section === 'Overview' && (
            <Link href="/applications" className="primary">
              Applications ↗
            </Link>
          )}
        </div>
        {error && (
          <p role="alert" className="error">
            {error} <button onClick={() => setSeq(seq + 1)}>Retry</button>
          </p>
        )}
        {!loaded && !error && <p role="status">Connecting to workspace…</p>}
        {loaded && (
          <>
            {section === 'Overview' && (
              <>
                <Stats
                  items={[
                    ['Applications', rows.length, live + ' serving traffic'],
                    [
                      'Active releases',
                      rows.filter((r) => isSettling(r.app.status)).length,
                      'In progress',
                    ],
                    ['Processing jobs', partialJobs ? '—' : jobs.length, 'Latest job pages'],
                    [
                      'Memory in use',
                      memories.length
                        ? Math.round(memories.reduce((a, b) => a + b, 0) / 1048576)
                        : '—',
                      'MiB · sampled containers',
                    ],
                  ]}
                />
                <div className="overview-grid">
                  <article className="panel">
                    <div className="paneltitle">
                      <h2>Release activity</h2>
                      <small>Last 7 days</small>
                    </div>
                    <div className="bars">
                      {counts.map((c) => (
                        <div key={c.label}>
                          <b>{c.value}</b>
                          <i
                            style={{
                              height:
                                3 +
                                (c.value / Math.max(1, ...counts.map((x) => x.value))) * 76 +
                                'px',
                            }}
                          />
                          <small>{c.label}</small>
                        </div>
                      ))}
                    </div>
                  </article>
                  <article className="panel">
                    <div className="paneltitle">
                      <h2>Platform health</h2>
                      <span className={'led ' + (ready?.status === 'ready' ? 'healthy' : '')} />
                    </div>
                    {Object.entries(ready?.checks ?? {}).map(([k, v]) => (
                      <div className="lineitem" key={k}>
                        <span>
                          {k === 'containerEngine'
                            ? 'Container engine'
                            : k === 'database'
                              ? 'Database'
                              : k}
                        </span>
                        <code>{v}</code>
                      </div>
                    ))}
                    {!ready && <p>Readiness unavailable.</p>}
                    <Link className="smalllink" href="/infrastructure">
                      Inspect infrastructure →
                    </Link>
                  </article>
                </div>
                <div className="panel">
                  <div className="paneltitle">
                    <h2>Recent deployments</h2>
                    <Link href="/deployments">View history →</Link>
                  </div>
                  {releases(6)}
                </div>
              </>
            )}
            {section === 'Deployments' && (
              <>
                <div className="panel">
                  <h2>Traffic routing</h2>
                  {rows.map(({ app }) => (
                    <div className="route-row" key={app.id}>
                      <Link href={'/projects/' + app.id}>{app.name}</Link>
                      <div className="route-lanes">
                        <span>Gateway</span>
                        <b aria-hidden>→</b>
                        <span
                          className={
                            app.liveDeployment && app.desiredState === 'running' ? 'serving' : ''
                          }
                        >
                          {app.liveDeployment && app.desiredState === 'running'
                            ? 'Live · ' + app.liveDeployment.id.slice(0, 8)
                            : 'No live route'}
                        </span>
                        <span className="candidate">
                          {app.latestDeployment &&
                          app.latestDeployment.id !== app.liveDeployment?.id
                            ? app.latestDeployment.status +
                              ' · ' +
                              app.latestDeployment.id.slice(0, 8)
                            : 'No candidate'}
                        </span>
                      </div>
                    </div>
                  ))}
                  {!rows.length && <p>No applications yet.</p>}
                </div>
                <div className="panel">
                  <h2>Release timeline</h2>
                  {releases(history.length)}
                </div>
              </>
            )}
            {partialHistory && ['Overview', 'Deployments'].includes(section) && (
              <p className="error">Some release histories are unavailable.</p>
            )}
            {section === 'Compute' && (
              <>
                <Stats
                  items={[
                    [
                      'Queued',
                      partialJobs ? '—' : jobs.filter(({ j }) => j.status === 'queued').length,
                      'Latest job pages',
                    ],
                    [
                      'Processing',
                      partialJobs ? '—' : jobs.filter(({ j }) => j.status === 'processing').length,
                      'Latest job pages',
                    ],
                    [
                      'Retried jobs',
                      partialJobs ? '—' : jobs.filter(({ j }) => j.attempts > 1).length,
                      'Multiple attempts',
                    ],
                  ]}
                />
                <div className="panel">
                  <div className="paneltitle">
                    <h2>MediaLab playground</h2>
                    <small>Thumbnail worker</small>
                  </div>
                  {media ? (
                    <Playground url={media.app.url} />
                  ) : (
                    <p>Start the MediaLab reference application to submit a sample image.</p>
                  )}
                </div>
                <div className="panel">
                  <h2>Execution history</h2>
                  {partialJobs && <p>Job data unavailable for some applications.</p>}
                  {jobs.slice(0, 50).map(({ j, app }) => (
                    <div className="lineitem" key={app.id + j.id}>
                      <span>
                        {j.input.filename}
                        <small>
                          {app.name} · {when(j.createdAt)}
                        </small>
                      </span>
                      <span>
                        {j.status} · {j.durationMs ?? '—'} ms · {j.attempts} attempts
                      </span>
                    </div>
                  ))}
                  {!jobs.length && !partialJobs && <p>No jobs submitted yet.</p>}
                </div>
              </>
            )}
            {section === 'Observability' &&
              (selected ? (
                <>
                  <label>
                    Application
                    <select value={selected.app.id} onChange={(e) => setId(e.target.value)}>
                      {rows.map((r) => (
                        <option key={r.app.id} value={r.app.id}>
                          {r.app.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Stats
                    items={[
                      [
                        'Container memory',
                        selected.usage?.memoryBytes != null
                          ? (selected.usage.memoryBytes / 1048576).toFixed(1)
                          : '—',
                        'MiB in use',
                      ],
                      [
                        'CPU time',
                        selected.usage?.cpuNs != null
                          ? (selected.usage.cpuNs / 1e9).toFixed(2)
                          : '—',
                        'Cumulative seconds',
                      ],
                    ]}
                  />
                  <RuntimeLogs
                    key={selected.app.id}
                    projectId={selected.app.id}
                    running={selected.app.desiredState === 'running'}
                  />
                </>
              ) : (
                <p>No applications to observe.</p>
              ))}
            {section === 'Infrastructure' && (
              <div className="panel">
                <h2>Connected services</h2>
                {[
                  ['API endpoint', apiBaseUrl || 'Same origin'],
                  ['Readiness', ready?.status ?? 'Unavailable'],
                  ...Object.entries(ready?.checks ?? {}),
                  ['Job API', rows.some((r) => r.jobs !== null) ? 'Responding' : 'Unverified'],
                  ['Compute configuration', config?.compute ?? 'Unavailable'],
                  ['Configured region', config?.region ?? 'Unavailable'],
                ].map(([a, b]) => (
                  <div className="lineitem" key={a}>
                    <span>{a}</span>
                    <code>{b}</code>
                  </div>
                ))}
              </div>
            )}
            {section === 'Settings' && (
              <div className="panel">
                <h2>Access & integrations</h2>
                <div className="lineitem">
                  Admin authentication<code>{session?.required ? 'Required' : 'Local access'}</code>
                </div>
                <div className="lineitem">
                  GitHub sources
                  <code>{rows.filter((r) => r.app.source.type === 'repo').length} configured</code>
                </div>
                <div className="lineitem">
                  Push signature verification
                  <code>
                    {config ? (config.signedPushes ? 'Configured' : 'Unconfigured') : 'Unavailable'}
                  </code>
                </div>
                <div className="lineitem">
                  Secure cookie flag
                  <code>
                    {config ? (config.secureCookies ? 'Enabled' : 'Disabled') : 'Unavailable'}
                  </code>
                </div>
                <p>
                  Manage repository branches, environment variables and health checks in each
                  application.
                </p>
                <Link href="/applications">Application settings →</Link>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
