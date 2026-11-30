'use client';
import { useEffect, useState } from 'react';

type Operation = (action: string, input?: object) => Promise<any>;
type Details = {
  id: string;
  status: string;
  source: { repoUrl?: string };
  publicUrl?: string;
  envKeys: string[];
  buildLog?: string;
  runtimeLog?: string;
  usage?: { memoryBytes: number; cpuNs: number };
  releases: { id: string; status: string; commitSha?: string; failureReason?: string }[];
};
const b64 = (value: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(value as ArrayBuffer)));
export function RepositoryDeploy({
  operation,
  section = 'Applications',
}: {
  operation: Operation;
  section?: string;
}) {
  const [url, setUrl] = useState(''),
    [port, setPort] = useState(''),
    [path, setPath] = useState(''),
    [directory, setDirectory] = useState(''),
    [appName, setAppName] = useState(''),
    [branch, setBranch] = useState(''),
    [service, setService] = useState('');
  const [detail, setDetail] = useState<Details | null>(null),
    [apps, setApps] = useState<{ id: string; name: string }[]>([]);
  const [env, setEnv] = useState(''),
    [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    if (
      !detail ||
      busy ||
      error ||
      (!['pending', 'building', 'deploying'].includes(detail.status) &&
        !(detail.status === 'live' && detail.source.repoUrl && !detail.publicUrl))
    )
      return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const next = await operation('appDetails', { id: detail.id });
        if (active) setDetail(next);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e));
      }
    }, 15000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [detail, busy, error, operation]);
  async function run(label: string, fn: () => Promise<void>) {
    setError('');
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  }
  async function refresh(id: string) {
    setDetail(await operation('appDetails', { id }));
  }
  async function save() {
    if (!detail) return;
    const vars: Record<string, string> = Object.create(null);
    for (const line of env.split('\n').filter(Boolean)) {
      const i = line.indexOf('=');
      const key = line.slice(0, i);
      if (i < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))
        throw Error('Use one NAME=value per line.');
      vars[key] = line.slice(i + 1);
    }
    const jwk = await operation('envKey');
    const rsa = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['encrypt']
    );
    const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
      'encrypt',
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const payload = {
      id: detail.id,
      iv: b64(iv),
      key: b64(
        await crypto.subtle.encrypt(
          { name: 'RSA-OAEP' },
          rsa,
          await crypto.subtle.exportKey('raw', aes)
        )
      ),
      data: b64(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv },
          aes,
          new TextEncoder().encode(JSON.stringify(vars))
        )
      ),
    };
    if (JSON.stringify(payload).length > 1650)
      throw Error('Environment is too large for this session command.');
    await operation('updateEnv', payload);
    setEnv('');
    await refresh(detail.id);
  }
  return (
    <fieldset className="panel" disabled={!!busy}>
      <legend>Repository deployments</legend>
      {section === 'Applications' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run('Submitting deployment', async () => {
              const d = await operation('deployRepo', {
                url,
                name: appName || undefined,
                branch: branch || undefined,
                composeService: service || undefined,
                port: port ? Number(port) : undefined,
                dockerfilePath:
                  path ||
                  (directory ? directory.replace(/\/+$/, '') + '/Dockerfile.kavyr' : undefined),
              });
              await refresh(d.id);
            });
          }}
        >
          <label>
            Public GitHub repository
            <input
              type="url"
              required
              placeholder="https://github.com/owner/application"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <details>
            <summary>Build overrides</summary>
            <label>
              Application name
              <input value={appName} onChange={(e) => setAppName(e.target.value)} />
            </label>
            <label>
              Git branch
              <input
                placeholder="Repository default"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
              />
            </label>
            <label>
              Public Compose service
              <input
                placeholder="Automatically detected"
                value={service}
                onChange={(e) => setService(e.target.value)}
              />
            </label>
            <label>
              Container port
              <input
                type="number"
                min="1"
                max="65535"
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
            </label>
            <label>
              Application directory
              <input
                placeholder="apps/web"
                disabled={!!path}
                value={directory}
                onChange={(e) => setDirectory(e.target.value)}
              />
            </label>
            <label>
              Dockerfile path
              <input
                disabled={!!directory}
                value={path}
                onChange={(e) => setPath(e.target.value)}
              />
            </label>
          </details>
          <button>Deploy repository</button>
        </form>
      )}
      <button
        onClick={() => run('Listing projects', async () => setApps(await operation('catalog')))}
      >
        List applications
      </button>
      {apps.map((a) => (
        <button key={a.id} onClick={() => run('Opening project', () => refresh(a.id))}>
          {a.name}
        </button>
      ))}
      {detail && (
        <>
          <h3>{detail.source.repoUrl || 'Application'}</h3>
          <p>{detail.status}</p>
          {detail.usage && (
            <p>
              {(detail.usage.memoryBytes / 1048576).toFixed(1)} MiB memory ·{' '}
              {(detail.usage.cpuNs / 1e9).toFixed(2)} cumulative CPU seconds
            </p>
          )}
          <button onClick={() => run('Refreshing deployment', () => refresh(detail.id))}>
            Refresh deployment
          </button>
          <button
            onClick={() =>
              run('Redeploying', async () => {
                await operation('redeployApp', { id: detail.id });
                await refresh(detail.id);
              })
            }
          >
            Redeploy application
          </button>
          {detail.publicUrl && (
            <a href={detail.publicUrl} target="_blank" rel="noreferrer">
              Open live application
            </a>
          )}
          {detail.releases.map((r) => (
            <p key={r.id}>
              <code>{r.commitSha?.slice(0, 9) || r.id.slice(0, 8)}</code> · {r.status}{' '}
              {r.failureReason}
              {r.status === 'superseded' && (
                <button
                  onClick={() =>
                    run('Rolling back', async () => {
                      await operation('restoreRelease', { id: detail.id, release: r.id });
                      await refresh(detail.id);
                    })
                  }
                >
                  Restore release
                </button>
              )}
            </p>
          ))}
          {detail.buildLog && (
            <details open>
              <summary>Build log</summary>
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {detail.buildLog}
              </pre>
            </details>
          )}
          {detail.runtimeLog && (
            <details>
              <summary>Runtime log</summary>
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                {detail.runtimeLog}
              </pre>
            </details>
          )}
          {detail.source.repoUrl && (
            <details>
              <summary>Environment variables</summary>
              <p>
                Configured names: {detail.envKeys.join(', ') || 'none'}. Saving replaces the
                configuration. Redeploy to apply.
              </p>
              <label>
                One NAME=value per line
                <textarea
                  autoComplete="off"
                  spellCheck={false}
                  value={env}
                  onChange={(e) => setEnv(e.target.value)}
                />
              </label>
              <button onClick={() => run('Saving encrypted variables', save)}>
                Replace environment
              </button>
            </details>
          )}
        </>
      )}
      {busy && <p role="status">{busy}…</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
