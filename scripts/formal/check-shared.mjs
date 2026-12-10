import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { graphs as recorded } from "./record-esbuild.mjs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const extension = path.join(root, "extension");
const output = path.join(root, "out/formal/shared-boundary");
const args = process.argv.slice(2);
const supplied = args.find(arg => arg.startsWith("--graphs="))?.slice(9);
const negative = args.includes("--negative");

async function buildGraphs() {
  const entry = new URL("../../extension/build.mjs", import.meta.url).href;
  const recorder = new URL("./record-esbuild.mjs", import.meta.url).href;
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "esbuild" && context.parentURL === entry) return { url: recorder, shortCircuit: true };
      return next(specifier, context);
    },
  });
  const dist = await mkdtemp(path.join(tmpdir(), "bys-proof-"));
  try {
    process.env.SIDEAGENT_BUILD_DIST = dist;
    process.chdir(extension);
    await import(entry);
  } finally {
    hook.deregister();
    await rm(dist, { recursive: true, force: true });
  }
  return recorded;
}

async function loadGraphs(dir) {
  const files = (await readdir(dir)).filter(name => /^bundle-graph-\d+\.json$/.test(name)).sort();
  return Promise.all(files.map(async name => JSON.parse(await readFile(path.join(dir, name), "utf8"))));
}

const graphs = supplied ? await loadGraphs(path.resolve(supplied)) : await buildGraphs();
const rows = [];
let injected = false;
const emptyModule = "extension/src/vendor/openui/engine/absent.mjs";
if ((await readFile(path.join(root, emptyModule), "utf8")).trim() !== "export default {};") {
  throw new Error("The build redirect for unavailable packages is no longer an empty module");
}

for (const { cwd, graph } of graphs) {
  const ids = new Map();
  function index(key, file) {
    if (!ids.has(key)) {
      ids.set(key, rows.length);
      rows.push({ file, inside: false, deps: [] });
    }
    return ids.get(key);
  }
  for (const file of Object.keys(graph.inputs)) {
    const source = file.startsWith("<") ? file : path.relative(root, path.resolve(cwd, file));
    if (source.startsWith("../") && !source.includes("/node_modules/")) throw new Error(`Input outside checkout: ${source}`);
    index(file, source);
  }
  for (const [file, info] of Object.entries(graph.inputs)) {
    for (const dep of info.imports) {
      if (!Object.hasOwn(graph.inputs, dep.path) &&
          (!dep.external || /^(?:[./]|file:|@sideagent\/)/.test(dep.path))) {
        throw new Error(`Unresolved source import: ${file} → ${dep.path}`);
      }
      const target = ids.get(dep.path) ?? index(`external:${dep.path}`, `external:${dep.path}`);
      rows[ids.get(file)].deps.push(target);
    }
  }
  if (negative && !injected) {
    const candidates = [...ids.values()];
    const shared = candidates.find(i => rows[i].file.startsWith("shared/"));
    const host = candidates.find(i => rows[i].file.startsWith("extension/src/background/"));
    if (shared !== undefined && host !== undefined) {
      rows[shared].deps.push(host);
      injected = true;
      console.log(`Negative control: ${rows[shared].file} → ${rows[host].file}`);
    }
  }
}

const roots = rows.flatMap((row, i) => row.file.startsWith("shared/") ? [i] : []);
if (!roots.length || !rows.some(row => row.file.startsWith("extension/src/background/")) || negative && !injected) {
  throw new Error("The graph must include shared modules and the extension background entry");
}
const pending = [...roots];
while (pending.length) {
  const row = rows[pending.pop()];
  if (row.inside) continue;
  row.inside = true;
  for (const target of row.deps) pending.push(target);
}
await mkdir(output, { recursive: true });
const name = negative ? "negative" : "current";
await writeFile(path.join(output, name + ".json"), JSON.stringify(rows));
const model = await readFile(new URL("./SharedBoundary.lean", import.meta.url), "utf8");
const proof = path.join(output, name + ".lean");
await writeFile(proof, model + `
def source := include_str "${name}.json"
theorem buildCertificate : checkSource source = true := by native_decide
theorem buildBoundary {g : Graph} (decoded : decodeGraph source = .ok g)
    {n} (p : FromShared g n) : n.host = false := noHostInCertificate buildCertificate decoded p
`);
function runLean(exe) {
  return spawnSync(exe, [proof], { cwd: output, stdio: "inherit" });
}
let result = runLean(process.env.LEAN ?? "lean");
if (result.error?.code === "ENOENT" && !process.env.LEAN) result = runLean(path.join(homedir(), ".elan/bin/lean"));
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
console.log(`Lean verified ${graphs.length} build graphs, ${roots.length} shared roots, ${rows.filter(r => r.inside).length} reachable module instances.`);
