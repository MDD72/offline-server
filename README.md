# Offline Server

**A caching proxy that lets you browse websites offline.** Zero code changes needed — just point your browser at it and everything is automatically cached to disk.

> Browse any website online → disconnect the internet → everything still works.

## Features

- **Automatic caching** — All HTTP/HTTPS responses are saved to disk transparently
- **HTTPS support** — Dynamic MITM certificates per domain (signed by a local CA)
- **Offline fallback** — When a request fails, the server serves from cache automatically
- **One-click Chrome** — Launch Chrome pre-configured with proxy and certificate trust (`-b` flag)
- **Static file server** — Also serves local files from `./public` (great for SPAs, docs, etc.)
- **Cross-platform** — Works on Windows, macOS, and Linux
- **Zero config** — Works out of the box with sensible defaults
- **Single file** — The entire server is a single `server.js` file (~500 lines)

## Installation

```bash
git clone https://github.com/MDD72/offline-server
cd offline-server
npm install
```

## Running the server

There are two ways to run the server:

---

### Option 1 — Recommended: Launch with Chrome (`-b`)

```bash
node server.js -b
```

Or with npm:

```bash
npm run start:chrome
```

**That's it.** No other configuration needed.

This automatically:
- Starts the proxy on `localhost:8080`
- Opens Chrome with proxy settings and certificate trust pre-configured
- Shuts down the server when Chrome is closed

> Chrome mode uses `--ignore-certificate-errors-spki-list` to trust the CA certificate without any OS-level installation.

---

### Option 2 — Manual setup (other browsers or custom config)

```bash
node server.js
```

Or with npm:

```bash
npm start
```

The server starts on `localhost:8080`. You then need to configure your browser manually — see [Manual Browser Configuration](#manual-browser-configuration) below.

---

## CLI Options

```
Usage: node server.js [options]

Options:
  -p, --port <port>         Port to listen on (default: 8080, env: PORT)
  -s, --static-dir <dir>    Static files directory (default: ./public, env: STATIC_DIR)
  -c, --cache-dir <dir>     Cache directory (default: ./cache, env: CACHE_DIR)
      --certs-dir <dir>     Certificates directory (default: ./certs, env: CERTS_DIR)
  -b, --chrome              Launch Chrome with proxy and certificate settings
      --chrome-path <path>  Path to Chrome executable (auto-detected if omitted)
  -h, --help                Show this help message
```

### Examples

```bash
# Recommended: launch with Chrome (no other config needed)
node server.js -b

# Custom port and cache directory
node server.js -p 3000 -c ./my-cache

# Custom Chrome executable path
node server.js -b --chrome-path "C:\Program Files\Google\Chrome\Application\chrome.exe"

# Use environment variables
PORT=9090 CACHE_DIR=./data node server.js
```

## Manual Browser Configuration

> Only needed when **not** using the `-b` flag.

### 1. Install the CA certificate

The server issues a dynamic SSL certificate per domain (MITM) to read and store HTTPS traffic.
You need to install the root certificate (CA) in your browser/system:

- Browse to: `http://localhost:8080/__proxy__/ca.crt`
- Or find the file at: `certs/ca.crt.pem`

**Chrome/Edge (Windows):**
1. Open Settings → Privacy and Security → Security → Manage certificates
2. In the "Trusted Root Certification Authorities" tab, click Import
3. Select the file `ca.crt.pem`

**Firefox:**
1. Open Settings → Privacy & Security → Certificates → View Certificates
2. In the "Authorities" tab, click Import
3. Select the file and check "Trust this CA to identify websites"

### 2. Configure the proxy in your browser

Set both HTTP and HTTPS proxy to:

```
localhost:8080
```

**Chrome/Edge (Windows):**
- Settings → System → Open proxy settings → Manual proxy → `localhost:8080`
- Or run Chrome with: `chrome --proxy-server="http://127.0.0.1:8080"`
- Or use an extension like [SwitchyOmega](https://chrome.google.com/webstore/detail/proxy-switchyomega)

**Firefox:**
- Settings → Network Settings → Manual proxy: `localhost:8080` (both HTTP and HTTPS)

### 3. Browse normally

Browse your website as usual. All resources (JS, CSS, images) are downloaded and saved automatically.

**Disconnect the internet** — and everything cached will continue to work.

## How it works

```
Browser ──proxy──► Offline Server ──fetch──► Internet
                        │
                  [Cache on disk]
                        │
Browser ◄─────── Serves from cache (online or offline)
```

- **HTTP:** The server intercepts requests and saves the responses
- **HTTPS:** The server performs MITM (with a dynamic certificate) to read and save content
- **Offline:** If a request fails, the server returns the cached response

## API

| Endpoint | Description |
|---|---|
| `GET /__proxy__/ca.crt` | Download the root CA certificate |
| `GET /__proxy__/status` | Server status and cache file count |
| `POST /__proxy__/clear-cache` | Clear the cache |

## Environment variables

CLI arguments take priority over environment variables.

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | Server/Proxy port |
| `STATIC_DIR` | `./public` | Static files directory |
| `CACHE_DIR` | `./cache` | Cache directory |
| `CERTS_DIR` | `./certs` | SSL certificates directory |

## Project structure

```
offline-server/
├── server.js          # Server + Proxy + MITM (single file)
├── package.json
├── LICENSE
├── public/            # Static files (direct access without proxy)
│   └── index.html
├── cache/             # Automatic cache by protocol/host/path
│   ├── https/
│   │   ├── cdn.jsdelivr.net/...
│   │   └── unpkg.com/...
│   └── http/...
└── certs/             # SSL certificates (auto-generated)
    ├── ca.key.pem     # CA private key
    ├── ca.crt.pem     # CA certificate (install in browser for manual setup)
    └── chrome-profile/ # Chrome user data dir (used by -b flag)
```

## Security notice

This tool performs **MITM (Man-In-The-Middle) interception** on HTTPS traffic. It is designed for **local development and offline access** only.

- The CA certificate and private key are generated locally and stored in `certs/`
- **Never** expose this server to the public internet
- **Never** commit your `certs/` directory to version control
- The proxy only caches `GET` requests with `200` status codes

## Important: static sites only

This tool **only works for fully static websites** — sites where the server returns the same HTML/CSS/JS files every time.

It will **not work** for dynamic sites (e.g., mail, bank, web apps with authentication) because:
- Dynamic sites return different content based on cookies, sessions, or API calls
- The cache stores the raw response as-is — a page that requires login will cache the login screen, not the content behind it
- AJAX/fetch requests with unique parameters will not match cached entries

**Good examples:** documentation sites, blogs, landing pages, exported SPAs, API reference pages.

## Use cases

- 📖 Browse documentation offline (e.g., framework/library docs)
- 🛫 Prepare websites for offline access on flights or travel
- 📦 Archive static websites for local access

## License

[MIT](LICENSE)
