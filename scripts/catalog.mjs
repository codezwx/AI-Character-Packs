import fs from "node:fs";
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import Zip from "adm-zip";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const key = process.env.CHARACTER_SIGNING_KEY || join(homedir(), ".ai-character-packs", "signing.pem");
const read = (p) => fs.readFileSync(p, "utf8").replaceAll("\r\n", "\n");
const json = (v) => JSON.stringify(v, null, 2) + "\n";
export const sha = (b) => createHash("sha256").update(b).digest("hex");
const idRE = /^[a-z0-9-]{1,64}$/;
const limit = 1024 * 1024;
const checkText = (s) =>
  assert(typeof s === "string" && s.trim().length && s.length <= 4096, "Missing or oversized metadata");

const pub = () => {
  const publicKey = createPublicKey(read("public.pem"));
  assert.equal(
    publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    "MCowBQYDK2VwAyEAnK6ZgmGV6d3NYWgtPNMbJfD1Rgw1eEV5P2OoQcc7jk0=",
    "Unexpected signing key",
  );
  return publicKey;
};
export function inspect(file) {
  assert(fs.lstatSync("packs/" + file).isFile());
  const raw = fs.readFileSync("packs/" + file);
  assert(raw.length > 0 && raw.length <= 96 * limit);
  const entries = new Zip(raw).getEntries();
  assert(entries.length > 0 && entries.length <= 128);
  const files = new Map(),
    rows = [],
    seen = new Set();
  let total = 0;
  for (const entry of entries) {
    const name = entry.entryName;
    assert(
      /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(png|json)$/.test(name) ||
        (entry.isDirectory && /^(?:[a-zA-Z0-9_-]+\/)+$/.test(name)),
      "Unsafe path " + name,
    );
    assert(!seen.has(name.toLowerCase()));
    seen.add(name.toLowerCase());
    if (entry.isDirectory) continue;
    total += entry.header.size;
    assert(total <= 128 * limit && entry.header.size <= (name.endsWith(".png") ? 40 : 32) * limit);
    if (name === "manifest.json") assert(entry.header.size <= 2 * limit);
    const data = entry.getData();
    assert.equal(data.length, entry.header.size);
    if (name.endsWith(".png")) assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    files.set(name, name.endsWith(".json") ? JSON.parse(data) : true);
    rows.push(sha(data) + "  " + name + "\n");
  }
  const m = files.get("manifest.json");
  assert(
    typeof m?.id === "string" &&
      ![
        "agent",
        "anthropic",
        "google",
        "zhipu",
        "openai",
        "xai",
        "tencent",
        "moonshot",
        "meta",
        "alibaba",
        "bytedance",
        "baidu",
      ].includes(m.id),
    "Reserved vendor key",
  );
  assert(m?.format === "agent-speed-character-pack" && m.version === 1 && idRE.test(m.id));
  assert(
    Number.isSafeInteger(m.packVersion) && m.packVersion > 0 && file === m.id + "-" + m.packVersion + ".zip",
    file,
  );
  assert(!m.vendors || (Array.isArray(m.vendors) && m.vendors.every((v) => typeof v === "string")));
  assert(!m.name || Object.values(m.name).every((v) => typeof v === "string"));
  for (const band of ["idle", "cruise", "boost", "overdrive", "redline"]) assert(m.poses[band]);
  for (const [pose, path] of [...Object.entries(m.poses), ...Object.entries(m.states || {})]) {
    const rig = files.get(path + "/rig.json");
    assert(
      /^[a-z0-9-]{1,32}$/.test(pose) &&
        rig?.format === "agent-speed-character" &&
        rig.version === 1 &&
        files.has(path + "/atlas.png"),
      pose,
    );
  }
  if (m.preview) assert(files.has(m.preview));
  return { m, size: raw.length, sha256: sha(raw), tree: sha(rows.sort().join("")) };
}
export function decode(text) {
  const { payload, signature } = JSON.parse(text);
  assert(
    verify(null, Buffer.from(payload), pub(), Buffer.from(signature, "base64")),
    "Invalid catalog signature",
  );
  return JSON.parse(payload);
}
function previous() {
  if (!fs.existsSync("catalog.signed.json")) return null;
  return decode(read("catalog.signed.json"));
}
export function validateChange(old, next) {
  if (!old) return;
  assert(next.revision >= old.revision, "Catalog rollback");
  if (next.revision === old.revision) assert.deepEqual(next, old, "Increase revision for changes");
  for (const [file, item] of Object.entries(old.archives))
    assert.deepEqual(next.archives[file], item, "Immutable archive " + file);
  for (const p of next.packs) {
    const before = old.packs.find((x) => x.id === p.id);
    if (before) assert(p.version >= before.version, "Pack rollback " + p.id);
  }
}
export function generate(build = false) {
  const cfg = JSON.parse(read("characters.json"));
  assert(fs.lstatSync("packs").isDirectory());
  assert(Number.isSafeInteger(cfg.revision) && cfg.revision > 0);
  const archives = {},
    packs = [];
  const sums = [];
  for (const file of fs.readdirSync("packs").sort()) {
    if (file.startsWith(".")) continue;
    assert(/^[a-z0-9-]+-[1-9][0-9]*\.zip$/.test(file), file);
    const { m, size, sha256, tree } = inspect(file);
    archives[file] = { sha256, tree };
    sums.push(sha256 + "  packs/" + file + "\n");

    if (cfg.characters[m.id]?.version !== m.packVersion) continue;
    const meta = cfg.characters[m.id];
    const { models, minAppVersion, changelog = {}, upstream } = meta;
    const artist = meta.artist ?? m.artist,
      license = meta.license ?? m.license;
    const name = meta.name ?? m.name;
    for (const s of [name["zh-Hans"], name.en, artist.name, artist.url, license]) checkText(s);
    assert(Object.values(artist).every((v) => typeof v === "string"));
    if (upstream) assert(new URL(upstream).protocol === "https:");
    assert(typeof changelog === "object" && changelog !== null && !Array.isArray(changelog));
    assert(new URL(artist.url).protocol === "https:");
    assert(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(minAppVersion));
    assert(
      Array.isArray(models) &&
        models.length <= 48 &&
        models.every((x) => typeof x === "string" && /^[a-z0-9_.-]{1,64}$/.test(x)),
    );
    for (const notes of Object.values(changelog)) {
      assert(Array.isArray(notes));
      notes.forEach(checkText);
    }
    packs.push({
      id: m.id,
      version: m.packVersion,
      size,
      sha256,
      tree,
      formatVersion: m.version,
      minAppVersion,
      models,
      changelog,
      name: { "zh-Hans": name["zh-Hans"], en: name.en },
      artist,
      license,
      file,
      ...(upstream ? { upstream } : {}),
      path: "packs/" + file,
      downloads: {
        github: "https://raw.githubusercontent.com/codezwx/AI-Character-Packs/main/packs/" + file,
        gitee: "https://gitee.com/codezwx/AI-Character-Packs/releases/download/characters/" + file,
      },
    });
  }
  assert(
    packs.length && packs.length <= 256 && packs.length === Object.keys(cfg.characters).length,
    "Missing active ZIP or incorrect version",
  );
  for (const p of packs)
    assert(
      !Object.keys(archives).some(
        (f) => f.replace(/-\d+\.zip$/, "") === p.id && Number(f.match(/-(\d+)\.zip$/)[1]) > p.version,
      ),
      "Older active version " + p.id,
    );
  const next = { schema: 1, revision: cfg.revision, archives, packs };
  validateChange(previous(), next);
  if (fs.existsSync(".git")) {
    const files = execFileSync("git", ["ls-tree", "--name-only", "HEAD"], { encoding: "utf8" }).split("\n");
    if (files.includes("catalog.signed.json"))
      validateChange(
        decode(
          execFileSync("git", ["show", "HEAD:catalog.signed.json"], {
            encoding: "utf8",
            maxBuffer: 2 * limit,
          }),
        ),
        next,
      );
    for (const line of execFileSync("git", ["show", "HEAD:SHA256SUMS"], { encoding: "utf8" })
      .trim()
      .split(/\r?\n/)) {
      assert(sums.includes(line + "\n"), "Changed or deleted old ZIP " + line);
    }
  }
  const payload = JSON.stringify(next);
  const outputs = { "catalog.json": json(packs), SHA256SUMS: sums.join("") };
  if (build) {
    const signature = sign(null, Buffer.from(payload), fs.readFileSync(key)).toString("base64");
    outputs["catalog.signed.json"] = json({ payload, signature });
    assert(Buffer.byteLength(outputs["catalog.signed.json"]) <= 2 * limit);
    decode(outputs["catalog.signed.json"]);
  } else assert.deepEqual(previous(), next, "Rebuild signed catalog");
  for (const [file, value] of Object.entries(outputs)) {
    if (build) fs.writeFileSync(file, value);
    else assert.equal(sha(read(file)), sha(value), "Stale " + file);
  }
  console.log(
    "Verified revision " +
      next.revision +
      ", " +
      packs.length +
      " packs, " +
      sums.length +
      " immutable archives",
  );
  return packs;
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2];
  assert(["build", "check"].includes(action));
  generate(action === "build");
}
