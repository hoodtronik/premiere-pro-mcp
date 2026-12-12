// hoodtronik fork: "eyes" for Premiere's own windows (Ilyas 2026-12-11 ask).
// PrintWindow capture of the app's top-level windows - the main frame, floating panels and
// OPEN third-party plugin editors (FabFilter, Waves, ...) - with no mouse move and no focus
// change, so a mix pass can read a plugin UI without disturbing the editor. Windows-only,
// local-only: talks to the OS, never to the CEP/UXP bridge. A floating plugin editor can be
// captured only while its window is open on screen.
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const PS_SCRIPT = String.raw`
$ErrorActionPreference = "Stop"
$req = $env:PPEYES_ARGS | ConvertFrom-Json
Add-Type -ReferencedAssemblies System.Drawing @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class PpEyes {
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
  delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lp);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int value);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public class Win { public long Hwnd; public uint Pid; public string Title; public int W; public int H; }
  public static List<Win> List(HashSet<uint> pids) {
    try { SetProcessDpiAwareness(2); } catch {}
    var found = new List<Win>();
    EnumWindows((h, lp) => {
      if (!IsWindowVisible(h)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!pids.Contains(pid)) return true;
      int n = GetWindowTextLength(h);
      var sb = new StringBuilder(n + 1); GetWindowText(h, sb, n + 1);
      RECT r; GetWindowRect(h, out r);
      found.Add(new Win { Hwnd = h.ToInt64(), Pid = pid, Title = sb.ToString(), W = r.R - r.L, H = r.B - r.T });
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static int[] Grab(long hwnd, string path) {
    try { SetProcessDpiAwareness(2); } catch {}
    var h = new IntPtr(hwnd);
    RECT r; if (!GetWindowRect(h, out r)) throw new Exception("GetWindowRect failed");
    int w = r.R - r.L, hh = r.B - r.T;
    if (w <= 0 || hh <= 0) throw new Exception("window has no size (minimized?)");
    using (var bmp = new Bitmap(w, hh))
    using (var g = Graphics.FromImage(bmp)) {
      IntPtr hdc = g.GetHdc();
      bool ok = PrintWindow(h, hdc, 2); // 2 = PW_RENDERFULLCONTENT (GPU-composited panels)
      g.ReleaseHdc(hdc);
      if (!ok) throw new Exception("PrintWindow refused this window");
      bmp.Save(path, ImageFormat.Png);
    }
    return new int[] { w, hh };
  }
}
"@
$pids = New-Object "System.Collections.Generic.HashSet[uint32]"
Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($req.process)) -ErrorAction SilentlyContinue |
  ForEach-Object { [void]$pids.Add([uint32]$_.Id) }
if ($pids.Count -eq 0) { @{ ok = $false; error = "no running process named $($req.process)" } | ConvertTo-Json -Compress; exit 0 }
$wins = [PpEyes]::List($pids) | Where-Object { $_.W -gt 0 -and $_.H -gt 0 }
if ($req.mode -eq "list") {
  @{ ok = $true; windows = @($wins | ForEach-Object { @{ hwnd = $_.Hwnd; title = $_.Title; width = $_.W; height = $_.H } }) } | ConvertTo-Json -Compress -Depth 4
  exit 0
}
$target = $null
if ($req.hwnd) { $target = $wins | Where-Object { $_.Hwnd -eq [long]$req.hwnd } | Select-Object -First 1 }
else {
  $hits = @($wins | Where-Object { $_.Title -and $_.Title.ToLower().Contains($req.title.ToLower()) })
  if ($hits.Count -gt 1) {
    @{ ok = $false; error = "title matches $($hits.Count) windows; pass hwnd"; windows = @($hits | ForEach-Object { @{ hwnd = $_.Hwnd; title = $_.Title } }) } | ConvertTo-Json -Compress -Depth 4; exit 0
  }
  $target = $hits | Select-Object -First 1
}
if (-not $target) { @{ ok = $false; error = "no visible window matched"; windows = @($wins | ForEach-Object { @{ hwnd = $_.Hwnd; title = $_.Title } }) } | ConvertTo-Json -Compress -Depth 4; exit 0 }
$size = [PpEyes]::Grab($target.Hwnd, $req.output_path)
@{ ok = $true; hwnd = $target.Hwnd; title = $target.Title; width = $size[0]; height = $size[1]; output_path = $req.output_path } | ConvertTo-Json -Compress
`;

export type PsRunner = (script: string, argsJson: string, timeoutMs: number) => Promise<string>;

const defaultRunner: PsRunner = (script, argsJson, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
      env: { ...process.env, PPEYES_ARGS: argsJson },
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error(`window capture timed out after ${timeoutMs} ms`)); }, timeoutMs);
    child.stdout.on("data", (d) => { out += String(d); });
    child.stderr.on("data", (d) => { err += String(d); });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`powershell exited ${code}: ${err.slice(0, 400)}`));
      else resolve(out);
    });
  });

function failure(error: unknown) {
  return { success: false as const, error: error instanceof Error ? error.message : String(error) };
}

const PROCESS_NAME = /^[\w .()-]{1,80}\.exe$/i;

export function getWindowEyesTools(runner: PsRunner = defaultRunner) {
  return {
    capture_app_window: {
      description:
        "Capture one of Adobe Premiere Pro's OS windows (the main frame, a floating panel, or an OPEN third-party audio-plugin editor such as FabFilter or Waves) to a PNG via Win32 PrintWindow - no mouse move, no focus change, Premiere keeps playing. Pass list: true first to see the app's visible top-level windows with hwnd, title and size; then capture by title substring (must match exactly one window) or by hwnd. A plugin editor is only capturable while its window is open on screen; a minimized window is refused. Windows-only and local-only: it reads the screen through the OS, never the CEP/UXP bridge, and never changes Premiere. process_name widens it to another running app's windows (e.g. Audition) when the user asks.",
      parameters: {
        type: "object" as const,
        additionalProperties: false,
        properties: {
          list: { type: "boolean", description: "true: return the process's visible top-level windows (hwnd, title, width, height) and capture nothing." },
          title: { type: "string", minLength: 1, maxLength: 255, description: "Case-insensitive substring of the window title to capture. Must match exactly one visible window; on several matches the result lists them so you can pass hwnd." },
          hwnd: { type: "integer", minimum: 1, description: "Exact window handle from a list call; wins over title." },
          output_path: { type: "string", minLength: 5, maxLength: 4096, description: "Absolute .png path to write; its folder must exist. Required unless list is true." },
          process_name: { type: "string", minLength: 5, maxLength: 80, description: "Process image name whose windows to look at (default \"Adobe Premiere Pro.exe\")." },
          timeout_ms: { type: "integer", minimum: 1000, maximum: 60000, description: "Capture timeout in milliseconds (default 20000)." },
        },
      },
      handler: async (args: Record<string, unknown>) => {
        try {
          if (process.platform !== "win32") return failure(new Error("capture_app_window is Windows-only (Win32 PrintWindow)"));
          const list = args.list === true;
          const processName = typeof args.process_name === "string" ? args.process_name : "Adobe Premiere Pro.exe";
          if (!PROCESS_NAME.test(processName)) return failure(new Error("process_name must be a plain image name ending in .exe"));
          const request: Record<string, unknown> = { mode: list ? "list" : "grab", process: processName };
          if (!list) {
            const title = typeof args.title === "string" ? args.title.trim() : "";
            const hwnd = typeof args.hwnd === "number" ? args.hwnd : 0;
            if (!title && !hwnd) return failure(new Error("pass list: true, or a title substring or hwnd to capture"));
            const outputPath = typeof args.output_path === "string" ? args.output_path : "";
            if (!path.isAbsolute(outputPath) || !outputPath.toLowerCase().endsWith(".png")) {
              return failure(new Error("output_path must be an absolute path ending in .png"));
            }
            const parent = path.dirname(outputPath);
            if (!existsSync(parent) || !statSync(parent).isDirectory()) {
              return failure(new Error(`output folder does not exist: ${parent}`));
            }
            request.title = title;
            request.hwnd = hwnd;
            request.output_path = outputPath;
          }
          const timeoutMs = typeof args.timeout_ms === "number" ? args.timeout_ms : 20000;
          const raw = await runner(PS_SCRIPT, JSON.stringify(request), timeoutMs);
          const line = raw.trim().split(/\r?\n/).filter(Boolean).pop() ?? "";
          let parsed: Record<string, unknown>;
          try { parsed = JSON.parse(line) as Record<string, unknown>; }
          catch { return failure(new Error(`capture script returned no JSON: ${raw.slice(0, 300)}`)); }
          if (parsed.ok !== true) {
            return { success: false as const, error: String(parsed.error ?? "capture failed"), data: parsed.windows ? { windows: parsed.windows } : undefined };
          }
          if (!list) {
            const out = String(parsed.output_path ?? "");
            if (!existsSync(out) || statSync(out).size === 0) return failure(new Error("capture reported ok but wrote no PNG"));
          }
          delete parsed.ok;
          return { success: true as const, data: parsed };
        } catch (error) { return failure(error); }
      },
    },
  };
}
