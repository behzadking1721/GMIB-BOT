import { spawnSync } from "node:child_process";

// Preview builds must never expose write-enabled dashboard controls.
// This flag is inlined by Next.js during the build, not read from Worker runtime vars.
const previewEnv = {
  ...process.env,
  NEXT_PUBLIC_GMIB_READ_ONLY_PREVIEW: "true",
};

for (const args of [["build"], ["preview"]]) {
  const result = spawnSync("opennextjs-cloudflare", args, {
    env: previewEnv,
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  if (result.error) {
    console.error("Preview command failed:", result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
