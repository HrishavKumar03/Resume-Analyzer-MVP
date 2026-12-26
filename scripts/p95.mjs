// Usage: node scripts/p95.mjs <url> [runs]
const [url, runs = "50"] = process.argv.slice(2);
const n = Number(runs);
if (!url || !Number.isInteger(n) || n < 1) {
  console.error("Usage: node scripts/p95.mjs <url> [runs]");
  process.exit(1);
}
const times = [];
let failed = 0;
for (let i = 0; i < n; i++) {
  const start = performance.now();
  try {
    const res = await fetch(url);
    await res.arrayBuffer();
    if (res.ok) times.push(performance.now() - start);
    else failed++;
  } catch {
    failed++;
  }
}
times.sort((a, b) => a - b);
const pct = (p) => (times.length ? times[Math.ceil((p / 100) * times.length) - 1].toFixed(1) + " ms" : "n/a");
console.log({ runs: n, ok: times.length, failed, p50: pct(50), p95: pct(95) });
process.exit(failed ? 1 : 0);
