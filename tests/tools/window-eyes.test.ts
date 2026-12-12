// hoodtronik fork: capture_app_window (window-eyes) contract tests. The PowerShell runner is
// injected so these stay hermetic on every OS; the Win32 path is exercised live on the Windows box.
import { describe, expect, it } from "vitest";
import { getWindowEyesTools, type PsRunner } from "../../src/tools/window-eyes.js";
import os from "node:os";
import path from "node:path";

const isWin = process.platform === "win32";
const tool = (runner?: PsRunner) => getWindowEyesTools(runner).capture_app_window;

describe("capture_app_window", () => {
  it("refuses with neither list nor a target", async () => {
    const result = await tool(async () => "{}").handler({});
    expect(result.success).toBe(isWin ? false : false);
    if (isWin) expect(String((result as { error: string }).error)).toContain("list: true");
  });

  it.runIf(isWin)("refuses a relative or non-png output path", async () => {
    const never: PsRunner = async () => { throw new Error("runner must not be called"); };
    for (const bad of ["shot.png", "C:/tmp/shot.jpg"]) {
      const result = await tool(never).handler({ title: "Premiere", output_path: bad });
      expect(result.success).toBe(false);
      expect(String((result as { error: string }).error)).toContain("output_path");
    }
  });

  it.runIf(isWin)("refuses a missing output folder", async () => {
    const never: PsRunner = async () => { throw new Error("runner must not be called"); };
    const result = await tool(never).handler({
      title: "Premiere",
      output_path: "C:/definitely/not/a/folder/shot.png",
    });
    expect(result.success).toBe(false);
    expect(String((result as { error: string }).error)).toContain("output folder");
  });

  it.runIf(isWin)("refuses a suspicious process name", async () => {
    const never: PsRunner = async () => { throw new Error("runner must not be called"); };
    const result = await tool(never).handler({ list: true, process_name: "x; rm -rf" });
    expect(result.success).toBe(false);
  });

  it.runIf(isWin)("passes a list request through the runner and parses its JSON", async () => {
    let seen: { script: string; args: string } | undefined;
    const runner: PsRunner = async (script, argsJson) => {
      seen = { script, args: argsJson };
      return '{"ok":true,"windows":[{"hwnd":42,"title":"Pro-Q 4","width":800,"height":600}]}';
    };
    const result = await tool(runner).handler({ list: true });
    expect(result.success).toBe(true);
    const data = (result as { data: { windows: Array<{ title: string }> } }).data;
    expect(data.windows[0].title).toBe("Pro-Q 4");
    expect(JSON.parse(seen!.args).mode).toBe("list");
    expect(JSON.parse(seen!.args).process).toBe("Adobe Premiere Pro.exe");
  });

  it.runIf(isWin)("surfaces the candidate windows on an ambiguous title", async () => {
    const runner: PsRunner = async () =>
      '{"ok":false,"error":"title matches 2 windows; pass hwnd","windows":[{"hwnd":1,"title":"A"},{"hwnd":2,"title":"B"}]}';
    const result = await tool(runner).handler({
      title: "a",
      output_path: path.join(os.tmpdir(), "shot.png"),
    });
    expect(result.success).toBe(false);
    expect((result as { data?: { windows: unknown[] } }).data?.windows).toHaveLength(2);
  });

  it.runIf(isWin)("refuses when the capture reports ok but no PNG exists", async () => {
    const runner: PsRunner = async (_s, argsJson) => {
      const out = (JSON.parse(argsJson) as { output_path: string }).output_path;
      return JSON.stringify({ ok: true, hwnd: 7, title: "X", width: 1, height: 1, output_path: out });
    };
    const result = await tool(runner).handler({
      hwnd: 7,
      output_path: path.join(os.tmpdir(), `ppeyes-missing-${Date.now()}.png`),
    });
    expect(result.success).toBe(false);
    expect(String((result as { error: string }).error)).toContain("no PNG");
  });

  it.runIf(!isWin)("refuses off Windows", async () => {
    const result = await tool(async () => "{}").handler({ list: true });
    expect(result.success).toBe(false);
    expect(String((result as { error: string }).error)).toContain("Windows-only");
  });
});
