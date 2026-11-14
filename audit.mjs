// Run from the project root:  node audit.mjs
// Add --fix to also replace the deprecated Mongoose option "new: true" in server files.
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const FIX = process.argv.includes("--fix");
const findings = [];
const notes = [];
const add = (level, file, msg) => findings.push({ level, file, msg });
const SKIP = new Set(["node_modules", "dist", ".git", ".vercel"]);

const rel = (p) => path.relative(root, p).split(path.sep).join("/");
const read = (p) => fs.readFileSync(p, "utf8");
const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });

const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
};

const serverDir = path.join(root, "server");
if (!fs.existsSync(serverDir) || !fs.existsSync(path.join(root, "client"))) {
  console.error("Run this from the project root (the folder that contains client and server).");
  process.exit(2);
}

const serverFiles = walk(serverDir).filter((f) => f.endsWith(".js"));
const clientFiles = walk(path.join(root, "client", "src")).filter((f) => /\.jsx?$/.test(f));
const allFiles = [...serverFiles, ...clientFiles];
const isServer = (f) => f.startsWith(serverDir + path.sep);

// ---------- package.json files ----------
const pkgs = {};
for (const area of ["server", "client"]) {
  try {
    const j = JSON.parse(read(path.join(root, area, "package.json")));
    pkgs[area] = { json: j, deps: new Set(Object.keys(j.dependencies || {})), dev: new Set(Object.keys(j.devDependencies || {})) };
  } catch (err) {
    add("ERROR", `${area}/package.json`, `cannot be read: ${err.message}`);
    pkgs[area] = { json: {}, deps: new Set(), dev: new Set() };
  }
}
if (pkgs.server.json.type !== "module") {
  add("ERROR", "server/package.json", 'needs "type": "module" because the server uses import statements');
}

// ---------- 1. server files must parse ----------
for (const f of serverFiles) {
  const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  if (r.status !== 0) {
    const line = (r.stderr || "").split("\n").find((l) => /Error/.test(l)) || "syntax error";
    add("ERROR", rel(f), `does not parse: ${line.trim()}`);
  }
}

// ---------- helpers for imports ----------
const exactExists = (p) => {
  // Windows ignores letter case, Vercel (Linux) does not
  let dir = root;
  for (const part of path.relative(root, p).split(path.sep)) {
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      return false;
    }
    if (!names.includes(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
};

const exportCache = new Map();
const exportsOf = (file) => {
  if (exportCache.has(file)) return exportCache.get(file);
  const src = read(file);
  let result;
  if (/export\s*\*\s*(?:as\s+\w+\s+)?from/.test(src)) {
    result = null; // cannot tell
  } else {
    result = new Set();
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) result.add(m[1]);
    for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const part of m[1].split(",")) {
        const t = part.trim();
        if (!t) continue;
        const [a, b] = t.split(/\s+as\s+/);
        result.add((b || a).trim());
      }
    }
    if (/export\s+default\b/.test(src)) result.add("default");
  }
  exportCache.set(file, result);
  return result;
};

const pkgName = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
const isBuiltin = (spec) => spec.startsWith("node:") || builtinModules.includes(spec.split("/")[0]);

const IMPORT_RE = /^\s*import\s+(?:([\w$]+)\s*,?\s*)?(?:\*\s+as\s+([\w$]+)|\{([^}]*)\})?\s*(?:from\s*)?["']([^"']+)["']/gm;
const DECL_RE = /^(?:export\s+)?(?:async\s+)?(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm;

// ---------- 2. imports: duplicates, missing files, missing exports, missing packages ----------
const imported = new Set();
for (const file of allFiles) {
  const src = read(file);
  const where = rel(file);
  const area = isServer(file) ? "server" : "client";
  const seen = new Map();

  for (const m of src.matchAll(IMPORT_RE)) {
    const spec = m[4];
    const names = [];
    if (m[1]) names.push({ local: m[1], imported: "default" });
    if (m[2]) names.push({ local: m[2], imported: "*" });
    if (m[3]) {
      for (const part of m[3].split(",")) {
        const t = part.trim();
        if (!t) continue;
        const [imp, loc] = t.split(/\s+as\s+/);
        names.push({ local: (loc || imp).trim(), imported: imp.trim() });
      }
    }
    for (const n of names) seen.set(n.local, (seen.get(n.local) || 0) + 1);

    if (spec.startsWith(".")) {
      const base = path.resolve(path.dirname(file), spec);
      const options =
        area === "server"
          ? [base]
          : [base, `${base}.js`, `${base}.jsx`, `${base}.json`, path.join(base, "index.js"), path.join(base, "index.jsx")];
      const target = options.find((p) => fs.existsSync(p) && fs.statSync(p).isFile());
      if (!target) {
        add("ERROR", where, `imports "${spec}" but that file does not exist${area === "server" ? " (server imports need the .js extension)" : ""}`);
        continue;
      }
      if (!exactExists(target)) {
        add("ERROR", where, `imports "${spec}" with different letter case than the real file (works on Windows, fails on Vercel)`);
      }
      imported.add(target);
      if (/\.jsx?$/.test(target)) {
        const exp = exportsOf(target);
        if (exp) {
          for (const n of names) {
            if (n.imported !== "*" && !exp.has(n.imported)) {
              add("ERROR", where, `imports "${n.imported}" from "${spec}" but that file does not export it`);
            }
          }
        }
      }
    } else if (!isBuiltin(spec) && !spec.startsWith("virtual:")) {
      const name = pkgName(spec);
      const p = pkgs[area];
      if (!p.deps.has(name)) {
        if (p.dev.has(name) && area === "server") add("WARN", where, `uses "${name}", which is only in devDependencies`);
        else if (!p.dev.has(name)) add("ERROR", where, `uses "${name}", which is not listed in ${area}/package.json`);
      }
    }
  }

  for (const [name, count] of seen) if (count > 1) add("ERROR", where, `"${name}" is imported ${count} times`);

  const declared = new Map();
  for (const m of src.matchAll(DECL_RE)) declared.set(m[1], (declared.get(m[1]) || 0) + 1);
  for (const [name, count] of declared) {
    if (seen.has(name)) add("ERROR", where, `"${name}" is both imported and declared in this file`);
    if (count > 1) add("ERROR", where, `"${name}" is declared ${count} times at the top level`);
  }
}

// ---------- 3. files nobody imports ----------
const isEntry = (f) =>
  /[\\/](main\.jsx|index\.js|loadEnv\.js)$/.test(f) || /[\\/]server[\\/](scripts|tests)[\\/]/.test(f);
for (const f of allFiles) {
  if (!imported.has(f) && !isEntry(f)) add("WARN", rel(f), "is never imported by another file (unused, or a forgotten import?)");
}

// ---------- 4. routes mounted, model names unique ----------
const indexPath = path.join(serverDir, "index.js");
const indexSrc = fs.existsSync(indexPath) ? read(indexPath) : "";
for (const f of serverFiles.filter((x) => x.includes(`${path.sep}routes${path.sep}`))) {
  if (!indexSrc.includes(`routes/${path.basename(f)}`)) {
    add("WARN", rel(f), "is not imported in server/index.js, so its routes do not exist");
  }
}
const modelNames = new Map();
for (const f of serverFiles) {
  for (const m of read(f).matchAll(/mongoose\.model\(\s*["'](\w+)["']/g)) {
    if (!modelNames.has(m[1])) modelNames.set(m[1], []);
    modelNames.get(m[1]).push(rel(f));
  }
}
for (const [name, files] of modelNames) {
  if (files.length > 1) add("ERROR", files.join(" and "), `both register a model named "${name}"`);
}

// ---------- 5. environment variables must be documented ----------
const exampleKeys = (file) =>
  fs.existsSync(file)
    ? new Set(read(file).split(/\r?\n/).map((l) => l.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/)?.[1]).filter(Boolean))
    : null;

const usage = (files, re) => {
  const map = new Map();
  for (const f of files) {
    for (const m of read(f).matchAll(re)) {
      if (!map.has(m[1])) map.set(m[1], rel(f));
    }
  }
  return map;
};

const serverExample = exampleKeys(path.join(serverDir, ".env.example"));
if (!serverExample) add("WARN", "server/.env.example", "is missing, so nobody knows which variables to set");
else {
  for (const [key, file] of usage(serverFiles, /process\.env\.([A-Z][A-Z0-9_]*)/g)) {
    if (!["NODE_ENV", "VERCEL"].includes(key) && !serverExample.has(key)) add("WARN", "server/.env.example", `does not list ${key} (used in ${file})`);
  }
}
const clientExample = exampleKeys(path.join(root, "client", ".env.example"));
for (const [key, file] of usage(clientFiles, /import\.meta\.env\.(VITE_[A-Z0-9_]+)/g)) {
  if (!clientExample || !clientExample.has(key)) add("WARN", "client/.env.example", `does not list ${key} (used in ${file})`);
}

// ---------- 6. deprecated Mongoose option ----------
const fixed = [];
for (const f of serverFiles) {
  const src = read(f);
  const hits = src.match(/\bnew:\s*true\b/g);
  if (!hits) continue;
  if (FIX) {
    fs.writeFileSync(f, src.replace(/\bnew:\s*true\b/g, 'returnDocument: "after"'));
    fixed.push(rel(f));
  } else {
    add("WARN", rel(f), `${hits.length} use(s) of the deprecated "new: true" option (Mongoose prints a warning; run with --fix)`);
  }
}
if (fixed.length) notes.push(`Replaced "new: true" in ${fixed.length} file(s): ${fixed.join(", ")}`);

// ---------- 7. vercel.json ----------
const vercelPath = path.join(root, "vercel.json");
if (!fs.existsSync(vercelPath)) add("ERROR", "vercel.json", "is missing from the project root");
else {
  try {
    const v = JSON.parse(read(vercelPath));
    if (!v.services?.client || !v.services?.server) add("ERROR", "vercel.json", 'needs "services" with a client and a server');
    if (!Array.isArray(v.rewrites) || v.rewrites.length < 2) add("ERROR", "vercel.json", "needs rewrites for /api/* and for everything else");
    if (!v.crons?.length) add("WARN", "vercel.json", "has no crons entry (daily expiry and job alerts will not run)");
  } catch (err) {
    add("ERROR", "vercel.json", `is not valid JSON: ${err.message}`);
  }
}

// ---------- 8. Git: state, tracked secrets ----------
const inside = git("rev-parse", "--is-inside-work-tree");
if (inside.status !== 0) {
  notes.push("Git is not available here, so Git checks were skipped.");
} else {
  const total = git("rev-list", "--count", "HEAD").stdout.trim();
  const dirty = git("status", "--short").stdout.split("\n").filter(Boolean);
  const ahead = git("rev-list", "--count", "@{u}..HEAD");
  const remote = git("remote", "get-url", "origin").stdout.trim().replace(/\/\/[^@/]+@/, "//");
  notes.push(`Commits on this branch: ${total}`);
  notes.push(`Files with uncommitted changes: ${dirty.length}`);
  notes.push(ahead.status === 0 ? `Commits not pushed yet: ${ahead.stdout.trim()}` : "No upstream set (use: git push -u origin main)");
  notes.push(`Remote: ${remote || "none"}`);

  const SECRET_PATTERNS = [
    ["a MongoDB connection string with a password", /mongodb(?:\+srv)?:\/\/[^:\s"'<>@]+:[^@\s"'<>]{3,}@/],
    ["an EMAIL_PASS value", /EMAIL_PASS\s*=\s*[^\s"'<>]{4,}/],
    ["a long JWT or OTP secret", /(?:JWT|OTP)_SECRET\s*=\s*[A-Za-z0-9]{24,}/],
    ["a Cloudinary API secret", /CLOUDINARY_API_SECRET\s*=\s*[^\s"'<>]{8,}/],
  ];
  const TEXT_EXT = /\.(js|jsx|mjs|json|txt|yml|yaml|html|css)$/i;
  const tracked = git("ls-files").stdout.split("\n").filter(Boolean);
  for (const file of tracked) {
    const base = path.basename(file);
    const isEnvFile = base === ".env" || (base.startsWith(".env.") && base !== ".env.example");
    if (isEnvFile) add("ERROR", file, "an environment file is tracked by Git: run git rm --cached on it and rotate its secrets");
    if (base === "package-lock.json" || base === ".env.example") continue;
    if (!TEXT_EXT.test(base) && !base.startsWith(".env")) continue;
    const full = path.join(root, file);
    let size;
    try {
      size = fs.statSync(full).size;
    } catch {
      continue;
    }
    if (size > 300_000) continue;
    const src = read(full);
    for (const [label, re] of SECRET_PATTERNS) if (re.test(src)) add("ERROR", file, `looks like it contains ${label}`);
  }
}

// ---------- 9. project files reviewers expect ----------
if (!fs.existsSync(path.join(root, "README.md"))) add("WARN", "README.md", "is missing");
if (!fs.existsSync(path.join(root, ".github", "workflows"))) add("WARN", ".github/workflows", "is missing (no CI runs the tests)");

// ---------- report ----------
const rank = { ERROR: 0, WARN: 1 };
findings.sort((a, b) => rank[a.level] - rank[b.level] || a.file.localeCompare(b.file));
const errors = findings.filter((f) => f.level === "ERROR").length;
const body = [
  `Checked ${serverFiles.length} server files and ${clientFiles.length} client files.`,
  ...notes.map((n) => `INFO  ${n}`),
  "",
  ...(findings.length ? findings.map((f) => `${f.level.padEnd(5)} ${f.file}\n        ${f.msg}`) : ["No problems found."]),
  "",
  `${errors} error(s), ${findings.length - errors} warning(s)`,
].join("\n");

console.log(body);
fs.writeFileSync(path.join(root, "audit-report.txt"), body);
process.exitCode = errors ? 1 : 0;