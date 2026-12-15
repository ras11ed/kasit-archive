import { getContext } from "@netlify/server";
import { createServer } from "node:http";

process.env.AI_RESULTS_DIR = "/tmp/fikr";
process.env.FIKR_HOSTED = "1";
async function load() {
  const { server, trackJobs } = await import("../../worker.ts");
  trackJobs(job => getContext().waitUntil(job));
  return server;
}
let worker: ReturnType<typeof load> | undefined;

// Netlify treats a three-argument handler as a Node/Connect listener.
export default createServer((request, response) => {
  worker ??= load();
  worker.then(server => server.emit("request", request, response)).catch(error => {
    worker = undefined;
    console.error("Worker load failed", error instanceof Error ? error.message : "unknown");
    response.writeHead(503).end("Worker initialization failed");
  });
});
