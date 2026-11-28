import Docker from "dockerode";
import { DeployError } from "./types.js";

export class EngineError extends Error {
  constructor(message: string, readonly cause?: Error) {
    super(message);
    this.name = "EngineError";
  }
}

export interface DockerEngineOptions {
  socketPath: string;
  pullTimeoutMs?: number;
}

export class DockerEngine {
  private readonly docker: Docker;

  constructor(private readonly options: DockerEngineOptions) {
    this.docker = new Docker({
      socketPath: options.socketPath,
      // Don't use the default Promise-based API; we'll use callbacks for streaming
    });
  }

  async ping(): Promise<void> {
    try {
      await this.docker.ping();
    } catch (error) {
      throw new EngineError(`Docker engine not reachable: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async ensureNetwork(name: string, labels?: Record<string, string>): Promise<void> {
    try {
      const networks = await this.docker.listNetworks({ filters: { name: [name] } });
      if (networks.length > 0) return;
      await this.docker.createNetwork({
        Name: name,
        Driver: "bridge",
        Labels: labels ?? {},
        EnableIPv6: false,
        Internal: false,
      });
    } catch (error) {
      throw new EngineError(`Failed to create network ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async removeNetwork(name: string): Promise<void> {
    try {
      const network = this.docker.getNetwork(name);
      await network.remove();
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode !== 404) {
        throw new EngineError(`Failed to remove network ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
      }
    }
  }

  async createVolume(name: string, labels?: Record<string, string>): Promise<void> {
    try {
      const volumes = await this.docker.listVolumes({ filters: { name: [name] } });
      if (volumes.Volumes?.some((v) => v.Name === name)) return;
      await this.docker.createVolume({ Name: name, Labels: labels ?? {} });
    } catch (error) {
      throw new EngineError(`Failed to create volume ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async removeVolume(name: string): Promise<void> {
    try {
      const volume = this.docker.getVolume(name);
      await volume.remove();
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode !== 404) {
        throw new EngineError(`Failed to remove volume ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
      }
    }
  }

  async listVolumes(filterLabel?: string): Promise<string[]> {
    try {
      const filters: Record<string, string[]> = {};
      if (filterLabel) filters.label = [filterLabel];
      const result = await this.docker.listVolumes({ filters });
      return result.Volumes?.map((v) => v.Name) ?? [];
    } catch (error) {
      throw new EngineError(`Failed to list volumes: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async pull(image: string, timeoutMs = 5 * 60_000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new EngineError(`Pull timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.docker.pull(image, (err, stream) => {
        clearTimeout(timer);
        if (err) return reject(new EngineError(`Failed to pull ${image}: ${err.message}`, err));
        if (!stream) return reject(new EngineError(`No stream returned for pull ${image}`));

        this.docker.modem.followProgress(stream, onFinished, onProgress);

        function onFinished(err: Error | null): void {
          if (err) reject(new EngineError(`Pull failed for ${image}: ${err.message}`, err));
          else resolve();
        }

        function onProgress(event: Record<string, unknown>): void {
          // Progress events are emitted but we don't need to handle them here
        }
      });
    });
  }

  async createContainer(name: string, config: Docker.ContainerCreateOptions): Promise<void> {
    try {
      await this.docker.createContainer({ ...config, name });
    } catch (error) {
      const err = error as { statusCode?: number; json?: { message?: string } };
      if (err.statusCode === 409) {
        // Container with this name already exists
        throw new EngineError(`Container ${name} already exists`);
      }
      throw new EngineError(`Failed to create container ${name}: ${err.json?.message ?? error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async startContainer(name: string): Promise<void> {
    try {
      const container = this.docker.getContainer(name);
      await container.start();
    } catch (error) {
      throw new EngineError(`Failed to start container ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async stopContainer(name: string, timeout = 10): Promise<void> {
    try {
      const container = this.docker.getContainer(name);
      await container.stop({ t: timeout });
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode !== 404 && err.statusCode !== 304) {
        throw new EngineError(`Failed to stop container ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
      }
    }
  }

  async removeContainer(name: string, force = true): Promise<void> {
    try {
      const container = this.docker.getContainer(name);
      await container.remove({ force, v: true });
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode !== 404) {
        throw new EngineError(`Failed to remove container ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
      }
    }
  }

  async inspectContainer(name: string): Promise<Docker.ContainerInspectInfo | null> {
    try {
      const container = this.docker.getContainer(name);
      return await container.inspect();
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode === 404) return null;
      throw new EngineError(`Failed to inspect container ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async listContainers(filterLabel?: string): Promise<string[]> {
    try {
      const filters: Record<string, string[]> = { status: ["created", "running", "paused", "restarting", "exited", "dead"] };
      if (filterLabel) filters.label = [filterLabel];
      const containers = await this.docker.listContainers({ all: true, filters });
      return containers.map((c) => c.Names[0]?.replace(/^\//, "") ?? c.Id).filter(Boolean);
    } catch (error) {
      throw new EngineError(`Failed to list containers: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async connectNetwork(networkName: string, containerName: string, aliases: string[] = []): Promise<void> {
    try {
      const network = this.docker.getNetwork(networkName);
      await network.connect({ Container: containerName, EndpointConfig: { Aliases: aliases } });
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode !== 404 && err.statusCode !== 304) {
        throw new EngineError(`Failed to connect ${containerName} to ${networkName}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
      }
    }
  }

  async containerLogs(name: string, tail: number): Promise<string | null> {
    try {
      const container = this.docker.getContainer(name);
      const stream = await container.logs({ stdout: true, stderr: true, tail, follow: false });
      return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        stream.on("data", (chunk: Buffer) => chunks.push(chunk));
        stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        stream.on("error", reject);
      });
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode === 404) return null;
      throw new EngineError(`Failed to get logs for ${name}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async receivedBytes(containerName: string): Promise<number | null> {
    try {
      const container = this.docker.getContainer(containerName);
      const stats = await container.stats({ stream: false });
      return stats.network?.rx_bytes ?? null;
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode === 404) return null;
      throw new EngineError(`Failed to get network stats for ${containerName}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
    }
  }

  async removeImage(image: string): Promise<void> {
    try {
      await this.docker.getImage(image).remove({ force: true, noprune: false });
    } catch (error) {
      const err = error as { statusCode?: number };
      if (err.statusCode !== 404) {
        throw new EngineError(`Failed to remove image ${image}: ${error instanceof Error ? error.message : String(error)}`, error instanceof Error ? error : undefined);
      }
    }
  }

  async buildImage(contextPath: string, options: {
    dockerfile: string;
    tag: string;
    buildArgs?: Record<string, string>;
    target?: string;
    onProgress?: (event: Docker.BuildOutput) => void;
  }): Promise<void> {
    return new Promise((resolve, reject) => {
      const tar = await import("tar-fs");
      const pack = tar.pack(contextPath, {
        ignore: (name) => name === ".git" || name.startsWith(".git/"),
      });

      this.docker.buildImage(pack, {
        dockerfile: options.dockerfile,
        t: options.tag,
        buildargs: options.buildArgs,
        target: options.target,
        forcerm: true,
        pull: false,
        networkmode: "default",
      }, (err, stream) => {
        if (err) return reject(new EngineError(`Build failed to start: ${err.message}`, err));
        if (!stream) return reject(new EngineError("No build stream returned"));

        this.docker.modem.followProgress(stream, onFinished, onProgress);

        function onFinished(err: Error | null, output: Docker.BuildOutput[]): void {
          if (err) {
            const reason = output
              .reverse()
              .find((o) => o.error)
              ?.error ?? err.message;
            reject(new DeployError(`Build failed: ${reason}`));
          } else {
            resolve();
          }
        }

        function onProgress(event: Docker.BuildOutput): void {
          options.onProgress?.(event);
        }
      });
    });
  }
}