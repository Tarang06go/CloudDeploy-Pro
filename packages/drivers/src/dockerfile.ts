import { readFile } from "node:fs/promises";
import { join, posix, relative, sep } from "node:path";
import { DeployError } from "./types.js";

const SKIP_DIRS = new Set(["node_modules", ".git", "vendor", "test", "tests", "__tests__", "spec", "fixtures", "dist", "build", "out"]);

/** Find all Dockerfiles in the repository up to 3 levels deep. */
export async function findDockerfiles(root: string): Promise<string[]> {
  const results: string[] = [];
  await walk(root, "", 0, results);
  return results.sort();
}

async function walk(root: string, current: string, depth: number, results: string[]): Promise<void> {
  if (depth > 3) return;
  const dir = join(root, ...current.split("/"));
  let entries;
  try {
    entries = await (await import("node:fs/promises")).readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const rel = current ? posix.join(current, entry.name) : entry.name;
    if (entry.isDirectory()) {
      await walk(root, rel, depth + 1, results);
    } else if (entry.isFile() && (entry.name === "Dockerfile" || entry.name === "Containerfile")) {
      results.push(rel);
    }
  }
}

/** Choose the best Dockerfile: root first, then fewest path segments. */
export function chooseDockerfile(candidates: string[], repoUrl: string): string {
  if (candidates.length === 0) {
    throw new DeployError(
      `No Dockerfile found in ${repoUrl}. Add a Dockerfile or set the Dockerfile path in the project settings.`,
    );
  }
  if (candidates.length === 1) return candidates[0]!;

  const rootDockerfile = candidates.find((c) => !c.includes("/"));
  if (rootDockerfile) return rootDockerfile;

  candidates.sort((a, b) => a.split("/").length - b.split("/").length);
  const minDepth = candidates[0]!.split("/").length;
  const atMinDepth = candidates.filter((c) => c.split("/").length === minDepth);

  if (atMinDepth.length === 1) return atMinDepth[0]!;

  throw new DeployError(
    `Multiple Dockerfiles found at the same depth in ${repoUrl}. Candidates: ${atMinDepth.join(", ")}. Specify the Dockerfile path in project settings.`,
  );
}

/** Extract the first EXPOSE port from a Dockerfile. */
export function parseExposedPort(dockerfile: string): number | null {
  const lines = dockerfile.split("\n");
  let lastExposePort: number | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) continue;
    const match = /^EXPOSE\s+(\d+)/i.exec(trimmed);
    if (match) {
      const port = Number(match[1]);
      if (port >= 1 && port <= 65535) lastExposePort = port;
    }
  }
  return lastExposePort;
}

/** Read a Dockerfile from the repository, resolving symlinks safely. */
export async function readDockerfile(root: string, path: string): Promise<string> {
  const absolute = join(root, ...path.split("/"));
  try {
    const [real, rootReal] = await Promise.all([
      (await import("node:fs/promises")).realpath(absolute),
      (await import("node:fs/promises")).realpath(root),
    ]);
    const inside = relative(rootReal, real);
    if (inside.startsWith("..") || inside.split(sep).includes("..")) {
      throw new DeployError(`Dockerfile ${path} is outside the repository.`);
    }
    return await readFile(real, "utf8");
  } catch (error) {
    if (error instanceof DeployError) throw error;
    throw new DeployError(`Dockerfile ${path} does not exist or cannot be read.`);
  }
}