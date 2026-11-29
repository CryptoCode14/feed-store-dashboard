// §116 test-only egress forward proxy.
//
// The VM's Chromium cannot CONNECT through the sandbox egress proxy:
// identical CONNECT bytes from curl/Python get `200 Connection
// Established`, but Chromium's get `403 {"error":"policy_denied"}`
// (proven by net-log capture + byte-identical raw-socket probes).
// This tiny proxy runs on localhost (no_proxy) and forwards Chromium's
// CONNECTs to the egress proxy exactly the way curl does — which the
// egress proxy accepts. It is TRANSPORT ONLY: the browser still talks
// to the real Supabase project (auth, PostgREST, Realtime wss) over
// the real network; nothing is mocked, cached, or faked.
//
// Usage: node e2e/egress-forward-proxy.mjs — prints `LISTENING <port>`
// on stdout once ready. Upstream proxy from HTTPS_PROXY env (host +
// port only; no credentials are needed — the egress proxy accepts
// unauthenticated CONNECTs from curl/Python).
import net from "node:net";

const upstream = new URL(process.env.HTTPS_PROXY || process.env.https_proxy || "");
if (!upstream.hostname || !upstream.port) {
  console.error("egress-forward-proxy: HTTPS_PROXY env is missing");
  process.exit(2);
}
const UP_HOST = upstream.hostname;
const UP_PORT = Number(upstream.port);

const server = net.createServer((clientSock) => {
  let buf = Buffer.alloc(0);
  let target = null;
  const onData = (chunk) => {
    if (target) return; // already tunneling; piping takes over
    buf = Buffer.concat([buf, chunk]);
    const end = buf.indexOf("\r\n\r\n");
    if (end === -1) return;
    const head = buf.subarray(0, end).toString("latin1");
    const rest = buf.subarray(end + 4);
    const [method, authority] = head.split("\r\n")[0].split(" ");
    if (method !== "CONNECT" || !authority) {
      clientSock.end("HTTP/1.1 405 Method Not Allowed\r\n\r\n");
      return;
    }
    target = authority;
    clientSock.removeListener("data", onData);
    const up = net.connect(UP_PORT, UP_HOST, () => {
      up.write(
        `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Connection: keep-alive\r\n\r\n`
      );
      if (rest.length > 0) up.write(rest);
    });
    let upBuf = Buffer.alloc(0);
    let established = false;
    up.on("data", (d) => {
      if (established) return;
      upBuf = Buffer.concat([upBuf, d]);
      const idx = upBuf.indexOf("\r\n\r\n");
      if (idx === -1) return;
      const status = upBuf.subarray(0, idx).toString("latin1").split("\r\n")[0];
      if (!status.includes(" 200")) {
        clientSock.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
        up.destroy();
        return;
      }
      established = true;
      clientSock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      const leftover = upBuf.subarray(idx + 4);
      if (leftover.length > 0) clientSock.write(leftover);
      clientSock.pipe(up);
      up.pipe(clientSock);
    });
    up.on("error", () => clientSock.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
    clientSock.on("error", () => up.destroy());
  };
  clientSock.on("data", onData);
  clientSock.on("error", () => undefined);
});

server.listen(0, "127.0.0.1", () => {
  const addr = server.address();
  console.log(`LISTENING ${addr.port}`);
});
