// Cloudflare Pages build.
// - Uses the hosted Nuvio backend defaults from .env.example (needed for account sign-in).
// - Static hosting has no probe server, and Pages rejects files over 25 MiB,
//   so probing is turned off and the 32 MB ffprobe WASM is removed.
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";

const parse = (text) => {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
    if (m) out.set(m[1], m[2].trim());
  }
  return out;
};

const base = existsSync("local.example.properties")
  ? parse(readFileSync("local.example.properties", "utf8"))
  : new Map();
const defaults = existsSync(".env.example")
  ? parse(readFileSync(".env.example", "utf8"))
  : new Map();
for (const [k, v] of defaults) if (v && !base.get(k)) base.set(k, v);
// Build-time overrides from Cloudflare's environment variables, if any are set.
for (const k of base.keys()) if (process.env[k]) base.set(k, process.env[k]);
base.set("PROBE_MODE", "off");

writeFileSync("local.properties", [...base].map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
execSync("npm run build", { stdio: "inherit" });
rmSync("dist/assets/libs/ffprobe/ffmpeg-core.wasm", { force: true });
// TEMPORARY: public diagnostics page to test the account server from this origin.
{
  const url = base.get("NUVIO_SUPABASE_URL") || "";
  const fb = base.get("NUVIO_SUPABASE_FALLBACK_URL") || "";
  const key = base.get("NUVIO_SUPABASE_ANON_KEY") || "";
  const html = `<!doctype html><meta name="viewport" content="width=device-width"><title>diag</title>
<pre id="o">running...</pre><script>
const cfg=${JSON.stringify({ url, fb, hasKey: !!key })};const key=${JSON.stringify(key)};
const out=[];const log=(s)=>{out.push(s);document.getElementById("o").textContent=out.join("\\n");};
log("config: "+JSON.stringify(cfg));
async function t(base){if(!base)return;
 try{const r=await fetch(base+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({email:"diag-test@example.invalid",password:"not-a-real-password"})});
  const txt=(await r.text()).slice(0,200);log(base+" -> HTTP "+r.status+" "+txt);}catch(e){log(base+" -> FAILED: "+e);}}
(async()=>{await t(cfg.url);await t(cfg.fb);log("done");})();
</script>`;
  writeFileSync("dist/__diag.html", html);
}
console.log("Pages build ready: hosted Nuvio backend, PROBE_MODE=off, ffprobe WASM removed.");
