import { describe, it, expect } from "vitest";
import {
  parseCompose,
  parseEnvFile,
  interpolate,
  splitCommand,
  containerPortOf,
  choosePublicService,
  COMPOSE_FILE_NAMES,
} from "./compose.js";
import { DeployError } from "./types.js";

describe("parseEnvFile", () => {
  it("parses simple KEY=VALUE", () => {
    expect(parseEnvFile("FOO=bar")).toEqual({ FOO: "bar" });
  });

  it("handles quoted values", () => {
    expect(parseEnvFile('FOO="bar baz"')).toEqual({ FOO: "bar baz" });
    expect(parseEnvFile("FOO='bar baz'")).toEqual({ FOO: "bar baz" });
  });

  it("ignores comments and blank lines", () => {
    expect(parseEnvFile("# comment\nFOO=bar\n\nBAZ=qux")).toEqual({ FOO: "bar", BAZ: "qux" });
  });

  it("handles export prefix", () => {
    expect(parseEnvFile("export FOO=bar")).toEqual({ FOO: "bar" });
  });

  it("handles inline comments", () => {
    expect(parseEnvFile("FOO=bar # comment")).toEqual({ FOO: "bar" });
  });
});

describe("interpolate", () => {
  const vars = { FOO: "bar", BAZ: "qux", EMPTY: "" };

  it("replaces ${VAR}", () => {
    expect(interpolate("hello ${FOO}", vars, "test")).toBe("hello bar");
  });

  it("replaces $VAR", () => {
    expect(interpolate("hello $FOO", vars, "test")).toBe("hello bar");
  });

  it("handles default values :-", () => {
    expect(interpolate("${MISSING:-default}", vars, "test")).toBe("default");
    expect(interpolate("${EMPTY:-default}", vars, "test")).toBe("default");
    expect(interpolate("${FOO:-default}", vars, "test")).toBe("bar");
  });

  it("handles default values -", () => {
    expect(interpolate("${MISSING-default}", vars, "test")).toBe("default");
    expect(interpolate("${EMPTY-default}", vars, "test")).toBe("");
    expect(interpolate("${FOO-default}", vars, "test")).toBe("bar");
  });

  it("handles alternate values :+", () => {
    expect(interpolate("${FOO:+alt}", vars, "test")).toBe("alt");
    expect(interpolate("${EMPTY:+alt}", vars, "test")).toBe("");
    expect(interpolate("${MISSING:+alt}", vars, "test")).toBe("");
  });

  it("handles mandatory variables :?", () => {
    expect(() => interpolate("${MISSING:?error}", vars, "test")).toThrow("needs the variable MISSING");
    expect(() => interpolate("${EMPTY:?error}", vars, "test")).toThrow("needs the variable EMPTY");
  });

  it("escapes $$", () => {
    expect(interpolate("$$FOO", vars, "test")).toBe("$FOO");
  });

  it("works in arrays and objects", () => {
    const obj = { arr: ["${FOO}", "${BAZ}"], nested: { key: "$FOO" } };
    expect(interpolateAll(obj, vars, "test")).toEqual({ arr: ["bar", "qux"], nested: { key: "bar" } });
  });
});

function interpolateAll(value: unknown, vars: Record<string, string>, where: string): unknown {
  if (typeof value === "string") return interpolate(value, vars, where);
  if (Array.isArray(value)) return value.map((item) => interpolateAll(item, vars, where));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, interpolateAll(item, vars, where)]),
    );
  }
  return value;
}

describe("splitCommand", () => {
  it("splits simple commands", () => {
    expect(splitCommand("npm start")).toEqual(["npm", "start"]);
  });

  it("handles quoted arguments", () => {
    expect(splitCommand('echo "hello world"')).toEqual(["echo", "hello world"]);
    expect(splitCommand("echo 'hello world'")).toEqual(["echo", "hello world"]);
  });

  it("handles escaped quotes", () => {
    expect(splitCommand('echo "hello \\"world\\""')).toEqual(["echo", 'hello "world"']);
  });

  it("handles escaped backslashes", () => {
    expect(splitCommand("echo foo\\ bar")).toEqual(["echo", "foo bar"]);
  });

  it("throws on unclosed quote", () => {
    expect(() => splitCommand('echo "unclosed')).toThrow("unclosed quote");
  });
});

describe("containerPortOf", () => {
  it("parses port mappings", () => {
    expect(containerPortOf("80")).toBe(80);
    expect(containerPortOf("8080:80")).toBe(80);
    expect(containerPortOf("127.0.0.1:8080:80/tcp")).toBe(80);
    expect(containerPortOf({ target: 80 })).toBe(80);
    expect(containerPortOf({ target: "8080" })).toBe(8080);
    expect(containerPortOf("invalid")).toBeNull();
  });
});

describe("choosePublicService", () => {
  const baseParsed = {
    services: [
      { name: "web", publishes: true, port: 3000 },
      { name: "api", publishes: true, port: 8000 },
      { name: "db", publishes: false, port: null },
    ],
    warnings: [],
  };

  it("returns requested service", () => {
    const service = choosePublicService(baseParsed, "compose.yaml", "api");
    expect(service.name).toBe("api");
  });

  it("throws if requested service not found", () => {
    expect(() => choosePublicService(baseParsed, "compose.yaml", "missing")).toThrow("has no service named missing");
  });

  it("returns only service if one exists", () => {
    const single = { services: [{ name: "web", publishes: false, port: null }], warnings: [] };
    expect(choosePublicService(single, "compose.yaml").name).toBe("web");
  });

  it("returns only publishing service", () => {
    const onePub = {
      services: [
        { name: "web", publishes: true, port: 3000 },
        { name: "db", publishes: false, port: null },
      ],
      warnings: [],
    };
    expect(choosePublicService(onePub, "compose.yaml").name).toBe("web");
  });

  it("throws if no service publishes and multiple exist", () => {
    const nonePub = {
      services: [
        { name: "web", publishes: false, port: null },
        { name: "api", publishes: false, port: null },
      ],
      warnings: [],
    };
    expect(() => choosePublicService(nonePub, "compose.yaml")).toThrow("None of the services in compose.yaml publishes a port");
  });

  it("throws if multiple services publish ports", () => {
    expect(() => choosePublicService(baseParsed, "compose.yaml")).toThrow("Several services in compose.yaml publish ports");
  });
});

describe("parseCompose", () => {
  const readFile = (path: string) => (path === ".env" ? "FOO=bar" : null);
  const baseOptions = {
    file: "compose.yaml",
    env: { PROJECT_VAR: "project-value" },
    readFile,
    maxServices: 5,
  };

  it("parses a simple service with image", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    ports:
      - "80:80"
`;
    const result = parseCompose(yaml, baseOptions);
    expect(result.services).toHaveLength(1);
    expect(result.services[0].name).toBe("web");
    expect(result.services[0].image).toBe("docker.io/library/nginx:alpine");
    expect(result.services[0].pull).toBe(true);
    expect(result.services[0].publishes).toBe(true);
    expect(result.services[0].port).toBe(80);
  });

  it("parses a service with build", () => {
    const yaml = `
services:
  web:
    build:
      context: .
      dockerfile: Dockerfile
    ports:
      - "3000:3000"
`;
    const result = parseCompose(yaml, baseOptions);
    expect(result.services[0].build).toEqual({
      context: ".",
      dockerfile: "Dockerfile",
      args: {},
      target: null,
    });
    expect(result.services[0].pull).toBe(false);
  });

  it("interpolates environment variables", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    environment:
      - FOO=bar
      - BAZ=${FOO}
      - PROJECT_VAR
`;
    const result = parseCompose(yaml, baseOptions);
    expect(result.services[0].env.FOO).toBe("bar");
    expect(result.services[0].env.BAZ).toBe("bar");
    expect(result.services[0].env.PROJECT_VAR).toBe("project-value");
  });

  it("handles env_file", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    env_file:
      - .env
`;
    const result = parseCompose(yaml, baseOptions);
    expect(result.services[0].env.FOO).toBe("bar");
  });

  it("rejects refused keys", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    privileged: true
`;
    expect(() => parseCompose(yaml, baseOptions)).toThrow("runs the container privileged");
  });

  it("rejects host path mounts", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    volumes:
      - /host/path:/container/path
`;
    expect(() => parseCompose(yaml, baseOptions)).toThrow("mounts /host/path from the host");
  });

  it("allows named volumes", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    volumes:
      - mydata:/data
volumes:
  mydata: {}
`;
    const result = parseCompose(yaml, baseOptions);
    expect(result.services[0].volumes).toEqual([{ name: "mydata", target: "/data", readOnly: false }]);
  });

  it("copies repository folder mounts into image", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    volumes:
      - ./src:/app/src
`;
    const result = parseCompose(yaml, baseOptions);
    expect(result.services[0].copies).toEqual([{ source: "src", target: "/app/src" }]);
  });

  it("rejects external volumes", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
volumes:
  mydata:
    external: true
`;
    expect(() => parseCompose(yaml, baseOptions)).toThrow("uses an external volume or driver options");
  });

  it("handles depends_on", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    depends_on:
      - db
  db:
    image: postgres:16
`;
    const result = parseCompose(yaml, baseOptions);
    expect(result.services[0].dependsOn).toEqual(["db"]);
    // db should come first in start order
    expect(result.services[0].name).toBe("db");
    expect(result.services[1].name).toBe("web");
  });

  it("detects circular dependencies", () => {
    const yaml = `
services:
  web:
    image: nginx:alpine
    depends_on:
      - api
  api:
    image: node:20
    depends_on:
      - web
`;
    expect(() => parseCompose(yaml, baseOptions)).toThrow("depend on each other in a circle");
  });

  it("enforces max services limit", () => {
    const services = Array.from({ length: 6 }, (_, i) => `  s${i}:\n    image: alpine`).join("\n");
    const yaml = `services:\n${services}`;
    expect(() => parseCompose(yaml, baseOptions)).toThrow("has 6 services; the platform runs at most 5 per project");
  });
});