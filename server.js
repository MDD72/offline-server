const http = require("http");
const https = require("https");
const tls = require("tls");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");
const { execFile } = require("child_process");
const express = require("express");
const forge = require("node-forge");

// ─── CLI Argument Parsing ────────────────────────────────────
function parseArgs(argv) {
  const args = { chrome: false };
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--cache-dir" || arg === "-c") && argv[i + 1]) {
      args.cacheDir = argv[++i];
    } else if ((arg === "--static-dir" || arg === "-s") && argv[i + 1]) {
      args.staticDir = argv[++i];
    } else if ((arg === "--port" || arg === "-p") && argv[i + 1]) {
      args.port = parseInt(argv[++i], 10);
    } else if ((arg === "--certs-dir") && argv[i + 1]) {
      args.certsDir = argv[++i];
    } else if (arg === "--chrome" || arg === "-b" || arg === "--launch-chrome") {
      args.chrome = true;
    } else if ((arg === "--chrome-path") && argv[i + 1]) {
      args.chromePath = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node server.js [options]

Options:
  -p, --port <port>         Port to listen on (default: 8080, env: PORT)
  -s, --static-dir <dir>    Static files directory (default: ./public, env: STATIC_DIR)
  -c, --cache-dir <dir>     Cache directory (default: ./cache, env: CACHE_DIR)
      --certs-dir <dir>     Certificates directory (default: ./certs, env: CERTS_DIR)
  -b, --chrome              Launch Chrome with proxy and certificate settings
      --chrome-path <path>  Path to Chrome executable (auto-detected if omitted)
  -h, --help                Show this help message
`);
      process.exit(0);
    }
  }
  return args;
}

const cliArgs = parseArgs(process.argv);

// ─── Configuration ───────────────────────────────────────────
const PORT = cliArgs.port || parseInt(process.env.PORT || "8080", 10);
const STATIC_DIR = path.resolve(cliArgs.staticDir || process.env.STATIC_DIR || "./public");
const CACHE_DIR = path.resolve(cliArgs.cacheDir || process.env.CACHE_DIR || "./cache");
const CERTS_DIR = path.resolve(cliArgs.certsDir || process.env.CERTS_DIR || "./certs");

[STATIC_DIR, CACHE_DIR, CERTS_DIR].forEach((d) =>
  fs.mkdirSync(d, { recursive: true })
);

// ─── Prevent crashes from unhandled errors ──────────────────
process.on("uncaughtException", (err) => {
  console.error(`[UNCAUGHT] ${err.message}`);
});
process.on("unhandledRejection", (err) => {
  console.error(`[UNHANDLED] ${err}`);
});

// ─── Fast RSA Key Generation (native OpenSSL) ───────────────
function generateKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return {
    forgePrivateKey: forge.pki.privateKeyFromPem(privateKey),
    forgePublicKey: forge.pki.publicKeyFromPem(publicKey),
    privateKeyPem: privateKey,
  };
}

// ─── CA Certificate ─────────────────────────────────────────
function getOrCreateCA() {
  const keyPath = path.join(CERTS_DIR, "ca.key.pem");
  const certPath = path.join(CERTS_DIR, "ca.crt.pem");

  if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    const keyPem = fs.readFileSync(keyPath, "utf-8");
    const certPem = fs.readFileSync(certPath, "utf-8");
    return {
      forgeKey: forge.pki.privateKeyFromPem(keyPem),
      forgeCert: forge.pki.certificateFromPem(certPem),
      certPem,
    };
  }

  console.log("[CA] Generating root CA certificate (one-time)...");
  const { forgePrivateKey, forgePublicKey, privateKeyPem } = generateKeyPair();

  const cert = forge.pki.createCertificate();
  cert.publicKey = forgePublicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(
    cert.validity.notBefore.getFullYear() + 10
  );

  const attrs = [
    { name: "commonName", value: "Offline Proxy CA" },
    { name: "organizationName", value: "Offline Server" },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: true },
    { name: "keyUsage", keyCertSign: true, digitalSignature: true, cRLSign: true },
  ]);
  cert.sign(forgePrivateKey, forge.md.sha256.create());

  const certPem = forge.pki.certificateToPem(cert);
  fs.writeFileSync(keyPath, privateKeyPem);
  fs.writeFileSync(certPath, certPem);
  console.log(`[CA] Saved to: ${certPath}`);
  console.log("[CA] Install this certificate in your browser/OS as a trusted root CA.");

  return { forgeKey: forgePrivateKey, forgeCert: cert, certPem };
}

const ca = getOrCreateCA();

// ─── SPKI Hash (for Chrome --ignore-certificate-errors-spki-list) ──
function getSpkiHash() {
  // Use native crypto for reliable DER encoding of the SubjectPublicKeyInfo
  const pubKey = crypto.createPublicKey(ca.certPem);
  const spkiDer = pubKey.export({ type: "spki", format: "der" });
  return crypto.createHash("sha256").update(spkiDer).digest("base64");
}

// ─── Chrome Launcher ─────────────────────────────────────────
function findChromePath() {
  const candidates = process.platform === "win32" ? [
    path.join(process.env["PROGRAMFILES"] || "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
  ] : process.platform === "darwin" ? [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ] : [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium",
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function launchChrome() {
  const spkiHash = getSpkiHash();
  const chromePath = cliArgs.chromePath || findChromePath();
  if (!chromePath) {
    console.error("[CHROME]   Chrome not found. Use --chrome-path to specify the path.");
    return;
  }
  const userDataDir = path.join(CERTS_DIR, "chrome-profile");
  fs.mkdirSync(userDataDir, { recursive: true });
  const chromeArgs = [
    `--proxy-server=http://127.0.0.1:${PORT}`,
    `--ignore-certificate-errors-spki-list=${spkiHash}`,
    `--user-data-dir=${userDataDir}`,
    `--disable-background-networking`,
    `--disable-sync`,
    `--disable-component-update`,
    `--disable-domain-reliability`,
    `--disable-features=MediaRouter`,
    `--disable-breakpad`,
    `--no-pings`,
    `--disable-client-side-phishing-detection`,
    `--disable-default-apps`,
    `--disable-extensions`,
    `--metrics-recording-only`,
    `--no-first-run`,
    `--disable-backgrounding-occluded-windows`,
    `http://127.0.0.1:${PORT}`,
  ];
  console.log(`[CHROME]   Launching: ${chromePath}`);
  console.log(`[CHROME]   SPKI hash: ${spkiHash}`);
  console.log(`[CHROME]   Proxy:     http://127.0.0.1:${PORT}`);
  const child = execFile(chromePath, chromeArgs, { windowsHide: false });
  child.on("error", (err) => {
    console.error(`[CHROME]   Failed to launch: ${err.message}`);
  });
  child.on("exit", (code) => {
    console.log(`[CHROME]   Chrome exited (code ${code}). Shutting down server...`);
    process.exit(0);
  });
}

// ─── Dynamic Host Certificate Generation ────────────────────
const hostCertCache = new Map();

function getHostCert(hostname) {
  if (hostCertCache.has(hostname)) return hostCertCache.get(hostname);

  const { forgePrivateKey, forgePublicKey, privateKeyPem } = generateKeyPair();

  const cert = forge.pki.createCertificate();
  cert.publicKey = forgePublicKey;
  cert.serialNumber = crypto.randomBytes(16).toString("hex");
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(
    cert.validity.notBefore.getFullYear() + 2
  );

  cert.setSubject([{ name: "commonName", value: hostname }]);
  cert.setIssuer(ca.forgeCert.subject.attributes);
  cert.setExtensions([
    { name: "subjectAltName", altNames: [{ type: 2, value: hostname }] },
  ]);
  cert.sign(ca.forgeKey, forge.md.sha256.create());

  const result = {
    key: privateKeyPem,
    cert: forge.pki.certificateToPem(cert),
  };
  hostCertCache.set(hostname, result);
  return result;
}

// ─── Cache Helpers ──────────────────────────────────────────
function sanitize(str) {
  return str.replace(/[<>:"|?*&%\\]/g, "_");
}

function getCachePath(protocol, hostname, urlPath, search) {
  let safePath = urlPath || "/";
  if (safePath.endsWith("/")) safePath += "index.html";
  const segments = safePath.split("/").filter(Boolean).map(sanitize);
  if (search) {
    // Hash the query string to avoid extremely long filenames (Windows 260-char limit)
    const hash = crypto.createHash("sha256").update(search).digest("hex").slice(0, 16);
    const last = segments.pop() || "index.html";
    segments.push(last + "_q_" + hash);
  }
  // Ensure each segment is not longer than 100 chars
  const safeSegments = segments.map((s) =>
    s.length > 100 ? s.slice(0, 80) + "_" + crypto.createHash("sha256").update(s).digest("hex").slice(0, 16) : s
  );
  return path.join(CACHE_DIR, sanitize(protocol), sanitize(hostname), ...safeSegments);
}

function readCache(protocol, hostname, urlPath, search) {
  const fp = getCachePath(protocol, hostname, urlPath, search);
  const mp = fp + ".meta.json";
  if (!fs.existsSync(fp) || !fs.existsSync(mp)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(mp, "utf-8"));
    const body = fs.readFileSync(fp);
    return { statusCode: meta.statusCode, headers: meta.headers, body };
  } catch {
    return null;
  }
}

function writeCache(protocol, hostname, urlPath, search, statusCode, headers, body) {
  if (statusCode !== 200) return;
  try {
    const fp = getCachePath(protocol, hostname, urlPath, search);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, body);
    const h = { ...headers };
    delete h["transfer-encoding"];
    delete h["connection"];
    delete h["keep-alive"];
    fs.writeFileSync(
      fp + ".meta.json",
      JSON.stringify(
        {
          statusCode,
          headers: h,
          url: `${protocol}://${hostname}${urlPath}${search || ""}`,
          cachedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error(`[CACHE]    Failed to write cache for ${protocol}://${hostname}${urlPath}: ${err.message}`);
  }
}

// ─── Proxy Request Handler ──────────────────────────────────
function proxyRequest(protocol, hostname, port, urlPath, search, clientReq, clientRes) {
  // Strip query parameters – always request and cache without them
  search = "";

  // Cache check (GET only)
  if (clientReq.method === "GET") {
    const cached = readCache(protocol, hostname, urlPath, search);
    if (cached) {
      console.log(`[HIT]      ${protocol}://${hostname}${urlPath}${search || ""}`);
      const resHeaders = { ...cached.headers };
      delete resHeaders["transfer-encoding"];
      resHeaders["content-length"] = cached.body.length;
      resHeaders["x-cache"] = "HIT";
      clientRes.writeHead(cached.statusCode, resHeaders);
      clientRes.end(cached.body);
      return;
    }
  }

  console.log(`[FETCH]    ${protocol}://${hostname}${urlPath}${search || ""}`);
  const client = protocol === "https" ? https : http;

  // Clean up proxy-specific headers before forwarding
  const reqHeaders = { ...clientReq.headers };
  delete reqHeaders["proxy-connection"];
  delete reqHeaders["proxy-authorization"];

  const proxyReq = client.request(
    {
      hostname,
      port,
      path: urlPath + (search || ""),
      method: clientReq.method,
      headers: reqHeaders,
    },
    (proxyRes) => {
      const chunks = [];
      proxyRes.on("data", (c) => chunks.push(c));
      proxyRes.on("end", () => {
        const body = Buffer.concat(chunks);

        // Cache only GET 200 responses
        if (clientReq.method === "GET" && proxyRes.statusCode === 200) {
          writeCache(protocol, hostname, urlPath, search, proxyRes.statusCode, proxyRes.headers, body);
        }

        const resHeaders = { ...proxyRes.headers, "x-cache": "MISS" };
        delete resHeaders["transfer-encoding"];
        resHeaders["content-length"] = body.length;
        clientRes.writeHead(proxyRes.statusCode, resHeaders);
        clientRes.end(body);
      });
    }
  );

  proxyReq.on("error", (err) => {
    console.error(`[ERROR]    ${protocol}://${hostname}${urlPath}: ${err.message}`);
    // Offline fallback – try cache even if it wasn't a GET, or retry GET cache
    const cached = readCache(protocol, hostname, urlPath, search);
    if (cached) {
      console.log(`[OFFLINE]  ${protocol}://${hostname}${urlPath} (serving from cache)`);
      const resHeaders = { ...cached.headers };
      delete resHeaders["transfer-encoding"];
      resHeaders["content-length"] = cached.body.length;
      resHeaders["x-cache"] = "OFFLINE";
      clientRes.writeHead(cached.statusCode, resHeaders);
      clientRes.end(cached.body);
    } else {
      clientRes.writeHead(502, { "content-type": "text/plain" });
      clientRes.end(`502 - Cannot reach ${hostname} and no cached version available`);
    }
  });

  proxyReq.setTimeout(15000, () => proxyReq.destroy());

  // Forward request body (for POST/PUT etc.)
  clientReq.pipe(proxyReq);
}

// ─── Express App (static files + management endpoints) ──────
const app = express();

// Download the CA certificate for browser installation
app.get("/__proxy__/ca.crt", (req, res) => {
  res.set("Content-Type", "application/x-x509-ca-cert");
  res.set("Content-Disposition", 'attachment; filename="offline-proxy-ca.crt"');
  res.send(ca.certPem);
});

// Proxy status / cache info
app.get("/__proxy__/status", (req, res) => {
  let fileCount = 0;
  function countFiles(dir) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) countFiles(path.join(dir, entry.name));
      else if (!entry.name.endsWith(".meta.json")) fileCount++;
    }
  }
  countFiles(CACHE_DIR);
  res.json({ status: "running", port: PORT, staticDir: STATIC_DIR, cacheDir: CACHE_DIR, cachedFiles: fileCount });
});

// Clear cache
app.post("/__proxy__/clear-cache", (req, res) => {
  fs.rmSync(CACHE_DIR, { recursive: true, force: true });
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  console.log("[CACHE]    Cleared");
  res.json({ ok: true });
});

// Static files
app.use(express.static(STATIC_DIR));

app.use((req, res) => {
  res.status(404).send("Not Found");
});

// ─── HTTP Server ────────────────────────────────────────────
const server = http.createServer((req, res) => {
  // Proxy request: browser sends absolute URL
  if (req.url.startsWith("http://")) {
    try {
      const parsed = new URL(req.url);
      // If the request targets our own server, handle locally (avoid loop)
      const isLocal =
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
        (parseInt(parsed.port) || 80) === PORT;
      if (isLocal) {
        req.url = parsed.pathname + parsed.search;
        app(req, res);
        return;
      }
      proxyRequest(
        "http",
        parsed.hostname,
        parseInt(parsed.port) || 80,
        parsed.pathname,
        parsed.search || "",
        req,
        res
      );
    } catch {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("Bad Request");
    }
  } else {
    // Direct local request (e.g. user browsing http://localhost:8080)
    app(req, res);
  }
});

server.on("clientError", (err, socket) => {
  socket.destroy();
});

// ─── HTTPS CONNECT Handler (MITM Proxy) ────────────────────
// Internal HTTP server to handle decrypted HTTPS requests
const mitmServer = http.createServer((req, res) => {
  const hostHeader = req.headers.host || "";
  const hostname = hostHeader.split(":")[0];
  const port = parseInt(hostHeader.split(":")[1]) || 443;

  if (!hostname) {
    res.writeHead(400, { "content-type": "text/plain" });
    res.end("Missing Host header");
    return;
  }

  // Split path and query string
  let urlPath = req.url;
  let search = "";
  const qi = req.url.indexOf("?");
  if (qi !== -1) {
    urlPath = req.url.substring(0, qi);
    search = req.url.substring(qi);
  }

  proxyRequest("https", hostname, port, urlPath, search, req, res);
});

mitmServer.on("error", () => {}); // never listens on a port
mitmServer.on("clientError", (err, socket) => {
  // Non-HTTP traffic over TLS (e.g. HTTP/2, gRPC) – just close
  socket.destroy();
});

server.on("connect", (req, clientSocket, head) => {
  const parts = req.url.split(":");
  const hostname = parts[0];

  // Acknowledge the CONNECT tunnel
  clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");

  // Generate a certificate for this host signed by our CA
  const hostCert = getHostCert(hostname);

  // Upgrade the raw socket to TLS (MITM) – include full cert chain so
  // Chrome can match the CA's SPKI hash via --ignore-certificate-errors-spki-list
  const tlsSocket = new tls.TLSSocket(clientSocket, {
    isServer: true,
    key: hostCert.key,
    cert: hostCert.cert + ca.certPem,
  });

  tlsSocket.on("error", (err) => {
    // Suppress common non-fatal errors (HTTP/2, gRPC, protocol mismatches)
    const ignore = ["ECONNRESET", "EPIPE", "ERR_SSL_SSLV3_ALERT_CERTIFICATE_UNKNOWN"];
    if (!ignore.includes(err.code) && !err.message.includes("Parse Error")) {
      console.error(`[TLS]      ${hostname}: ${err.message}`);
    }
  });

  clientSocket.on("error", () => tlsSocket.destroy());

  // Hand the decrypted stream to our internal HTTP server
  mitmServer.emit("connection", tlsSocket);
  if (head && head.length) tlsSocket.unshift(head);
});

// ─── Start ──────────────────────────────────────────────────
server.listen(PORT, () => {
  const certPath = path.join(CERTS_DIR, "ca.crt.pem");
  const mode = cliArgs.chrome ? "Chrome (auto-launch)" : "Manual proxy setup";
  console.log(`
╔═══════════════════════════════════════════════════════════╗
║            Offline Caching Proxy Server                   ║
╠═══════════════════════════════════════════════════════════╣
║                                                           ║
║  Mode:           ${mode.padEnd(41)}║
║  Proxy address:  localhost:${String(PORT).padEnd(31)}║
║  Static files:                                            ║
║       ${STATIC_DIR.padEnd(52)}║
║  Cache dir:                                               ║
║       ${CACHE_DIR.padEnd(52)}║
║  Certs dir:                                               ║
║       ${CERTS_DIR.padEnd(52)}║
║                                                           ║
╠═══════════════════════════════════════════════════════════╣
${cliArgs.chrome ? `║                                                           ║
║  Chrome will launch automatically with proxy & cert       ║
║  settings. Closing Chrome will stop the server.           ║
║                                                           ║` : `║  Setup:                                                   ║
║                                                           ║
║  1. Install the CA certificate in your browser/OS:        ║
║     http://localhost:${String(PORT).padEnd(37)}║
║              /__proxy__/ca.crt                            ║
║     Or from file: ${certPath.padEnd(38)}║
║                                                           ║
║  2. Set your browser HTTP proxy to: localhost:${String(PORT).padEnd(11)}║
║     (Also set HTTPS proxy to the same address)            ║
║                                                           ║
║  3. Or run with -b to auto-launch Chrome with proxy       ║
║                                                           ║
║  4. Browse normally - all resources are auto-cached!      ║
║  5. Go offline - cached resources keep working!           ║
║                                                           ║`}
╚═══════════════════════════════════════════════════════════╝
  `);

  if (cliArgs.chrome) {
    launchChrome();
  }
});
