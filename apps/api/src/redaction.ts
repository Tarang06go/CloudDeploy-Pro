export const MASK = '[redacted]';
const sensitive = (name: string) =>
  /secret|password|passwd|token|credential|private|key|database_url|dsn/i.test(name);

export function publicEnv(env: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(env).map(([key, value]) => [key, sensitive(key) ? MASK : value])
  );
}

export function redact(text: string, env: Record<string, string>) {
  const values = Object.entries(env)
    .filter(([name, value]) => sensitive(name) && value.length)
    .map(([, value]) => value);
  for (const value of values.sort((a, b) => b.length - a.length))
    text = text.split(value).join(MASK);
  return text;
}
