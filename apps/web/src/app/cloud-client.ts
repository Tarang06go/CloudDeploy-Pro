const endpoint = process.env.NEXT_PUBLIC_MANAGER_API?.replace(/\/$/, '');
const domain = process.env.NEXT_PUBLIC_LOGIN_DOMAIN;
const client = process.env.NEXT_PUBLIC_LOGIN_CLIENT;
export const configured = Boolean(endpoint && domain && client);
const redirect = () => location.origin + '/CloudDeploy-Pro/workspace/';
const key = 'kavyr-oauth';
let token = '';
let expiry = 0;
let refreshToken = '';
let renewing: Promise<void> | undefined;
let exchange: Promise<void> | undefined;
export function signedIn() {
  return !!token && (Date.now() < expiry || !!refreshToken);
}
export function signOut() {
  token = '';
  refreshToken = '';
  expiry = 0;
  location.assign(
    domain + '/logout?' + new URLSearchParams({ client_id: client!, logout_uri: redirect() })
  );
}
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
export async function signIn() {
  const verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
  const state = crypto.randomUUID();
  sessionStorage.setItem(key, JSON.stringify({ verifier, state, time: Date.now() }));
  const challenge = encode(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  );
  location.assign(
    domain +
      '/oauth2/authorize?' +
      new URLSearchParams({
        client_id: client!,
        response_type: 'code',
        scope: 'openid',
        redirect_uri: redirect(),
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      })
  );
}
export async function finishLogin() {
  if (exchange) return exchange;
  const query = new URLSearchParams(location.search);
  if (!query.has('code') && !query.has('error')) return;
  history.replaceState(null, '', location.pathname);
  exchange = (async () => {
    const pending = JSON.parse(sessionStorage.getItem(key) || 'null');
    sessionStorage.removeItem(key);
    if (
      !pending ||
      pending.state !== query.get('state') ||
      Date.now() - pending.time > 600000 ||
      !query.has('code')
    )
      throw Error('Sign-in expired. Please sign in again.');
    const response = await fetch(domain + '/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: client!,
        code: query.get('code')!,
        redirect_uri: redirect(),
        code_verifier: pending.verifier,
      }),
    });
    if (!response.ok) throw Error('Sign-in failed. Please sign in again.');
    const auth = await response.json();
    token = auth.access_token;
    refreshToken = auth.refresh_token || '';
    expiry = Date.now() + auth.expires_in * 1000;
  })();
  try {
    await exchange;
  } finally {
    exchange = undefined;
  }
}
export async function request(path: string, data?: object, retries = 0): Promise<any> {
  if (refreshToken && Date.now() >= expiry - 30000) {
    renewing ??= (async () => {
      const previous = refreshToken;
      const response = await fetch(domain + '/oauth2/token', {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: client!,
          refresh_token: previous,
        }),
      });
      if (!response.ok) {
        if (response.status === 400 && refreshToken === previous) {
          token = '';
          refreshToken = '';
        }
        throw Error('Could not renew the session. Please retry or sign in again.');
      }
      const auth = await response.json();
      if (refreshToken === previous) {
        token = auth.access_token;
        refreshToken = auth.refresh_token || previous;
        expiry = Date.now() + auth.expires_in * 1000;
      }
    })().finally(() => {
      renewing = undefined;
    });
    await renewing;
  }
  if (!signedIn()) throw Error('Your session has expired. Sign in again.');
  const response = await fetch(endpoint + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
    cache: 'no-store',
  });
  if (response.status === 401) {
    token = '';
    refreshToken = '';
    throw Error('Your session has expired. Sign in again.');
  }
  const out = await response.json();
  // The manager rejects contention before dispatching any command. Retry only
  // these explicit pre-dispatch responses, never an ambiguous network failure.
  if (
    path === '/guest' &&
    retries < 4 &&
    ((response.status === 409 &&
      [
        'Another operation is in progress. Retry shortly.',
        'Your previous operation is still running.',
      ].includes(out.message)) ||
      (response.status === 429 && out.message === 'Wait before submitting another operation.'))
  ) {
    await new Promise((resolve) => setTimeout(resolve, 2100 + Math.random() * 300));
    return request(path, data, retries + 1);
  }
  if (!response.ok)
    throw Error(out.message || 'The environment manager could not complete the request.');
  return out;
}
