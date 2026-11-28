import { createServer, request } from "node:http";
import { lookup } from "node:dns/promises";

// Listen only on the ingress interface. Project bridges are for outbound proxying.
const ingress = (await lookup("gateway", { family: 4 })).address;
if (!ingress) throw new Error("Missing ingress interface eth0");
const [min,max] = (process.env.APP_PORT_RANGE ?? "8001-8050").split("-").map(Number);
if (!min || !max || min > max || max > 65535) throw new Error("Invalid gateway port range");
for (let port=min; port<=max; port++) {
  createServer(async (client, response) => {
    try {
      const route = await fetch("http://api:3001/routes/port/" + port, {signal:AbortSignal.timeout(3000)});
      if (!route.ok) {response.writeHead(503).end("App unavailable");return;}
      const target = await route.json() as {host:string;port:number};
      const upstream = request({hostname:target.host, port:target.port, path:client.url, method:client.method, headers:{...client.headers, connection:"close"}}, result => {
        response.writeHead(result.statusCode ?? 502,result.headers);result.pipe(response);
      });
      upstream.setTimeout(30000,()=>upstream.destroy());
      upstream.on("error",()=>{if(!response.headersSent) response.writeHead(502); response.end();});
      response.on("close",()=>upstream.destroy());
      client.pipe(upstream);
    } catch {response.writeHead(503).end("Route unavailable");}
  }).listen(port,ingress);
}
