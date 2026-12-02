// Cloudflare Pages build: static hosting has no probe server, and Pages
// rejects files over 25 MiB, so disable probing and drop the ffprobe WASM.
import { copyFileSync, existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";

if (!existsSync("local.properties")) copyFileSync("local.example.properties", "local.properties");
const props = readFileSync("local.properties", "utf8").replace(/^PROBE_MODE=.*\n?/m, "");
writeFileSync("local.properties", props.trimEnd() + "\nPROBE_MODE=off\n");

execSync("npm run build", { stdio: "inherit" });
rmSync("dist/assets/libs/ffprobe/ffmpeg-core.wasm", { force: true });
console.log("Pages build ready: PROBE_MODE=off, ffprobe WASM removed.");
