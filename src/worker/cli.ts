import { terminateSharedOcrWorker } from "../lib/parser";
import { drainQueue } from "../lib/worker";

async function main() {
  const once = process.argv.includes("--once");
  console.log(
    `[resume-worker] Starting durable queue worker (${once ? "one-shot" : "daemon"} mode)...`
  );

  if (once) {
    const res = await drainQueue();
    console.log(`[resume-worker] Processed ${res.processed} task(s).`);
    await terminateSharedOcrWorker();
    return;
  }

  let running = true;
  process.on("SIGINT", () => {
    running = false;
  });
  process.on("SIGTERM", () => {
    running = false;
  });

  while (running) {
    const res = await drainQueue();
    if (res.processed > 0) {
      console.log(`[resume-worker] Processed ${res.processed} task(s).`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  await terminateSharedOcrWorker();
}

main().catch((err) => {
  console.error("[resume-worker] Fatal error:", err);
  process.exit(1);
});
