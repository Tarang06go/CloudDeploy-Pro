import { describe, it, expect } from "vitest";
import {
  normalizeImageReference,
  normalizeRepoUrl,
  projectNameFromRepo,
  canTransition,
  isActiveDeployment,
  isSettling,
  describeSource,
  IMAGE_REFERENCE_PATTERN,
  GITHUB_REPO_PATTERN,
  BRANCH_PATTERN,
  REPO_PATH_PATTERN,
  PROJECT_NAME_PATTERN,
  ENV_KEY_PATTERN,
  createProjectRequestSchema,
  updateProjectRequestSchema,
  jobSubmitSchema,
  DEPLOYMENT_STATUSES,
  JOB_HANDLERS,
} from "./index.js";

describe("normalizeImageReference", () => {
  it("expands short names to docker.io/library/", () => {
    expect(normalizeImageReference("nginx")).toBe("docker.io/library/nginx:latest");
    expect(normalizeImageReference("nginx:alpine")).toBe("docker.io/library/nginx:alpine");
  });

  it("expands user/repo to docker.io/", () => {
    expect(normalizeImageReference("user/app")).toBe("docker.io/user/app:latest");
    expect(normalizeImageReference("user/app:tag")).toBe("docker.io/user/app:tag");
  });

  it("preserves registry references", () => {
    expect(normalizeImageReference("ghcr.io/user/app")).toBe("ghcr.io/user/app:latest");
    expect(normalizeImageReference("ghcr.io/user/app:v1.0.0")).toBe("ghcr.io/user/app:v1.0.0");
    expect(normalizeImageReference("localhost:5000/app")).toBe("localhost:5000/app:latest");
    expect(normalizeImageReference("registry.example.com:5000/app")).toBe("registry.example.com:5000/app:latest");
  });

  it("preserves digests", () => {
    expect(normalizeImageReference("nginx@sha256:abc123")).toBe("docker.io/library/nginx@sha256:abc123");
  });
});

describe("normalizeRepoUrl", () => {
  it("normalizes valid GitHub URLs", () => {
    expect(normalizeRepoUrl("https://github.com/owner/repo")).toBe("https://github.com/owner/repo");
    expect(normalizeRepoUrl("https://github.com/owner/repo.git")).toBe("https://github.com/owner/repo");
    expect(normalizeRepoUrl("https://github.com/owner/repo/")).toBe("https://github.com/owner/repo");
  });

  it("rejects invalid URLs", () => {
    expect(normalizeRepoUrl("https://gitlab.com/owner/repo")).toBeNull();
    expect(normalizeRepoUrl("https://github.com/owner")).toBeNull();
    expect(normalizeRepoUrl("git@github.com:owner/repo.git")).toBeNull();
    expect(normalizeRepoUrl("https://github.com/owner/.")).toBeNull();
    expect(normalizeRepoUrl("https://github.com/owner/..")).toBeNull();
  });
});

describe("projectNameFromRepo", () => {
  it("derives valid DNS label from repo name", () => {
    expect(projectNameFromRepo("https://github.com/owner/my-app")).toBe("my-app");
    expect(projectNameFromRepo("https://github.com/owner/My_App")).toBe("my-app");
    expect(projectNameFromRepo("https://github.com/owner/My.App")).toBe("my-app");
    expect(projectNameFromRepo("https://github.com/owner/Simple")).toBe("simple");
  });

  it("handles edge cases", () => {
    expect(projectNameFromRepo("https://github.com/owner/a")).toMatch(/^app-a0$/);
    expect(projectNameFromRepo("https://github.com/owner/123")).toMatch(/^app-123$/);
    expect(projectNameFromRepo("https://github.com/owner/---")).toMatch(/^app-000$/);
  });
});

describe("deployment state machine", () => {
  it("allows valid transitions", () => {
    expect(canTransition("pending", "building")).toBe(true);
    expect(canTransition("pending", "deploying")).toBe(true);
    expect(canTransition("pending", "failed")).toBe(true);
    expect(canTransition("pending", "cancelled")).toBe(true);
    expect(canTransition("building", "deploying")).toBe(true);
    expect(canTransition("building", "failed")).toBe(true);
    expect(canTransition("building", "cancelled")).toBe(true);
    expect(canTransition("deploying", "live")).toBe(true);
    expect(canTransition("deploying", "failed")).toBe(true);
    expect(canTransition("deploying", "cancelled")).toBe(true);
    expect(canTransition("live", "superseded")).toBe(true);
  });

  it("rejects invalid transitions", () => {
    expect(canTransition("live", "building")).toBe(false);
    expect(canTransition("live", "deploying")).toBe(false);
    expect(canTransition("failed", "live")).toBe(false);
    expect(canTransition("superseded", "live")).toBe(false);
    expect(canTransition("cancelled", "pending")).toBe(false);
  });

  it("identifies active deployments", () => {
    expect(isActiveDeployment("pending")).toBe(true);
    expect(isActiveDeployment("building")).toBe(true);
    expect(isActiveDeployment("deploying")).toBe(true);
    expect(isActiveDeployment("live")).toBe(false);
    expect(isActiveDeployment("failed")).toBe(false);
  });

  it("identifies settling statuses", () => {
    expect(isSettling("pending")).toBe(true);
    expect(isSettling("building")).toBe(true);
    expect(isSettling("deploying")).toBe(true);
    expect(isSettling("live")).toBe(false);
    expect(isSettling("failed")).toBe(false);
    expect(isSettling("stopped")).toBe(false);
  });
});

describe("describeSource", () => {
  it("formats image sources", () => {
    expect(describeSource({ type: "image", image: "nginx:alpine" })).toBe("nginx:alpine");
  });

  it("formats repo sources", () => {
    expect(describeSource({ type: "repo", repoUrl: "https://github.com/owner/repo" })).toBe("https://github.com/owner/repo");
    expect(describeSource({ type: "repo", repoUrl: "https://github.com/owner/repo", branch: "develop" })).toBe("https://github.com/owner/repo@develop");
  });
});

describe("validation patterns", () => {
  it("validates image references", () => {
    expect(IMAGE_REFERENCE_PATTERN.test("nginx")).toBe(true);
    expect(IMAGE_REFERENCE_PATTERN.test("nginx:alpine")).toBe(true);
    expect(IMAGE_REFERENCE_PATTERN.test("user/app")).toBe(true);
    expect(IMAGE_REFERENCE_PATTERN.test("ghcr.io/user/app:v1")).toBe(true);
    expect(IMAGE_REFERENCE_PATTERN.test("localhost:5000/app")).toBe(true);
    expect(IMAGE_REFERENCE_PATTERN.test("nginx@sha256:abc")).toBe(true);
    expect(IMAGE_REFERENCE_PATTERN.test("")).toBe(false);
    expect(IMAGE_REFERENCE_PATTERN.test("invalid..name")).toBe(false);
  });

  it("validates GitHub repo URLs", () => {
    expect(GITHUB_REPO_PATTERN.test("https://github.com/owner/repo")).toBe(true);
    expect(GITHUB_REPO_PATTERN.test("https://github.com/owner/repo.git")).toBe(true);
    expect(GITHUB_REPO_PATTERN.test("https://github.com/owner/repo/")).toBe(true);
    expect(GITHUB_REPO_PATTERN.test("https://github.com/o/r")).toBe(true);
    expect(GITHUB_REPO_PATTERN.test("https://gitlab.com/owner/repo")).toBe(false);
    expect(GITHUB_REPO_PATTERN.test("git@github.com:owner/repo.git")).toBe(false);
  });

  it("validates branch names", () => {
    expect(BRANCH_PATTERN.test("main")).toBe(true);
    expect(BRANCH_PATTERN.test("feature/new-thing")).toBe(true);
    expect(BRANCH_PATTERN.test("release/v1.0.0")).toBe(true);
    expect(BRANCH_PATTERN.test("hotfix/issue-123")).toBe(true);
    expect(BRANCH_PATTERN.test("-invalid")).toBe(false);
    expect(BRANCH_PATTERN.test("invalid..name")).toBe(false);
  });

  it("validates repo paths", () => {
    expect(REPO_PATH_PATTERN.test("Dockerfile")).toBe(true);
    expect(REPO_PATH_PATTERN.test("docker/Dockerfile")).toBe(true);
    expect(REPO_PATH_PATTERN.test("apps/api/Dockerfile")).toBe(true);
    expect(REPO_PATH_PATTERN.test("")).toBe(false);
    expect(REPO_PATH_PATTERN.test("/absolute")).toBe(false);
    expect(REPO_PATH_PATTERN.test("../outside")).toBe(false);
    expect(REPO_PATH_PATTERN.test("path/../outside")).toBe(false);
  });

  it("validates project names", () => {
    expect(PROJECT_NAME_PATTERN.test("my-app")).toBe(true);
    expect(PROJECT_NAME_PATTERN.test("app123")).toBe(true);
    expect(PROJECT_NAME_PATTERN.test("a-b")).toBe(true);
    expect(PROJECT_NAME_PATTERN.test("ab")).toBe(false); // too short
    expect(PROJECT_NAME_PATTERN.test("My-App")).toBe(false); // uppercase
    expect(PROJECT_NAME_PATTERN.test("-app")).toBe(false); // starts with hyphen
    expect(PROJECT_NAME_PATTERN.test("app-")).toBe(false); // ends with hyphen
  });

  it("validates env keys", () => {
    expect(ENV_KEY_PATTERN.test("MY_VAR")).toBe(true);
    expect(ENV_KEY_PATTERN.test("MY_VAR_123")).toBe(true);
    expect(ENV_KEY_PATTERN.test("_PRIVATE")).toBe(true);
    expect(ENV_KEY_PATTERN.test("my-var")).toBe(false); // lowercase
    expect(ENV_KEY_PATTERN.test("123_VAR")).toBe(false); // starts with digit
  });
});

describe("createProjectRequestSchema", () => {
  it("accepts valid repo deployment", () => {
    const result = createProjectRequestSchema.parse({
      source: { type: "repo", repoUrl: "https://github.com/owner/repo" },
    });
    expect(result.name).toBe("repo");
    expect(result.source.type).toBe("repo");
    expect(result.containerPort).toBeNull();
  });

  it("accepts valid image deployment with required fields", () => {
    const result = createProjectRequestSchema.parse({
      name: "my-app",
      source: { type: "image", image: "nginx:alpine" },
      containerPort: 80,
    });
    expect(result.name).toBe("my-app");
    expect(result.source.image).toBe("docker.io/library/nginx:alpine");
    expect(result.containerPort).toBe(80);
  });

  it("rejects image deployment without containerPort", () => {
    expect(() =>
      createProjectRequestSchema.parse({
        name: "my-app",
        source: { type: "image", image: "nginx:alpine" },
      }),
    ).toThrow("containerPort is required for image deployments");
  });

  it("rejects image deployment without name", () => {
    expect(() =>
      createProjectRequestSchema.parse({
        source: { type: "image", image: "nginx:alpine" },
        containerPort: 80,
      }),
    ).toThrow("name is required");
  });

  it("normalizes repo URL and derives name", () => {
    const result = createProjectRequestSchema.parse({
      source: { type: "repo", repoUrl: "https://github.com/owner/My_App.git" },
    });
    expect(result.source.repoUrl).toBe("https://github.com/owner/My_App");
    expect(result.name).toBe("my-app");
  });
});

describe("updateProjectRequestSchema", () => {
  it("accepts valid updates", () => {
    const result = updateProjectRequestSchema.parse({
      containerPort: 3000,
      healthCheckPath: "/health",
      env: { FOO: "bar" },
    });
    expect(result.containerPort).toBe(3000);
    expect(result.healthCheckPath).toBe("/health");
    expect(result.env).toEqual({ FOO: "bar" });
  });

  it("accepts null to clear repository settings", () => {
    const result = updateProjectRequestSchema.parse({
      branch: null,
      dockerfilePath: null,
      composeService: null,
    });
    expect(result.branch).toBeNull();
    expect(result.dockerfilePath).toBeNull();
    expect(result.composeService).toBeNull();
  });

  it("rejects empty update", () => {
    expect(() => updateProjectRequestSchema.parse({})).toThrow("Nothing to change");
  });
});

describe("jobSubmitSchema", () => {
  it("accepts valid job submission", () => {
    const result = jobSubmitSchema.parse({
      idempotencyKey: "123e4567-e89b-12d3-a456-426614174000",
      handler: "image_resize",
      params: { width: 800, height: 600 },
      input: {
        key: "uploads/abc123.jpg",
        filename: "photo.jpg",
        contentType: "image/jpeg",
        size: 1024 * 1024,
      },
    });
    expect(result.handler).toBe("image_resize");
    expect(result.params).toEqual({ width: 800, height: 600 });
  });

  it("rejects invalid handler", () => {
    expect(() =>
      jobSubmitSchema.parse({
        idempotencyKey: "123e4567-e89b-12d3-a456-426614174000",
        handler: "invalid_handler",
        input: { key: "x", filename: "x", contentType: "x", size: 1 },
      }),
    ).toThrow();
  });

  it("rejects non-UUID idempotencyKey", () => {
    expect(() =>
      jobSubmitSchema.parse({
        idempotencyKey: "not-a-uuid",
        handler: "image_resize",
        input: { key: "x", filename: "x", contentType: "x", size: 1 },
      }),
    ).toThrow();
  });
});

describe("constants", () => {
  it("has expected deployment statuses", () => {
    expect(DEPLOYMENT_STATUSES).toEqual([
      "pending",
      "building",
      "deploying",
      "live",
      "failed",
      "superseded",
      "cancelled",
    ]);
  });

  it("has expected job handlers", () => {
    expect(JOB_HANDLERS).toEqual(["image_resize", "image_compress", "thumbnail", "format_convert"]);
  });
});