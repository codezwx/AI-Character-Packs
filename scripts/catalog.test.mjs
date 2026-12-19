import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { decode, validateChange, generate } from "./catalog.mjs";
const raw = fs.readFileSync("catalog.signed.json", "utf8");
const current = decode(raw);
test("all archives, generated index, checksums and signature agree", () => {
  const packs = generate();
  assert.deepEqual(packs, current.packs);
  for (const p of packs) {
    assert(p.downloads.gitee.endsWith("/characters/" + p.file));
    assert(p.downloads.github.endsWith("/main/" + p.path));
  }
});
test("tamper rejection and anti-rollback", () => {
  const changed = JSON.parse(raw);
  changed.payload += " ";
  assert.throws(() => decode(JSON.stringify(changed)));
  for (const edit of [
    (x) => x.revision--,
    (x) => x.packs.pop(),
    (x) => {
      x.revision++;
      x.packs[0].version--;
    },
    (x) => {
      x.revision++;
      delete x.archives[Object.keys(x.archives)[0]];
    },
  ]) {
    const next = structuredClone(current);
    edit(next);
    assert.throws(() => validateChange(current, next));
  }
});
test("new metadata and delisting keep immutable archive history", () => {
  const next = structuredClone(current);
  next.revision++;
  next.packs.pop();
  validateChange(current, next);
});
