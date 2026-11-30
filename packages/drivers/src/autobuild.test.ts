import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { generateDockerfile } from './autobuild.js';
import { parseExposedPort } from './dockerfile.js';

async function fixture(files: Record<string, string>, run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'kavyr-detect-'));
  try {
    for (const [name, contents] of Object.entries(files)) {
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents);
    }
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
for (const [title, files, port, pattern] of [
  [
    'nested Vite',
    {
      'web/package.json': JSON.stringify({
        scripts: { build: 'vite build' },
        devDependencies: { vite: '7' },
      }),
    },
    8080,
    /npm run build/,
  ],
  [
    'Next',
    {
      'package.json': JSON.stringify({
        dependencies: { next: '15' },
        scripts: { start: 'next start', build: 'next build' },
      }),
    },
    3000,
    /NODE_ENV=production/,
  ],
  [
    'Express',
    {
      'package.json': JSON.stringify({ dependencies: { express: '5' }, main: 'app.js' }),
      'app.js': 'app.listen(4555)',
    },
    4555,
    /app.js/,
  ],
  ['Flask', { 'requirements.txt': 'Flask', 'app.py': 'app = Flask(__name__)' }, 8000, /app:app/],
  ['FastAPI', { 'requirements.txt': 'fastapi', 'main.py': 'api = FastAPI()' }, 8000, /main:api/],
  [
    'Django',
    {
      'requirements.txt': 'Django',
      'manage.py': "os.environ.setdefault('DJANGO_SETTINGS_MODULE','project.settings')",
    },
    8000,
    /project.wsgi:application/,
  ],
  ['Spring', { 'pom.xml': '<artifactId>spring-boot-maven-plugin</artifactId>' }, 8080, /mvn -B/],
  ['static', { 'index.html': 'hello' }, 8080, /COPY --from=assets/],
] as [string, Record<string, string>, number, RegExp][]) {
  test('generates ' + title, () =>
    fixture(files, async (root) => {
      const path = await generateDockerfile(root, () => {});
      const text = await readFile(join(root, path), 'utf8');
      assert.equal(parseExposedPort(text), port);
      assert.match(text, pattern);
      assert.match(await readFile(join(root, path + '.dockerignore'), 'utf8'), /\.env/);
    })
  );
}
test('reports missing secret names and keeps values outside the generated recipe', () =>
  fixture(
    {
      'package.json': '{"scripts":{"start":"node app.js"}}',
      'app.js': "if (!process.env.API_KEY) throw Error('missing')",
    },
    async (root) => {
      await assert.rejects(
        generateDockerfile(root, () => {}),
        /API_KEY/
      );
      const file = await generateDockerfile(root, () => {}, { API_KEY: 'fixture-secret' });
      assert.ok(!(await readFile(join(root, file), 'utf8')).includes('fixture-secret'));
    }
  ));
test('reports ambiguous applications', () =>
  fixture({ 'app1/index.html': 'a', 'app2/index.html': 'b' }, async (root) => {
    await assert.rejects(
      generateDockerfile(root, () => {}),
      /Multiple applications/
    );
  }));
test('refuses to overwrite a repository-owned recipe', () =>
  fixture({ 'index.html': 'a', 'Dockerfile.kavyr': 'keep' }, async (root) => {
    await assert.rejects(generateDockerfile(root, () => {}));
    assert.equal(await readFile(join(root, 'Dockerfile.kavyr'), 'utf8'), 'keep');
  }));
test('selects a workspace application and installs dependencies at the lockfile root', () =>
  fixture(
    {
      'package.json': '{"workspaces":["apps/*"]}',
      'package-lock.json': '{}',
      'apps/ui/package.json': '{"scripts":{"build":"vite build"},"dependencies":{"vite":"6"}}',
      'apps/api/package.json': '{"scripts":{"start":"node index.js"}}',
    },
    async (root) => {
      await assert.rejects(
        generateDockerfile(root, () => {}),
        /Multiple applications/
      );
      const path = await generateDockerfile(root, () => {}, {}, 'apps/ui');
      assert.equal(path, 'Dockerfile.kavyr');
      const recipe = await readFile(join(root, path), 'utf8');
      assert.match(recipe, /RUN npm ci\nWORKDIR \/app\/apps\/ui/);
      assert.match(recipe, /COPY --from=build \/app\/apps\/ui\/dist/);
    }
  ));
