import http from "node:http";
import { fileURLToPath } from "node:url";

const CONSOLE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>Mock rCoding Console</title>
</head>
<body><main data-testid="mock-console">Mock rCoding Console</main></body>
</html>`;

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

export async function startMockGateway(options = {}) {
  const gatewayName = String(options.gatewayName || "Mock rCoding");
  const server = http.createServer((request, response) => {
    if (request.method === "GET" && request.url === "/healthz") {
      sendJson(response, 200, { ok: true, gatewayName });
      return;
    }
    if (request.method === "GET" && request.url === "/console") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(CONSOLE_HTML);
      return;
    }
    sendJson(response, 404, { ok: false });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

async function serveFromCommandLine() {
  const nameIndex = process.argv.indexOf("--name");
  const gateway = await startMockGateway({
    gatewayName: nameIndex >= 0 ? process.argv[nameIndex + 1] : "Mock rCoding",
  });
  console.log(gateway.origin);
  const close = async () => {
    await gateway.close();
    process.exit(0);
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

if (
  process.argv[1] === fileURLToPath(import.meta.url)
  && process.argv.includes("--serve")
) {
  await serveFromCommandLine();
}
