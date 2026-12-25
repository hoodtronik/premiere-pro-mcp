import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => vi.fn());
vi.mock("../../src/bridge/file-bridge.js", async (original) => ({ ...(await original<object>()), sendCommand: sent }));
import { getProjectTools } from "../../src/tools/project.js";

const refusal = { success: false, error: "Expected project guard refused: active project differs; nothing was changed.", data: { mutationOutcome: "not_applied" } };
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "save-as-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

it("reports a Save As that wrote its file before the guard answered for the new project", async () => {
  const path = join(dir, "Main.prproj");
  sent.mockImplementation(async () => { writeFileSync(path, "x"); const later = new Date(Date.now() + 1000); utimesSync(path, later, later); return refusal; });
  expect(await getProjectTools({}).save_project_as.handler({ path, overwrite: true })).toMatchObject({ success: true, data: { saved: true, outcome: "committed_unverified" } });
});

it("keeps the refusal when nothing was written or the file is old", async () => {
  const path = join(dir, "Main.prproj");
  sent.mockResolvedValue(refusal);
  expect(await getProjectTools({}).save_project_as.handler({ path })).toMatchObject(refusal);
  writeFileSync(path, "x"); const old = new Date(Date.now() - 60000); utimesSync(path, old, old);
  expect(await getProjectTools({}).save_project_as.handler({ path, overwrite: true })).toMatchObject(refusal);
});
