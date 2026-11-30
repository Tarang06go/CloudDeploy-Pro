// Export the same Next.js shell used by the private dashboard, with the public access boundary.
import { cp, mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const web = resolve('apps/web');
const require = createRequire(join(web, 'package.json'));
const dir = await mkdtemp(join(web, '.pages-'));
try {
  const app = join(dir, 'src/app');
  await mkdir(app, { recursive: true });
  for (const file of ['layout.tsx', 'globals.css', 'navigation.tsx', 'sign-out.tsx', 'icon.svg']) {
    await cp(join(web, 'src/app', file), join(app, file));
  }
  await cp(join(web, 'src/lib'), join(dir, 'src/lib'), { recursive: true });
  await cp(join(web, 'src/app/public-workspace.tsx'), join(app, 'public-workspace.tsx'));
  await cp(join(web, 'src/app/cloud-client.ts'), join(app, 'cloud-client.ts'));
  await cp(join(web, 'src/app/repository-deploy.tsx'), join(app, 'repository-deploy.tsx'));
  await cp(join(web, 'tsconfig.json'), join(dir, 'tsconfig.json'));
  await cp(join(web, 'package.json'), join(dir, 'package.json'));
  await mkdir(join(dir, 'public'), { recursive: true });
  await writeFile(
    join(dir, 'next.config.mjs'),
    "export default {output:'export',basePath:'/CloudDeploy-Pro/workspace',trailingSlash:true,experimental:{cpus:2}};"
  );
  for (const section of [
    'Overview',
    'Applications',
    'Deployments',
    'Compute',
    'Observability',
    'Infrastructure',
    'Settings',
  ]) {
    const page = section === 'Overview' ? app : join(app, section.toLowerCase());
    await mkdir(page, { recursive: true });
    await writeFile(
      join(page, 'page.tsx'),
      "import PublicWorkspace from '@/app/public-workspace'; export default function Page(){return <PublicWorkspace section=" +
        JSON.stringify(section) +
        ' />}'
    );
  }
  execFileSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build', dir], {
    stdio: 'inherit',
    env: { ...process.env, NEXT_PUBLIC_PAGES: '1', NEXT_TELEMETRY_DISABLED: '1' },
  });
  await cp(join(dir, 'out'), resolve('showcase/workspace'), { recursive: true });
} finally {
  await rm(dir, { recursive: true, force: true });
}
