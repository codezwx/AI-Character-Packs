// The only mutating mode is --apply. Never creates commits, tags or releases.
import assert from "node:assert/strict";
import { execFileSync, execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import { generate, sha, decode, validateChange } from "./catalog.mjs";

const run = promisify(execFile);
const mode = process.argv[2] ?? "--dry-run";
assert(["--dry-run", "--apply", "--verify", "--verify-files"].includes(mode) && process.argv.length <= 3);
const packs = generate();
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }).trim();
const repo = "codezwx/AI-Character-Packs";
const api = "https://gitee.com/api/v5/repos/" + repo + "/releases";
const curl = process.platform === "win32" ? "curl.exe" : "curl";
const urls = [
  "https://raw.githubusercontent.com/" + repo + "/main/",
  "https://gitee.com/" + repo + "/raw/main/",
];
async function download(url, max) {
  const { stdout } = await run(
    curl,
    [
      "--disable",
      "--fail",
      "--silent",
      "--show-error",
      "--location",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--max-redirs",
      "5",
      "--connect-timeout",
      "12",
      "--max-time",
      "150",
      "--retry",
      "2",
      "--max-filesize",
      String(max),
      url,
    ],
    { encoding: "buffer", maxBuffer: max + 1024 },
  );
  return stdout;
}
async function verifyArchive(p, source) {
  const bytes = await download(p.downloads[source], p.size);
  assert(bytes.length === p.size && sha(bytes) === p.sha256, "Invalid " + source + " archive " + p.file);
  console.log("OK", source, p.file);
}
async function batch(items, fn) {
  const queue = items.slice();
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (queue.length) await fn(queue.shift());
    }),
  );
}
const signed = decode(fs.readFileSync("catalog.signed.json", "utf8"));
async function publish() {
  assert.equal(git("branch", "--show-current"), "main");
  assert(!git("status", "--porcelain"), "Commit reviewed changes before publishing");
  const head = git("rev-parse", "HEAD");
  for (const remote of ["github", "gitee"]) {
    assert.equal(
      git("remote", "get-url", "--push", "--all", remote),
      "https://" + remote + ".com/" + repo + ".git",
    );
    const base = git("ls-remote", remote, "refs/heads/main").split(/\s/)[0];
    assert(/^[\da-f]{40}$/.test(base));
    git("merge-base", "--is-ancestor", base, head);
    if (git("ls-tree", "--name-only", base, "catalog.signed.json")) {
      validateChange(decode(git("show", base + ":catalog.signed.json")), signed);
    }
  }
  for (const p of packs)
    assert.equal(git("rev-parse", head + ":" + p.path), git("hash-object", "--no-filters", p.path));
  const release = JSON.parse(await download(api + "/tags/characters", 2 ** 20));
  assert(release.tag_name === "characters" && Number.isSafeInteger(release.id));
  for (const p of packs) {
    if (release.assets.some((a) => a.name === p.file)) continue;
    assert(process.env.GITEE_TOKEN, "Missing GITEE_TOKEN for new attachments");
    const file = fs.readFileSync(p.path);
    assert.equal(sha(file), p.sha256);
    const form = new FormData();
    form.set("access_token", process.env.GITEE_TOKEN);
    form.set("file", new Blob([file], { type: "application/zip" }), p.file);
    const r = await fetch(api + "/" + release.id + "/attach_files", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(240000),
    });
    assert(r.ok, "Gitee upload failed for " + p.file + " HTTP " + r.status);
  }
  // Check attachments before advertising the new signed index on either mirror.
  await batch(packs, (p) => verifyArchive(p, "gitee"));
  for (const remote of ["github", "gitee"]) {
    git("push", "--no-follow-tags", remote, head + ":refs/heads/main");
    assert.equal(git("ls-remote", remote, "refs/heads/main").split(/\s/)[0], head);
  }
}
if (mode === "--dry-run") {
  console.log(
    "Local checks only. Would synchronize revision",
    signed.revision,
    "to",
    repo,
    "on GitHub and Gitee.",
  );
} else {
  if (mode === "--apply") await publish();
  if (mode !== "--verify-files") {
    await Promise.all(
      urls.map(async (base) => {
        const raw = await download(base + "catalog.signed.json?revision=" + signed.revision, 2 ** 21);
        assert.deepEqual(decode(raw.toString()), signed);
      }),
    );
  }
  await batch(
    packs.flatMap((p) => ["github", "gitee"].map((s) => [p, s])),
    ([p, s]) => verifyArchive(p, s),
  );
}
