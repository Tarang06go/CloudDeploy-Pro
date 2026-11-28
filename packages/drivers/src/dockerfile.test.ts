import { describe, it, expect } from "vitest";
import { parseExposedPort, chooseDockerfile } from "./dockerfile.js";
import { DeployError } from "./types.js";

describe("parseExposedPort", () => {
  it("extracts first EXPOSE port", () => {
    const dockerfile = `
FROM node:20
EXPOSE 3000
CMD ["node", "server.js"]
`;
    expect(parseExposedPort(dockerfile)).toBe(3000);
  });

  it("returns last EXPOSE port if multiple", () => {
    const dockerfile = `
FROM node:20
EXPOSE 3000
EXPOSE 8080
CMD ["node", "server.js"]
`;
    expect(parseExposedPort(dockerfile)).toBe(8080);
  });

  it("ignores commented EXPOSE", () => {
    const dockerfile = `
FROM node:20
# EXPOSE 3000
EXPOSE 8080
`;
    expect(parseExposedPort(dockerfile)).toBe(8080);
  });

  it("returns null if no EXPOSE", () => {
    const dockerfile = `
FROM node:20
CMD ["node", "server.js"]
`;
    expect(parseExposedPort(dockerfile)).toBeNull();
  });

  it("handles case insensitive EXPOSE", () => {
    const dockerfile = `
FROM node:20
expose 3000
`;
    expect(parseExposedPort(dockerfile)).toBe(3000);
  });

  it("handles EXPOSE with multiple ports", () => {
    const dockerfile = `
FROM node:20
EXPOSE 3000 8080
`;
    expect(parseExposedPort(dockerfile)).toBe(8080); // last one wins
  });
});

describe("chooseDockerfile", () => {
  it("returns single candidate", () => {
    expect(chooseDockerfile(["Dockerfile"], "https://github.com/o/r")).toBe("Dockerfile");
    expect(chooseDockerfile(["docker/Dockerfile"], "https://github.com/o/r")).toBe("docker/Dockerfile");
  });

  it("prefers root Dockerfile", () => {
    expect(chooseDockerfile(["Dockerfile", "docker/Dockerfile"], "https://github.com/o/r")).toBe("Dockerfile");
  });

  it("prefers shallowest depth", () => {
    expect(chooseDockerfile(["a/Dockerfile", "b/c/Dockerfile"], "https://github.com/o/r")).toBe("a/Dockerfile");
  });

  it("throws on multiple at same depth", () => {
    expect(() => chooseDockerfile(["a/Dockerfile", "b/Dockerfile"], "https://github.com/o/r")).toThrow(
      "Multiple Dockerfiles found at the same depth",
    );
  });

  it("throws on no candidates", () => {
    expect(() => chooseDockerfile([], "https://github.com/o/r")).toThrow("No Dockerfile found");
  });
});