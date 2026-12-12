// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Offline data-layer scanner for RAG stacks: vector DBs, SQL, cache, search, graph, streaming, object storage.
import {lstat, readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {redact} from './secrets.mjs';
import {seal, cleanText, markdownSafe, readBounded, number} from './util.mjs';
import {VERSION} from './version.mjs';

export const DATALAYER_SCHEMA = 'localsutra.datalayer.v1';
const SKIP_DIRS = new Set(['node_modules', '.git']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz', '.tgz', '.tar', '.7z', '.xz', '.bz2', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.mp4', '.gguf', '.safetensors', '.onnx', '.exe', '.dll', '.so', '.dylib', '.wasm', '.class', '.jar', '.pyc']);
const MAX_FILE = 512000;
const MAX_FILES = 8000;
const MAX_LINE = 4000;
const COMPOSE_PORT = /(?:^|[\s,[])-?\s*["']?(?:(\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-fA-F:]+\]|0\.0\.0\.0):)?(\d{2,5}):(\d{2,5})(?:\/(?:tcp|udp))?["']?(?=\s*(?:[,\]#]|$))/i;
const ANY0 = /(?<![\d.])0\.0\.0\.0(?![\d.])/;
const SYNCED = /(?:OneDrive|Dropbox|Google Drive|iCloud(?:\s*Drive)?|Box\\Sync|SharePoint|SynologyDrive)/i;

const PORT_STORE = Object.freeze({
  6333: 'qdrant', 6334: 'qdrant', 19530: 'milvus', 9091: 'milvus', 6379: 'redis', 6380: 'redis',
  5432: 'postgres', 27017: 'mongodb', 9200: 'elasticsearch', 9201: 'opensearch', 9300: 'elasticsearch',
  3306: 'mysql', 7474: 'neo4j', 7687: 'neo4j', 8123: 'clickhouse', 9000: 'clickhouse', 9042: 'cassandra',
  9092: 'kafka', 29092: 'kafka', 9001: 'minio', 8000: 'chroma', 8080: 'weaviate', 50051: 'weaviate'
});

export const STORE_META = Object.freeze([
  {id: 'chroma', title: 'Chroma', ports: [8000]},
  {id: 'qdrant', title: 'Qdrant', ports: [6333, 6334]},
  {id: 'weaviate', title: 'Weaviate', ports: [8080, 50051]},
  {id: 'milvus', title: 'Milvus', ports: [19530, 9091]},
  {id: 'postgres', title: 'PostgreSQL / pgvector', ports: [5432]},
  {id: 'redis', title: 'Redis / Redis Stack', ports: [6379, 6380]},
  {id: 'elasticsearch', title: 'Elasticsearch', ports: [9200, 9300]},
  {id: 'opensearch', title: 'OpenSearch', ports: [9201, 9200]},
  {id: 'lancedb', title: 'LanceDB', ports: []},
  {id: 'faiss', title: 'FAISS index files', ports: []},
  {id: 'sqlite-vec', title: 'SQLite-vec', ports: []},
  {id: 'mongodb', title: 'MongoDB', ports: [27017]},
  {id: 'mysql', title: 'MySQL / MariaDB', ports: [3306]},
  {id: 'neo4j', title: 'Neo4j', ports: [7474, 7687]},
  {id: 'clickhouse', title: 'ClickHouse', ports: [8123, 9000]},
  {id: 'cassandra', title: 'Cassandra', ports: [9042]},
  {id: 'kafka', title: 'Kafka', ports: [9092, 29092]},
  {id: 'minio', title: 'MinIO', ports: [9000, 9001]}
]);

export const DATALAYER_RULES = Object.freeze([
  {id: 'DL-EXP-001', level: 'error', title: 'Data store port published beyond loopback', fix: 'Publish as "127.0.0.1:HOST:CONTAINER" (or bind the service to 127.0.0.1 / ::1 only).'},
  {id: 'DL-EXP-002', level: 'error', title: 'Listener on all interfaces for a known data-store port', fix: 'Stop the process or rebind it to 127.0.0.1 (or ::1). Check docker-compose ports, Kubernetes hostPort, and service bind flags.'},
  {id: 'DL-CRED-001', level: 'error', title: 'Default, empty or missing credential', fix: 'Set a strong unique password or API key in the shown setting; remove default vendor credentials from config and compose.'},
  {id: 'DL-TLS-001', level: 'warning', title: 'TLS disabled for a data store', fix: 'Enable TLS (or sslmode=require for Postgres) and trust only local CAs where appropriate.'},
  {id: 'DL-ANON-001', level: 'error', title: 'Anonymous or open access enabled', fix: 'Disable anonymous access and require authentication on every client connection.'},
  {id: 'DL-TEL-001', level: 'note', title: 'Telemetry or usage reporting enabled', fix: 'Set the telemetry environment variable or config switch shown to false / disabled.'},
  {id: 'DL-ENC-001', level: 'warning', title: 'Embedding or vector persistence without encryption at rest', fix: 'Enable disk encryption for the data directory, or store vectors on an encrypted volume; do not rely on plain-text persistence for sensitive embeddings.'},
  {id: 'DL-SYNC-001', level: 'warning', title: 'Vector or database files in a synced or shared folder', fix: 'Move the data directory out of OneDrive, Dropbox, Google Drive, iCloud, or other sync roots.'},
  {id: 'DL-DET-001', level: 'note', title: 'Data store detected (configuration signal)', fix: 'Review exposure, credentials, TLS, and backups for this store.'}
]);

const LIMITATIONS = Object.freeze([
  'Static file and optional local socket listing only. No network calls and no live login attempts.',
  'Version versus advisories needs a signed Intel bundle (intel sync); this scan records versions only and does not claim "no known issue".',
  'Absence of findings is not proof of safety. Labels on each field follow measured | structural | estimated | user-supplied | unknown.',
  'Skipped: symlinks, binaries, files larger than maxFileBytes, node_modules and .git.',
  'Listener discovery depends on ss/netstat output and may miss containers, WSL port forwards, or permissions errors.'
]);

const ruleById = id => DATALAYER_RULES.find(r => r.id === id);

const isLoopback = ip => !ip || ip === '127.0.0.1' || /^127\.\d+\.\d+\.\d+$/.test(ip) || ip === '[::1]' || ip === '::1' || ip === 'localhost';
const hostPublished = host => !host || host === '0.0.0.0' || host === '::' || host === '[::]';

function finding(ruleId, severity, store, file, line, message, extra = {}) {
  const rule = ruleById(ruleId);
  return {
    ruleId,
    severity,
    store: store ?? 'unknown',
    file,
    line,
    column: extra.column ?? 1,
    message: cleanText(message, 240),
    fix: cleanText(extra.fix ?? rule?.fix ?? '', 240),
    setting: extra.setting ? cleanText(extra.setting, 120) : undefined,
    label: extra.label ?? 'structural',
    excerpt: extra.excerpt ? cleanText(extra.excerpt, 120) : ''
  };
}

// ---------- store signatures ----------
const SIGNATURES = [
  {store: 'chroma', re: /\bchromadb\/chroma\b|CHROMA_(?:SERVER|CLIENT)|persist_directory|chroma\.co\b/i},
  {store: 'qdrant', re: /\bqdrant\/qdrant\b|\bqdrant\b.*6333|QDRANT__/i},
  {store: 'weaviate', re: /\bsemitechnologies\/weaviate\b|WEAVIATE_|weaviate\.go\b/i},
  {store: 'milvus', re: /\bmilvusdb\/milvus\b|MILVUS_|etcd:\s*etcd/i},
  {store: 'postgres', re: /\bpostgres(?:ql)?:|POSTGRES_(?:PASSWORD|USER)|pgvector|vector\s*\(|CREATE\s+EXTENSION\s+vector/i},
  {store: 'redis', re: /\bredis(?::|\/)|redis-stack|requirepass|REDIS_PASSWORD|protected-mode/i},
  {store: 'elasticsearch', re: /\belasticsearch:|\bxpack\.security|ELASTIC_PASSWORD/i},
  {store: 'opensearch', re: /\bopensearchproject\/opensearch\b|OPENSEARCH_/i},
  {store: 'lancedb', re: /\blancedb\b|\.lance\b|lance\.dataset/i},
  {store: 'faiss', re: /\bfaiss\b|\.faiss\b|faiss\.index/i},
  {store: 'sqlite-vec', re: /\bsqlite-vec\b|vec0\(|sqlite_vec/i},
  {store: 'mongodb', re: /\bmongo(?:db)?:|MONGO_INITDB|27017/i},
  {store: 'mysql', re: /\bmysql:|mariadb:|MYSQL_ROOT_PASSWORD|MARIADB_/i},
  {store: 'neo4j', re: /\bneo4j:|\bNEO4J_AUTH\b|bolt:\/\/|7474:7474/i},
  {store: 'clickhouse', re: /\bclickhouse\/clickhouse\b|CLICKHOUSE_|8123:8123/i},
  {store: 'cassandra', re: /\bcassandra:|\b9042:9042\b|CASSANDRA_CLUSTER/i},
  {store: 'kafka', re: /\bconfluentinc\/cp-kafka\b|\bbitnami\/kafka\b|KAFKA_|9092:9092/i},
  {store: 'minio', re: /\bminio\/minio\b|MINIO_ROOT_|minio server/i}
];

function storeFromText(text) {
  const hits = [];
  for (const s of SIGNATURES) if (s.re.test(text)) hits.push(s.store);
  return hits;
}

function versionFromLine(line, store) {
  const img = /image:\s*['"]?[\w./-]+:([^\s'"#]+)/i.exec(line);
  if (img) return {version: cleanText(img[1], 40), label: 'structural'};
  const tag = /(?:CHROMA_|QDRANT__|WEAVIATE_|MILVUS_|NEO4J_|OPENSEARCH_|ELASTIC_)?VERSION\s*[=:]\s*['"]?([^\s'"#,]+)/i.exec(line);
  if (tag) return {version: cleanText(tag[1], 40), label: 'user-supplied'};
  if (store === 'faiss' && /\.faiss\b/i.test(line)) return {version: 'index-file', label: 'structural'};
  if (store === 'lancedb' && /\.lance\b/i.test(line)) return {version: 'dataset', label: 'structural'};
  return null;
}

// ---------- walk ----------
async function walk(root, maxFiles, counters, fs) {
  const out = [];
  const queue = [''];
  while (queue.length) {
    const rel = queue.shift();
    let entries;
    try { entries = await fs.readdir(path.join(root, rel), {withFileTypes: true}); } catch { counters.unreadable += 1; continue; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { counters.symlink += 1; continue; }
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) queue.push(next); continue; }
      if (!e.isFile()) continue;
      if (out.length >= maxFiles) { counters.limit += 1; continue; }
      out.push(next);
    }
  }
  return out;
}

async function readText(root, rel, fs, maxFileBytes, readFile) {
  if (readFile) {
    let got;
    try { got = await readFile(rel, path.join(root, rel)); } catch { return {skip: 'unreadable'}; }
    if (got == null) return {skip: 'unreadable'};
    const text = Buffer.isBuffer(got) ? got.toString('utf8') : String(got);
    if (Buffer.byteLength(text) > maxFileBytes) return {skip: 'tooLarge'};
    if (text.slice(0, 4000).includes('\0')) return {skip: 'binary'};
    return {text};
  }
  const full = path.join(root, rel);
  const parts = rel.split('/');
  try {
    let cur = root;
    for (let i = 0; i < parts.length; i++) {
      cur = path.join(cur, parts[i]);
      const st = await fs.lstat(cur);
      if (st.isSymbolicLink()) return {skip: 'symlink'};
      if (i === parts.length - 1 && !st.isFile()) return {skip: 'unreadable'};
      if (st.size > maxFileBytes) return {skip: 'tooLarge'};
    }
    const ext = path.extname(rel).toLowerCase();
    if (BINARY_EXT.has(ext) && !/\.(sql|db|sqlite|sqlite3|faiss|lance)$/i.test(rel)) return {skip: 'binary'};
    const text = fs.readBounded ? await fs.readBounded(full, maxFileBytes) : await readBounded(full, maxFileBytes);
    if (text.slice(0, 4000).includes('\0')) return {skip: 'binary'};
    return {text};
  } catch { return {skip: 'unreadable'}; }
}

// ---------- line checks ----------
function scanComposePorts(file, lines, storeHint, out) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].slice(0, MAX_LINE);
    const m = COMPOSE_PORT.exec(line);
    if (!m) continue;
    const host = m[1];
    const published = m[2];
    const container = m[3];
    const port = Number(published);
    const mappedStore = PORT_STORE[port] ?? storeHint ?? 'unknown';
    if (hostPublished(host)) {
      if (PORT_STORE[port] || storeHint) {
        out.push(finding('DL-EXP-001', 'error', mappedStore, file, i + 1,
          `Port ${published}:${container} is published on ${host ?? 'all interfaces'}.`,
          {setting: `ports: "${host ?? '0.0.0.0'}:${published}:${container}"`, fix: `Set ports to "127.0.0.1:${published}:${container}".`, excerpt: line.trim(), column: (m.index ?? 0) + 1}));
      }
    }
  }
}

const CRED_PATTERNS = [
  {re: /POSTGRES_(?:PASSWORD|PASS)\s*[=:]\s*["']?(?:postgres|password|changeme|admin|root|""|''|)\s*["']?(?:\s|$)/i, store: 'postgres', setting: 'POSTGRES_PASSWORD'},
  {re: /MYSQL_ROOT_PASSWORD\s*[=:]\s*["']?(?:mysql|root|password|changeme|""|''|)\s*["']?(?:\s|$)/i, store: 'mysql', setting: 'MYSQL_ROOT_PASSWORD'},
  {re: /MARIADB_ROOT_PASSWORD\s*[=:]\s*["']?(?:mariadb|mysql|root|""|''|)\s*["']?(?:\s|$)/i, store: 'mysql', setting: 'MARIADB_ROOT_PASSWORD'},
  {re: /MONGO_INITDB_ROOT_PASSWORD\s*[=:]\s*["']?(?:mongo|password|""|''|)\s*["']?(?:\s|$)/i, store: 'mongodb', setting: 'MONGO_INITDB_ROOT_PASSWORD'},
  {re: /NEO4J_AUTH\s*[=:]\s*["']?neo4j\/neo4j["']?/i, store: 'neo4j', setting: 'NEO4J_AUTH'},
  {re: /MINIO_ROOT_USER\s*[=:]\s*["']?minioadmin["']?/i, store: 'minio', setting: 'MINIO_ROOT_USER'},
  {re: /MINIO_ROOT_PASSWORD\s*[=:]\s*["']?minioadmin["']?/i, store: 'minio', setting: 'MINIO_ROOT_PASSWORD'},
  {re: /ELASTIC_PASSWORD\s*[=:]\s*["']?(?:changeme|elastic|""|''|)\s*["']?(?:\s|$)/i, store: 'elasticsearch', setting: 'ELASTIC_PASSWORD'},
  {re: /OPENSEARCH_INITIAL_ADMIN_PASSWORD\s*[=:]\s*["']?(?:admin|changeme|""|''|)\s*["']?(?:\s|$)/i, store: 'opensearch', setting: 'OPENSEARCH_INITIAL_ADMIN_PASSWORD'},
  {re: /CHROMA_SERVER_AUTH_CREDENTIALS\s*[=:]\s*["']{2}/i, store: 'chroma', setting: 'CHROMA_SERVER_AUTH_CREDENTIALS'},
  {re: /CHROMA_SERVER_AUTH_CREDENTIALS_PROVIDER\s*[=:]\s*["']?(?:none|""|''|)\s*["']?(?:\s|$)/i, store: 'chroma', setting: 'CHROMA_SERVER_AUTH_CREDENTIALS_PROVIDER'},
  {re: /requirepass\s+["']?["']?\s*$/i, store: 'redis', setting: 'requirepass'},
  {re: /^\s*requirepass\s*$/i, store: 'redis', setting: 'requirepass'},
  {re: /--requirepass\s+["']?["']?\s*$/i, store: 'redis', setting: '--requirepass'}
];

const TLS_OFF = [
  {re: /sslmode\s*[=:]\s*disable/i, store: 'postgres', setting: 'sslmode=disable', fix: 'Set sslmode=require (or verify-full) in the connection string or pg_hba / server config.'},
  {re: /xpack\.security\.enabled\s*:\s*false/i, store: 'elasticsearch', setting: 'xpack.security.enabled: false'},
  {re: /plugins\.security\.disabled\s*:\s*true/i, store: 'opensearch', setting: 'plugins.security.disabled: true'},
  {re: /tls\s*:\s*\{[^}]*enabled\s*:\s*false/i, store: 'qdrant', setting: 'tls.enabled: false'},
  {re: /tls\s*:\s*false\b/i, store: 'qdrant', setting: 'tls: false'},
  {re: /--tls=false\b/i, store: 'weaviate', setting: '--tls=false'}
];

const ANON = [
  {re: /AUTHENTICATION_ANONYMOUS_ACCESS_ENABLED\s*[=:]\s*["']?true["']?/i, store: 'weaviate', setting: 'AUTHENTICATION_ANONYMOUS_ACCESS_ENABLED=true'},
  {re: /anonymousAccessEnabled\s*:\s*true/i, store: 'weaviate', setting: 'anonymousAccessEnabled: true'},
  {re: /xpack\.security\.enabled\s*:\s*false/i, store: 'elasticsearch', setting: 'xpack.security.enabled: false'},
  {re: /authorization_enabled\s*:\s*false/i, store: 'cassandra', setting: 'authorization_enabled: false'},
  {re: /protected-mode\s+no/i, store: 'redis', setting: 'protected-mode no'}
];

const TELEMETRY = [
  {re: /ANONYMIZED_TELEMETRY\s*[=:]\s*["']?(?:TRUE|true|1|yes)["']?/i, store: 'chroma', setting: 'ANONYMIZED_TELEMETRY', fix: 'Set ANONYMIZED_TELEMETRY=FALSE.'},
  {re: /CHROMA_TELEMETRY\s*[=:]\s*["']?(?:TRUE|true|1)["']?/i, store: 'chroma', setting: 'CHROMA_TELEMETRY', fix: 'Set CHROMA_TELEMETRY=FALSE.'},
  {re: /OTEL_EXPORTER_OTLP_ENDPOINT\s*[=:]\s*\S+/i, store: 'unknown', setting: 'OTEL_EXPORTER_OTLP_ENDPOINT', fix: 'Remove OTEL_EXPORTER_OTLP_ENDPOINT or disable OpenTelemetry exporters for offline/local-only stacks.'},
  {re: /SEND_ANONYMOUS_USAGE_INFO\s*[=:]\s*["']?(?:true|1|yes)["']?/i, store: 'clickhouse', setting: 'SEND_ANONYMOUS_USAGE_INFO', fix: 'Set SEND_ANONYMOUS_USAGE_INFO=false in ClickHouse config.'},
  {re: /send_anonymous_usage_info\s*>\s*1\s*</i, store: 'clickhouse', setting: 'send_anonymous_usage_info', fix: 'Set <send_anonymous_usage_info>0</send_anonymous_usage_info> in ClickHouse config.'}
];

const ENC_WARN = [
  {re: /persist_directory|PERSIST_DIRECTORY|CHROMA_DB_IMPL|volume[s]?\s*:/i, store: 'chroma'},
  {re: /storage\.disk\.path|storage:\s*$/i, store: 'qdrant'},
  {re: /path\.data:\s|indices\.data\.path/i, store: 'elasticsearch'},
  {re: /\.\/data:|\/var\/lib\/(?:mongo|mysql|postgresql|neo4j|clickhouse)/i, store: 'unknown'}
];

const LINE_RULES = [
  ...CRED_PATTERNS.map(p => ({ruleId: 'DL-CRED-001', severity: 'error', ...p, detail: () => `Default or empty credential (${p.setting}).`, fix: () => `Set ${p.setting} to a long random secret.`, redactExcerpt: true})),
  ...TLS_OFF.map(p => ({ruleId: 'DL-TLS-001', severity: 'warning', ...p, detail: () => 'TLS is disabled in configuration.', fix: () => p.fix ?? ruleById('DL-TLS-001').fix})),
  ...ANON.map(p => ({ruleId: 'DL-ANON-001', severity: 'error', ...p, detail: () => 'Anonymous or unauthenticated access is enabled.', fix: () => `Disable ${p.setting} and require authentication.`})),
  ...TELEMETRY.map(p => ({ruleId: 'DL-TEL-001', severity: 'note', ...p, detail: () => 'Telemetry or usage reporting is configured.', fix: () => p.fix}))
];

function scanLines(file, lines, storesInFile, findings, dataPaths) {
  const whole = lines.join('\n');
  const storeHint = storesInFile[0];
  const isCompose = /(?:^|\/)docker-compose|compose\.ya?ml$/i.test(file) || /^\s*services\s*:/m.test(whole);
  if (isCompose) scanComposePorts(file, lines, storeHint, findings);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].slice(0, MAX_LINE);
    const raw = line.trim();
    if (!raw) continue;

    for (const p of LINE_RULES) {
      const m = p.re.exec(line);
      if (!m) continue;
      findings.push(finding(p.ruleId, p.severity, p.store, file, i + 1, p.detail(), {setting: p.setting, fix: p.fix(), excerpt: p.redactExcerpt ? redact(raw) : raw, column: (m.index ?? 0) + 1}));
    }

    if (SYNCED.test(line)) {
      const vol = /(?:volumes?|path|directory|persist|PERSIST)[^:\n]*[:=]\s*["']?([^"'\n#]+)/i.exec(line);
      const pth = vol?.[1] ?? line;
      if (SYNCED.test(pth)) {
        findings.push(finding('DL-SYNC-001', 'warning', storeHint ?? 'unknown', file, i + 1, 'Data path appears inside a cloud-synced folder.', {setting: cleanText(pth, 80), fix: 'Move the data directory to a local non-synced path.', excerpt: raw}));
        dataPaths.push({store: storeHint, path: cleanText(pth, 120), label: 'structural'});
      }
    }

    const bind = /--listen(?:-addr)?\s*=\s*["']?(?:0\.0\.0\.0|\[?::\]?|0\.0\.0\.0)/i.exec(line) ?? ANY0.exec(line);
    if (bind && (storeHint || /redis|mongo|postgres|qdrant|elastic|kafka|minio|neo4j|clickhouse|cassandra|milvus|weaviate|chroma/i.test(whole))) {
      findings.push(finding('DL-EXP-001', 'error', storeHint ?? 'unknown', file, i + 1, 'Service bind address allows all interfaces.', {setting: bind[0].trim(), fix: 'Bind to 127.0.0.1 or ::1 only.', excerpt: raw, column: (bind.index ?? 0) + 1}));
    }
  }

  const persistLines = lines.filter(l => ENC_WARN.some(p => p.re.test(l)));
  if (persistLines.length && storesInFile.some(s => ['chroma', 'qdrant', 'elasticsearch', 'lancedb', 'faiss', 'sqlite-vec', 'milvus', 'weaviate'].includes(s))) {
    const lno = lines.findIndex(l => ENC_WARN.some(p => p.re.test(l)));
    if (lno >= 0 && !findings.some(f => f.file === file && f.ruleId === 'DL-ENC-001')) {
      findings.push(finding('DL-ENC-001', 'warning', storeHint ?? storesInFile[0], file, lno + 1,
        'Persistence path configured without an encryption-at-rest signal (heuristic).',
        {setting: 'data directory / persist_directory', label: 'estimated', excerpt: cleanText(lines[lno], 120)}));
    }
  }
}

function parseListeners(text, platform) {
  const sockets = [];
  const lines = String(text).split(/\r?\n/);
  for (const line of lines) {
    if (platform === 'win') {
      const m = /^\s*TCP\s+([0-9.:a-fA-F\[\]]+):(\d+)\s+[^\s]+\s+LISTENING/i.exec(line);
      if (m) sockets.push({address: m[1], port: Number(m[2])});
      continue;
    }
    const m = /LISTEN\s+\d+\s+\d+\s+([^\s]+):(\d+)\s/i.exec(line) ?? /tcp\s+LISTEN\s+[^\d]*([\d.]+):(\d+)/i.exec(line);
    if (m) {
      let addr = m[1];
      if (addr.startsWith('*')) addr = '0.0.0.0';
      sockets.push({address: addr.replace(/^\[/, '').replace(/\]$/, ''), port: Number(m[2])});
    }
  }
  return sockets;
}

function listenFindings(sockets, findings) {
  for (const s of sockets) {
    const store = PORT_STORE[s.port];
    if (!store) continue;
    if (!isLoopback(s.address) && s.address !== '::') {
      findings.push(finding('DL-EXP-002', 'error', store, '(listeners)', 0,
        `Process listening on ${s.address}:${s.port}.`,
        {label: 'measured', setting: `bind ${s.address}:${s.port}`, fix: `Stop or rebind the ${store} listener to 127.0.0.1:${s.port}.`}));
    }
  }
}

function collectListeners(exec, env) {
  const platform = env?.LOCALSUTRA_TEST_PLATFORM ?? (process.platform === 'win32' ? 'win' : 'unix');
  if (platform === 'win') {
    try {
      const out = exec('netstat', ['-ano'], {encoding: 'utf8', timeout: 12000, windowsHide: true, maxBuffer: 8 * 1024 * 1024});
      return parseListeners(out, 'win');
    } catch { return []; }
  }
  try {
    const out = exec('ss', ['-ltn'], {encoding: 'utf8', timeout: 12000, windowsHide: true, maxBuffer: 4 * 1024 * 1024});
    return parseListeners(out, 'unix');
  } catch {
    try {
      const out = exec('netstat', ['-ltn'], {encoding: 'utf8', timeout: 12000, windowsHide: true, maxBuffer: 4 * 1024 * 1024});
      return parseListeners(out, 'unix');
    } catch { return []; }
  }
}

function dedupeFindings(list) {
  const seen = new Set();
  return list.filter(f => {
    const k = `${f.ruleId}|${f.store}|${f.file}|${f.line}|${f.setting ?? ''}|${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function summarise(findings) {
  const bySeverity = {error: 0, warning: 0, note: 0};
  const byStore = {};
  const byRule = {};
  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    byStore[f.store] = (byStore[f.store] ?? 0) + 1;
    byRule[f.ruleId] = (byRule[f.ruleId] ?? 0) + 1;
  }
  return {findings: findings.length, bySeverity, byStore, byRule};
}

/**
 * Scan a project tree for local data-layer stores and risky configuration.
 * @param {string} root - Directory to scan
 * @param {{fs?: object, exec?: Function, env?: object, clock?: () => string, maxFiles?: number, maxFileBytes?: number, skipListen?: boolean}} [opts]
 */
export async function scanDataLayer(root, opts = {}) {
  const resolved = path.resolve(root);
  const env = opts.env ?? process.env;
  const clock = opts.clock ?? (() => new Date().toISOString());
  const maxFiles = opts.maxFiles ?? MAX_FILES;
  const maxFileBytes = opts.maxFileBytes ?? MAX_FILE;
  const execFn = opts.exec ?? ((file, args, options) => execFileSync(file, args, options));
  const fs = opts.fs ?? {
    readdir,
    lstat,
    readBounded: (f, max) => readBounded(f, max)
  };

  const counters = {unreadable: 0, symlink: 0, limit: 0, skippedBinary: 0, skippedLarge: 0};
  const files = Array.isArray(opts.files) ? opts.files.slice(0, maxFiles) : await walk(resolved, maxFiles, counters, fs);
  const readFile = opts.readFile;
  const findings = [];
  const stores = new Map();
  const dataPaths = [];

  for (const rel of files) {
    const got = await readText(resolved, rel, fs, maxFileBytes, readFile);
    if (got.skip) {
      if (got.skip === 'binary') counters.skippedBinary += 1;
      if (got.skip === 'tooLarge') counters.skippedLarge += 1;
      continue;
    }
    const lines = got.text.split(/\r?\n/);
    const storesInFile = storeFromText(got.text);
    if (!storesInFile.length && /\.(faiss|index)$/i.test(rel)) storesInFile.push('faiss');
    if (!storesInFile.length && /\.lance\b/i.test(rel)) storesInFile.push('lancedb');
    if (!storesInFile.length && /\.(?:sqlite3?|db)$/i.test(rel) && /vec0|sqlite.vec/i.test(got.text)) storesInFile.push('sqlite-vec');

    for (const sid of storesInFile) {
      const cur = stores.get(sid) ?? {store: sid, title: STORE_META.find(m => m.id === sid)?.title ?? sid, version: null, versionLabel: 'unknown', sources: [], dataPaths: [], ports: [], advisoryCheck: 'not_run'};
      cur.sources.push({file: rel, label: 'structural'});
      for (let i = 0; i < lines.length; i++) {
        const v = versionFromLine(lines[i], sid);
        if (v && !cur.version) { cur.version = v.version; cur.versionLabel = v.label; }
      }
      stores.set(sid, cur);
      if (findings.filter(f => f.store === sid && f.ruleId === 'DL-DET-001').length === 0) {
        findings.push(finding('DL-DET-001', 'note', sid, rel, 1, `${STORE_META.find(m => m.id === sid)?.title ?? sid} configuration or artifact detected.`, {label: 'structural'}));
      }
    }
    scanLines(rel, lines, storesInFile, findings, dataPaths);
  }

  if (!opts.skipListen) {
    const sockets = collectListeners(execFn, env);
    listenFindings(sockets, findings);
  }

  const finalFindings = dedupeFindings(findings).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  const summary = summarise(finalFindings);

  return seal({
    schema: DATALAYER_SCHEMA,
    toolVersion: VERSION,
    scannedAt: clock(),
    root: resolved,
    mode: 'offline',
    stores: [...stores.values()].map(s => ({...s, sources: s.sources.slice(0, 50), advisoryCheck: 'not_run', bundleDate: null})),
    dataPaths: dataPaths.slice(0, 100),
    findings: finalFindings,
    summary,
    options: {maxFiles: number(maxFiles, 'maxFiles', 1, 50000), maxFileBytes: number(maxFileBytes, 'maxFileBytes', 1024, 5_000_000), skipListen: Boolean(opts.skipListen)},
    summaryFiles: {considered: files.length, ...counters},
    limitations: [...LIMITATIONS]
  });
}

export function meetsFailOn(report, level = 'error') {
  if (level === 'none') return false;
  const order = {note: 3, warning: 2, error: 1};
  const floor = order[level] ?? 1;
  return report.findings.some(f => (order[f.severity] ?? 9) <= floor);
}

export const datalayerInternals = {parseListeners, listenFindings, hostPublished, isLoopback};

export function toMarkdownSummary(report) {
  const s = report.summary;
  const lines = [
    `# LocalSutra data-layer scan`,
    ``,
    `Findings: **${s.findings}** (${s.bySeverity.error ?? 0} error, ${s.bySeverity.warning ?? 0} warning, ${s.bySeverity.note ?? 0} note)`,
    `Stores detected: ${report.stores.length}`,
    ``,
    report.findings.length ? `| Severity | Store | Rule | Location | Fix |` : `No findings.`,
    report.findings.length ? `| --- | --- | --- | --- | --- |` : ''
  ];
  for (const f of report.findings) {
    lines.push(`| ${markdownSafe(f.severity)} | ${markdownSafe(f.store)} | ${markdownSafe(f.ruleId)} | ${markdownSafe(f.file)}:${f.line} | ${markdownSafe(f.fix)} |`);
  }
  return lines.filter(Boolean).join('\n') + '\n';
}