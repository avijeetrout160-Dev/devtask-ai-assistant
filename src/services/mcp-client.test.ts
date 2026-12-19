import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { resolveTicketMcpLaunch } from "./mcp-client.service.js";

test("ticket MCP launch resolves absolute entrypoint and working directory", async () => {
  const launch = await resolveTicketMcpLaunch();
  assert.equal(path.isAbsolute(launch.tsxCli), true);
  assert.equal(path.isAbsolute(launch.entrypoint), true);
  assert.equal(path.isAbsolute(launch.cwd), true);
  assert.equal(
    launch.entrypoint.replace(/\\/g, "/").endsWith("src/server/ticket-server.ts"),
    true,
  );
});

test("ticket MCP startup source does not use console.log", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) =>
    readFile(path.resolve("src/server/ticket-server.ts"), "utf8"),
  );
  assert.equal(/console\.log/.test(source), false);
  assert.equal(/console\.error/.test(source), true);
});
