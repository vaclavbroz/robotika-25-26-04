import { chmodSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(scriptDir, "..");

ensureExecutable(path.join(clientRoot, "node_modules/@esbuild/linux-x64/bin/esbuild"));
ensureExecutable(path.join(clientRoot, "node_modules/esbuild/bin/esbuild"));

const viteBin = path.join(clientRoot, "node_modules/vite/bin/vite.js");
const child = spawn(process.execPath, [viteBin, ...process.argv.slice(2)], {
  cwd: clientRoot,
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

function ensureExecutable(filePath) {
  if (!existsSync(filePath)) {
    return;
  }

  try {
    chmodSync(filePath, 0o755);
  } catch (error) {
    console.warn(`[client] failed to set executable bit on ${path.basename(filePath)}: ${error.message}`);
  }
}
