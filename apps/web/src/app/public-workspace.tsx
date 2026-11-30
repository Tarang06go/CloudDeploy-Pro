'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { RepositoryDeploy } from './repository-deploy';
import { configured, finishLogin, request, signedIn, signIn, signOut } from './cloud-client';

type Environment = {
  phase: string;
  role: string;
  dailyLaunchLimit?: number;
  detail?: string;
  checked?: number;
  expires?: number;
  session?: string;
  health?: Record<string, string | boolean>;
};
type Snapshot = {
  application: { id: string; name: string; status: string; live: string } | null;
  releases: { id: string; status: string; createdAt: string }[];
  jobs: { id: string; status: string; attempts: number }[];
  usage?: { memoryBytes: number; cpuNs: number };
};
const notes: Record<string, string> = {
  Overview: 'Release health and processing activity in the Sydney environment.',
  Applications: 'Deploy the approved thumbnail reference application into your session.',
  Deployments: 'Inspect your releases and restore an earlier version.',
  Compute: 'Upload an image and run the distributed thumbnail worker.',
  Observability: 'Container measurements reported by the executor.',
  Infrastructure: 'Manage the lifetime of the Sydney environment.',
  Settings: 'Workspace identity and access.',
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let pendingOperation: Promise<unknown> = Promise.resolve();
function operation(action: string, input: object = {}, reference = false) {
  const next = pendingOperation.then(() => runOperation(action, input, reference));
  pendingOperation = next.catch(() => undefined);
  return next;
}
async function runOperation(action: string, input: object, reference: boolean) {
  const { command } = await request('/guest', { action, input, reference });
  for (let i = 0; i < 40; i++) {
    await wait(2400);
    const res = await request('/guest', { action: 'result', command });
    if (res.status === 'Success') {
      if (res.data?.operationError) throw Error(res.data.operationError);
      return res.data;
    }
    if (!['Pending', 'InProgress', 'Delayed'].includes(res.status))
      throw Error('The host reported ' + res.status + '.');
  }
  throw Error('Still waiting for the host. Refresh to inspect the current state.');
}
export default function PublicWorkspace({ section }: { section: string }) {
  const [env, setEnv] = useState<Environment | null>(null),
    [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState(''),
    [statusError, setStatusError] = useState(''),
    [busy, setBusy] = useState(''),
    [minutes, setMinutes] = useState(60),
    [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState(''),
    [output, setOutput] = useState(''),
    [meta, setMeta] = useState('');
  const [consent, setConsent] = useState(false);
  const [catalog, setCatalog] = useState<
    { id: string; name: string; status: string; healthCheckPath: string }[]
  >([]);
  const [selected, setSelected] = useState(''),
    [probe, setProbe] = useState('/');
  async function adminApp(action: string) {
    await perform('Reading application state', async () => {
      if (action !== 'catalog') {
        await operation(action, { id: selected, path: probe });
        await wait(2100);
      }
      setCatalog(await operation('catalog'));
    });
  }
  const reference = section === 'Compute' && env?.role === 'administrator';
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        await finishLogin();
        if (signedIn()) {
          const state = await request('/environment');
          if (active) {
            setEnv(state);
            setStatusError('');
          }
        } else if (active) setEnv(null);
      } catch (e) {
        if (active) {
          setEnv(null);
          setData(null);
          setStatusError(String(e));
        }
      }
    }
    void refresh();
    const id = setInterval(refresh, 10000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, []);
  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const ready =
    env?.phase === 'ready' &&
    !!env.checked &&
    Date.now() / 1000 - env.checked < 180 &&
    !!env.expires &&
    Date.now() / 1000 < env.expires;
  useEffect(() => {
    let active = true;
    if (ready) {
      operation('inspect', {}, reference)
        .then((value) => {
          if (active) {
            const id = new URLSearchParams(location.search).get('application');
            if (id && id !== value.application?.id) {
              setError('This application is unavailable to your account.');
              return;
            }
            setData(value);
          }
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    } else setData(null);
    return () => {
      active = false;
    };
  }, [ready, reference]);
  async function perform(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  }
  const load = () =>
    perform('Reading session', async () => setData(await operation('inspect', {}, reference)));
  const manage = (action: string) =>
    perform('Updating environment', async () => {
      setEnv(await request('/environment', { action, minutes, consent, confirm: name }));
      setName('');
    });
  const appAction = (action: string, input = {}) =>
    perform('Submitting release', async () => {
      await operation(action, input);
      await wait(2200);
      setData(await operation('inspect'));
    });
  useEffect(() => {
    if (output) return () => URL.revokeObjectURL(output);
  }, [output]);

  async function receiveThumbnail(id: string) {
    for (let i = 0; i < 25; i++) {
      const job = await operation('job', { id }, reference);
      setMeta(job.status + ' · ' + job.attempts + ' attempts');
      if (job.status === 'completed') {
        if (!job.downloadUrl) throw Error('The completed job has no download URL.');
        const response = await fetch(job.downloadUrl, { credentials: 'omit' });
        if (!response.ok)
          throw Error('Could not retrieve the PNG. Reopen the result while the session is active.');
        const blob = await response.blob();
        setOutput(URL.createObjectURL(blob));
        setMeta(
          job.width +
            ' × ' +
            job.height +
            ' · ' +
            job.durationMs +
            ' ms · ' +
            job.attempts +
            ' attempt(s)'
        );
        return;
      }
      if (['failed', 'dead_letter'].includes(job.status))
        throw Error('Worker reported ' + job.status);
      await wait(2400);
    }
    throw Error('Still processing. Refresh the session to reopen the result.');
  }
  async function processFile() {
    if (!file) return;
    await perform('Processing thumbnail', async () => {
      if (file.size > 2097152 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
        throw Error('Choose a PNG, JPEG or WebP up to 2 MiB.');
      setOutput('');
      setMeta('Preparing upload');
      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
      );
      const job = await operation(
        'submit',
        {
          key: crypto.randomUUID(),
          sha256: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join(''),
          type: file.type,
          size: file.size,
        },
        reference
      );
      if (job.uploadUrl) {
        const form = new FormData();
        for (const [k, v] of Object.entries(job.uploadFields)) form.append(k, String(v));
        form.append('file', file);
        if (!(await fetch(job.uploadUrl, { method: 'POST', body: form })).ok)
          throw Error('Upload failed.');
        await operation('dispatch', { id: job.jobId }, reference);
      }
      await receiveThumbnail(job.jobId);
    });
  }
  const label = !configured
    ? 'Manager disconnected'
    : !env
      ? 'Sign-in required'
      : env.phase === 'ready' && !ready
        ? 'Health check stale'
        : env.phase;
  return (
    <main className="shell">
      <section className="hero">
        <div className="heading-row">
          <div>
            <small className="cap">Sydney / public workspace</small>
            <h1>{section === 'Overview' ? 'Workspace overview' : section}</h1>
            <p className="intro">
              {section === 'Applications' && env?.role === 'administrator'
                ? 'Deploy a public GitHub repository and manage its live release.'
                : notes[section]}
            </p>
          </div>
          <span className="cloud-state">{label}</span>
        </div>
        {(error || statusError) && (
          <p role="alert" className="error">
            {error || statusError}
          </p>
        )}
        <div className="panel">
          <div className="paneltitle">
            <h2>{section === 'Settings' ? 'Access' : 'Environment'}</h2>
            <code>ap-southeast-2</code>
          </div>
          <p>
            {!configured
              ? 'The public workspace is available. A cloud management endpoint has not been configured.'
              : env?.detail || 'Sign in with an invited account to read live environment status.'}
          </p>
          {env?.checked && <p>Last checked {new Date(env.checked * 1000).toLocaleString()}</p>}
          {env?.expires && <p>Session expires {new Date(env.expires * 1000).toLocaleString()}</p>}
          {configured &&
            (env ? (
              <>
                <p>Access · {env.role}</p>
                <button onClick={signOut}>Sign out</button>
              </>
            ) : (
              <button onClick={() => perform('Signing in', signIn)}>Sign in</button>
            ))}
        </div>
        {section === 'Overview' && ready && data && (
          <article className="panel">
            <div className="paneltitle">
              <h2>Session activity</h2>
              <button disabled={!!busy} onClick={load}>
                Refresh
              </button>
            </div>
            <p>
              {data.application?.name || 'No application deployed'} · {data.releases.length} recent
              releases · {data.jobs.length} recent jobs
            </p>
            <p>
              Database {env?.health?.database} · Container engine {env?.health?.engine}
            </p>
          </article>
        )}
        {section === 'Overview' && (
          <article className="panel">
            <small className="cap">Recorded AWS rehearsal</small>
            <h2>1,237 requests · zero observed errors</h2>
            <p>Requests sampled during each exercise</p>
            <div className="rehearsal-bars">
              {[
                ['Healthy rollout', 76],
                ['Failed candidate', 897],
                ['Rollback', 69],
                ['Executor recovery', 195],
              ].map(([label, value]) => (
                <div key={label}>
                  <span>{label}</span>
                  <meter aria-label={String(label)} min={0} max={897} value={Number(value)} />
                  <code>{value}</code>
                </div>
              ))}
            </div>
            <a href="/CloudDeploy-Pro/#evidence">Explore recorded measurements</a>
          </article>
        )}
        {section === 'Infrastructure' && (
          <article className="panel">
            <h2>Session lifecycle</h2>
            <p>
              Pause retains the disk and queued work. Expiry releases the disposable host, uploads
              and results.
            </p>
            <a href="https://github.com/Tarang06go/CloudDeploy-Pro/blob/main/docs/ON-DEMAND-COSTS.md">
              Sydney cost estimates
            </a>
            {env?.role === 'administrator' && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const limit = Number(new FormData(event.currentTarget).get('limit'));
                  void perform('Saving launch limit', async () => {
                    setEnv(await request('/environment', { action: 'setDailyLaunchLimit', limit }));
                  });
                }}
              >
                <label>
                  Daily cloud launch limit (UTC)
                  <input
                    key={env.dailyLaunchLimit}
                    type="number"
                    name="limit"
                    min={0}
                    max={48}
                    step={1}
                    required
                    defaultValue={env.dailyLaunchLimit}
                  />
                </label>
                <p>
                  Current limit: {env.dailyLaunchLimit ?? 'unavailable'}. Set to 0 to pause new
                  launches. Changes keep today's launch count.
                </p>
                <button disabled={!!busy || env.dailyLaunchLimit === undefined}>
                  Save launch limit
                </button>
              </form>
            )}
            {env?.role === 'administrator' && (
              <fieldset disabled={!!busy}>
                <legend>Environment controls</legend>
                {env.phase === 'released' ? (
                  <>
                    <label>
                      Lifetime{' '}
                      <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                        {[30, 60, 120].map((x) => (
                          <option key={x} value={x}>
                            {x} minutes
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={consent}
                        onChange={(e) => setConsent(e.target.checked)}
                      />{' '}
                      Delete session resources and data at expiry
                    </label>
                    <button
                      disabled={!consent || env.dailyLaunchLimit === 0}
                      onClick={() => manage('launch')}
                    >
                      Launch Cloud
                    </button>
                  </>
                ) : (
                  <>
                    {env.phase === 'ready' && (
                      <button onClick={() => manage('pause')}>Pause Cloud</button>
                    )}
                    {env.phase === 'paused' && (
                      <button onClick={() => manage('resume')}>Resume Cloud</button>
                    )}
                    <label>
                      Confirm permanent deletion by typing {env.session}
                      <input value={name} onChange={(e) => setName(e.target.value)} />
                    </label>
                    <button
                      disabled={!name || name !== env.session}
                      onClick={() => manage('release')}
                    >
                      Shutdown and release resources
                    </button>
                  </>
                )}
              </fieldset>
            )}
          </article>
        )}
        {['Applications', 'Deployments', 'Compute', 'Observability'].includes(section) && (
          <article className="panel">
            <div className="paneltitle">
              <h2>
                {section === 'Compute'
                  ? 'Thumbnail playground'
                  : section === 'Deployments'
                    ? 'Release timeline'
                    : section === 'Applications'
                      ? env?.role === 'administrator'
                        ? 'Applications'
                        : 'Approved applications'
                      : 'Container samples'}
              </h2>
              {ready && (
                <button disabled={!!busy} onClick={load}>
                  Refresh
                </button>
              )}
            </div>
            {!ready ? (
              <p>Live {section.toLowerCase()} requires an active, authenticated cloud session.</p>
            ) : (
              <>
                {env?.role === 'administrator' &&
                  ['Applications', 'Deployments', 'Observability'].includes(section) && (
                    <RepositoryDeploy operation={operation} section={section} />
                  )}
                {section === 'Applications' && env?.role === 'administrator' && (
                  <Link href="/compute">Open thumbnail playground</Link>
                )}
                {section === 'Applications' && env?.role !== 'administrator' && (
                  <>
                    <p>Thumbnail reference client · approved Docker image</p>
                    <p>{data?.application?.status || 'No application loaded'}</p>
                    <button disabled={!!busy} onClick={() => appAction('deploy')}>
                      {data?.application ? 'Redeploy' : 'Deploy application'}
                    </button>
                    {data?.application?.live && (
                      <Link
                        href={'/compute?application=' + encodeURIComponent(data.application.id)}
                      >
                        Open application playground
                      </Link>
                    )}
                  </>
                )}
                {section === 'Deployments' &&
                  (data?.releases.length ? (
                    data.releases.map((d) => (
                      <p key={d.id}>
                        <code>{d.id.slice(0, 8)}</code> · {d.status} ·{' '}
                        {new Date(d.createdAt).toLocaleString()}{' '}
                        {d.status === 'superseded' && (
                          <button
                            disabled={!!busy}
                            onClick={() => appAction('rollback', { id: d.id })}
                          >
                            Rollback
                          </button>
                        )}
                      </p>
                    ))
                  ) : (
                    <p>No releases loaded.</p>
                  ))}
                {section === 'Observability' && (
                  <p>
                    {data?.usage
                      ? 'Memory ' +
                        Math.round(data.usage.memoryBytes / 1048576) +
                        ' MiB · cumulative CPU ' +
                        (data.usage.cpuNs / 1e9).toFixed(2) +
                        ' s'
                      : 'No runtime sample available.'}
                  </p>
                )}
                {section === 'Compute' &&
                  (data?.application?.live ? (
                    <>
                      <label>
                        Image (up to 2 MiB)
                        <input
                          type="file"
                          accept="image/png,image/webp,image/jpeg"
                          onChange={(e) => {
                            setFile(e.target.files?.[0] || null);
                            setOutput('');
                            setMeta('');
                          }}
                        />
                      </label>
                      <button disabled={!file || !!busy} onClick={processFile}>
                        Generate thumbnail
                      </button>
                      {data.jobs
                        .filter((job) => job.status === 'completed')
                        .map((job) => (
                          <button
                            key={job.id}
                            disabled={!!busy}
                            onClick={() =>
                              perform('Retrieving thumbnail', () => receiveThumbnail(job.id))
                            }
                          >
                            Open result {job.id.slice(0, 8)}
                          </button>
                        ))}
                    </>
                  ) : (
                    <Link href="/applications">Deploy your reference application first</Link>
                  ))}
              </>
            )}
            {section === 'Compute' && signedIn() && (
              <>
                <p role="status">{meta}</p>
                <div className="cloud-images">
                  {preview && <img alt="Original image" src={preview} />}
                  {output && (
                    <a href={output} download="thumbnail.png">
                      <img alt="Processed thumbnail" src={output} />
                      Download PNG
                    </a>
                  )}
                </div>
              </>
            )}
          </article>
        )}
        {ready && env?.role === 'administrator' && section === 'Settings' && (
          <article className="panel">
            <h2>Application administration</h2>
            <button disabled={!!busy} onClick={() => adminApp('catalog')}>
              Load applications
            </button>
            {catalog.length > 0 && (
              <fieldset disabled={!!busy}>
                <legend>Application configuration</legend>
                <select
                  aria-label="Application"
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value);
                    setProbe(catalog.find((p) => p.id === e.target.value)?.healthCheckPath || '/');
                  }}
                >
                  <option value="">Select an application</option>
                  {catalog.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.status}
                    </option>
                  ))}
                </select>
                {selected && (
                  <>
                    <label>
                      Health check path
                      <input value={probe} onChange={(e) => setProbe(e.target.value)} />
                    </label>
                    <button onClick={() => adminApp('setProbe')}>Save health check</button>
                    <button onClick={() => adminApp('startApp')}>Start application</button>
                    <button onClick={() => adminApp('redeployApp')}>Redeploy application</button>
                    <button onClick={() => adminApp('stopApp')}>Stop application</button>
                  </>
                )}
              </fieldset>
            )}
          </article>
        )}
        {busy && (
          <p role="status" className="loading-strip">
            {busy}…
          </p>
        )}
      </section>
    </main>
  );
}
