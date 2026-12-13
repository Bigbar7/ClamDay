import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import assert from "node:assert/strict";
assert.equal(process.platform, "darwin");
const config = JSON.stringify({
  identifier: "local.clamday.smoke",
  productName: "ClamDaySmoke",
});
function run(cmd, args, env = {}, timeout = 600000) {
  const child = spawnSync(cmd, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
    timeout,
  });
  if (child.error) throw child.error;
  assert.equal(child.status, 0);
}
run("npm", [
  "run",
  "build",
  "--",
  "--bundles",
  "app",
  "--features",
  "native-smoke",
  "--config",
  config,
]);
const path = mkdtempSync(join(tmpdir(), "clamday-smoke-"));
try {
  writeFileSync(join(path, ".isolated"), "test");
  for (const env of [{}, { CLAMDAY_SECOND_RUN: "1" }]) {
    run(
      "src-tauri/target/release/bundle/macos/ClamDaySmoke.app/Contents/MacOS/clamday",
      [],
      { CLAMDAY_SMOKE: basename(path), ...env },
      45000,
    );
    console.log("PASS app exited with status 0");
  }
} finally {
  rmSync(path, { recursive: true, force: true });
}
