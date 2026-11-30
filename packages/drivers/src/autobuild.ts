import { readdir, readFile, lstat, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { DeployError } from './types.js';
import { SKIPPED_DIRECTORIES } from './dockerfile.js';

type Recipe = { framework: string; text: string };
const staticServer = 'FROM nginxinc/nginx-unprivileged:stable-alpine\nEXPOSE 8080\n';
const copyStatic =
  'FROM alpine:3.22 AS assets\nWORKDIR /source\nCOPY . .\nRUN mkdir /site && find . -type f ! -path \'*/.*\' | grep -Ei \'\\.(html?|css|js|mjs|wasm|png|webp|gif|jpe?g|svg|ico|woff2?|ttf)$\' | while IFS= read -r f; do mkdir -p "/site/$(dirname "$f")" && cp "$f" "/site/$f"; done\n' +
  staticServer +
  'COPY --from=assets /site/ /usr/share/nginx/html/';
async function regularText(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > 1024 * 1024)
    throw new DeployError('Application manifest must be a regular file smaller than 1 MiB.');
  return readFile(path, 'utf8');
}
async function recipe(
  dir: string,
  files: Set<string>,
  workspace?: { dir: string; files: Set<string> }
): Promise<Recipe | undefined> {
  if (files.has('package.json')) {
    const pkg = JSON.parse(await regularText(join(dir, 'package.json')));
    const deps = { ...pkg.devDependencies, ...pkg.dependencies },
      scripts = pkg.scripts ?? {};
    if (pkg.workspaces || files.has('pnpm-workspace.yaml')) return;
    if (
      !scripts.start &&
      !scripts.build &&
      !pkg.main &&
      !['server.js', 'index.js', 'app.js'].some((x) => files.has(x))
    )
      return;
    const locks = workspace?.files ?? files;
    const install = locks.has('pnpm-lock.yaml')
      ? 'corepack enable && pnpm install --frozen-lockfile'
      : locks.has('yarn.lock')
        ? 'corepack enable && yarn install --frozen-lockfile'
        : locks.has('package-lock.json')
          ? 'npm ci'
          : 'npm install';
    const base =
      'FROM node:22-bookworm-slim AS build\nWORKDIR /app\nCOPY . .\nRUN ' +
      install +
      '\n' +
      (workspace ? 'WORKDIR /app/' + workspace.dir + '\n' : '');
    if (
      (deps.vite || deps['react-scripts']) &&
      scripts.build &&
      !deps.next &&
      !scripts.start?.includes('node ')
    ) {
      const output = deps.vite ? 'dist' : 'build';
      return {
        framework: deps.vite ? 'Vite' : 'Create React App',
        text:
          base +
          'RUN npm run build\n' +
          staticServer +
          'COPY --from=build /app/' +
          (workspace ? workspace.dir + '/' : '') +
          output +
          "/ /usr/share/nginx/html/\nUSER root\nRUN printf 'server { listen 8080; root /usr/share/nginx/html; location / { try_files $uri $uri/ /index.html; } }' > /etc/nginx/conf.d/default.conf\nUSER 101",
      };
    }
    const entry = [pkg.main, 'server.js', 'index.js', 'app.js'].find(
      (x) => typeof x === 'string' && files.has(x) && /^[\w.-]+\.m?js$/.test(x)
    );
    const cmd = scripts.start ? ['npm', 'start'] : entry ? ['node', entry] : null;
    if (!cmd)
      throw new DeployError(
        'No Node start command detected. Add scripts.start to package.json or supply a Dockerfile.'
      );
    let port = 3000;
    if (entry) {
      const source = await regularText(join(dir, entry));
      const found = /\.listen\(\s*(\d{2,5})\b/.exec(source);
      if (found && +found[1]! <= 65535) port = Number(found[1]);
    }
    return {
      framework: deps.next ? 'Next.js' : deps.express ? 'Express' : 'Node.js',
      text:
        base +
        (scripts.build ? 'RUN npm run build\n' : '') +
        'ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=' +
        port +
        '\nUSER node\nEXPOSE ' +
        port +
        '\nCMD ' +
        JSON.stringify(cmd),
    };
  }
  if (files.has('requirements.txt') || files.has('pyproject.toml')) {
    const requirements = await regularText(
      join(dir, files.has('requirements.txt') ? 'requirements.txt' : 'pyproject.toml')
    );
    let cmd: string[] | undefined,
      framework = 'Python';
    if (files.has('manage.py')) {
      const module = /['"]([\w.]+)\.settings['"]/.exec(
        await regularText(join(dir, 'manage.py'))
      )?.[1];
      if (module) {
        framework = 'Django';
        cmd = ['gunicorn', '--bind', '0.0.0.0:8000', module + '.wsgi:application'];
      }
    } else
      for (const name of ['main.py', 'app.py', 'application.py', 'server.py'].filter((n) =>
        files.has(n)
      )) {
        const src = await regularText(join(dir, name)),
          app = /^([A-Za-z_]\w*)\s*(?::[^=\n]+)?=\s*(Flask|FastAPI)\(/m.exec(src);
        if (app) {
          framework = app[2]!;
          const target = name.slice(0, -3) + ':' + app[1];
          cmd =
            framework === 'Flask'
              ? ['gunicorn', '--bind', '0.0.0.0:8000', target]
              : ['uvicorn', target, '--host', '0.0.0.0', '--port', '8000'];
          break;
        }
      }
    if (!cmd)
      throw new DeployError(
        'Python dependencies found. Add a Dockerfile with the WSGI/ASGI module and port; no conventional Flask, FastAPI or Django entry point was found.'
      );
    const server = cmd[0]!;
    return {
      framework,
      text:
        'FROM python:3.12-slim\nWORKDIR /app\nCOPY . .\nRUN pip install --no-cache-dir ' +
        (files.has('requirements.txt') ? '-r requirements.txt' : '.') +
        (new RegExp('^' + server + '\\b', 'im').test(requirements) ? '' : ' ' + server) +
        '\nENV PORT=8000 PYTHONDONTWRITEBYTECODE=1\nUSER 65532\nEXPOSE 8000\nCMD ' +
        JSON.stringify(cmd),
    };
  }
  if (
    files.has('pom.xml') &&
    /spring-boot-maven-plugin|<mainClass>/.test(await regularText(join(dir, 'pom.xml')))
  )
    return {
      framework: 'Java executable JAR (Maven)',
      text: 'FROM maven:3.9-eclipse-temurin-21 AS build\nWORKDIR /app\nCOPY . .\nRUN mvn -B -DskipTests package && cp target/*.jar /app/service.jar\nFROM eclipse-temurin:21-jre\nCOPY --from=build /app/service.jar /service.jar\nUSER 65532\nEXPOSE 8080\nCMD ["java","-jar","/service.jar"]',
    };
  const gradle = ['build.gradle', 'build.gradle.kts'].find((name) => files.has(name));
  if (
    gradle &&
    files.has('gradlew') &&
    (await regularText(join(dir, gradle))).includes('org.springframework.boot')
  )
    return {
      framework: 'Spring Boot (Gradle)',
      text: 'FROM eclipse-temurin:21-jdk AS build\nWORKDIR /app\nCOPY . .\nRUN sh gradlew --no-daemon bootJar && cp build/libs/*.jar /app/service.jar\nFROM eclipse-temurin:21-jre\nCOPY --from=build /app/service.jar /service.jar\nUSER 65532\nEXPOSE 8080\nCMD ["java","-jar","/service.jar"]',
    };
  if (files.has('index.html')) return { framework: 'Static HTML', text: copyStatic };
}
export async function generateDockerfile(
  root: string,
  log: (message: string) => void,
  env: Record<string, string> = {},
  selectedDir?: string
) {
  const found: { dir: string; plan: Recipe }[] = [];
  let visited = 0;
  const rootFiles = new Set(
    (await readdir(root, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name)
  );
  const shared =
    rootFiles.has('pnpm-workspace.yaml') ||
    (rootFiles.has('package.json') &&
      !!JSON.parse(await regularText(join(root, 'package.json'))).workspaces);
  async function walk(dir: string, depth: number) {
    if (++visited > 500)
      throw new DeployError('Repository scan exceeds 500 directories. Supply a Dockerfile path.');
    const entries = await readdir(join(root, dir), { withFileTypes: true });
    const files = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    if (!/^[A-Za-z0-9._/-]+$/.test(dir)) return;
    const plan = await recipe(
      join(root, dir),
      files,
      shared && dir !== '.' && files.has('package.json') ? { dir, files: rootFiles } : undefined
    );
    if (plan) {
      found.push({ dir, plan });
      return;
    }
    if (depth < 3)
      for (const e of entries.filter(
        (e) =>
          e.isDirectory() &&
          !e.name.startsWith('.') &&
          !SKIPPED_DIRECTORIES.has(e.name) &&
          !['dist', 'build', 'target'].includes(e.name)
      ))
        await walk(posix.join(dir, e.name), depth + 1);
  }
  if (selectedDir && (selectedDir.startsWith('/') || selectedDir.split('/').includes('..')))
    throw new DeployError('Invalid application directory.');
  await walk(selectedDir || '.', 0);
  if (found.length !== 1)
    throw new DeployError(
      found.length
        ? 'Multiple applications found: ' +
            found.map((x) => x.dir).join(', ') +
            '. Select the application directory under Build overrides.'
        : 'No supported web application found. Supply a Dockerfile with a start command and EXPOSE port.'
    );
  const { dir, plan } = found[0]!,
    path = posix.join(
      shared && (await readdir(join(root, dir))).includes('package.json') ? '.' : dir,
      'Dockerfile.kavyr'
    );
  const appDir = join(root, dir);
  const entries = await readdir(appDir, { withFileTypes: true });
  const required = new Set<string>();
  for (const file of entries.filter(
    (e) => e.isFile() && /^(app|main|server|index|settings)\.(py|[cm]?js|ts)$/.test(e.name)
  )) {
    const text = await regularText(join(appDir, file.name));
    for (const match of text.matchAll(
      /^(?:\w+\s*=\s*os\.environ\[['"]([A-Z_][A-Z0-9_]*)['"]\]|if\s*\(\s*!process\.env\.([A-Z_][A-Z0-9_]*)\s*\)\s*\{?\s*throw\b)/gm
    )) {
      const key = match[1] ?? match[2]!;
      if (key !== 'PORT' && !env[key]) required.add(key);
    }
  }
  if (required.size)
    throw new DeployError(
      'Set these required runtime variables in the project environment and redeploy: ' +
        [...required].join(', ')
    );
  const context = join(root, posix.dirname(path));
  const existing = (await readdir(context, { withFileTypes: true })).some(
    (e) => e.name === '.dockerignore' && e.isFile()
  )
    ? await regularText(join(context, '.dockerignore'))
    : '';
  await writeFile(
    join(root, path + '.dockerignore'),
    existing +
      '\n.git\n**/.git\nnode_modules\n**/node_modules\n.env\n.env.*\n**/.env\n**/.env.*\n*.pem\n*.key\n',
    { flag: 'wx' }
  );
  await writeFile(join(root, path), plan.text + '\n', { flag: 'wx' });
  log('==> Detected ' + plan.framework + ' in ' + dir + '; generated ' + path + '\n');
  return path;
}
