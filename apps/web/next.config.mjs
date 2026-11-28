import { fileURLToPath } from "node:url";

export default {
  async rewrites() {
    return [{source:"/api/:path*",destination:"http://api:3001/:path*"}];
  },
  reactStrictMode: true,
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
  experimental: { cpus: 2 },
};
