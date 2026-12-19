// Kovrelon Studio — Computer Use helper for Windows.
// Compiled at runtime by Windows PowerShell 5.1 (Add-Type) and driven by the
// local Kovrelon server over stdin/stdout (one JSON object per line).
//
// Rules this helper enforces on its own, whatever it is asked:
//  * it captures ONE window (PrintWindow on that handle), never the desktop;
//  * windows that set a display affinity (protected content) are not captured;
//  * password fields (UIA IsPassword) are blacked out in the image and their
//    value is never read; typing into them is refused;
//  * before any input it brings the approved window to the front and refuses
//    to act if another window is in front;
//  * it runs with the user's normal rights and does not elevate.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

namespace NexusCu
{
    public static class Native
    {
        public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
        [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint affinity);
        [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
        [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
        [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
        [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);

        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
        [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }

        public const uint GW_OWNER = 4, GA_ROOT = 2, GA_ROOTOWNER = 3, PW_RENDERFULLCONTENT = 2;
        public const int GWL_EXSTYLE = -20, WS_EX_TOOLWINDOW = 0x80, DWMWA_CLOAKED = 14, SW_RESTORE = 9, SW_SHOW = 5;
    }

    public static class Host
    {
        static readonly JavaScriptSerializer Js = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        // Elements of the last snapshot, per window: actions refer to them by index.
        static readonly Dictionary<long, List<AutomationElement>> Cache = new Dictionary<long, List<AutomationElement>>();
        static readonly Dictionary<long, double> ImageScale = new Dictionary<long, double>();

        public static void Run()
        {
            try { if (!Native.SetProcessDpiAwarenessContext(new IntPtr(-4))) Native.SetProcessDPIAware(); }
            catch { Native.SetProcessDPIAware(); }
            var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
            var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            stdout.WriteLine(Js.Serialize(new Dictionary<string, object> { { "ready", true } }));
            string line;
            while ((line = stdin.ReadLine()) != null)
            {
                object id = null;
                try
                {
                    var req = Js.Deserialize<Dictionary<string, object>>(line);
                    id = req.ContainsKey("id") ? req["id"] : null;
                    var result = Handle(req);
                    stdout.WriteLine(Js.Serialize(new Dictionary<string, object> { { "id", id }, { "ok", true }, { "result", result } }));
                }
                catch (Exception e)
                {
                    stdout.WriteLine(Js.Serialize(new Dictionary<string, object> { { "id", id }, { "ok", false }, { "error", e.Message } }));
                }
            }
        }

        static object Handle(Dictionary<string, object> req)
        {
            string cmd = (string)req["cmd"];
            if (cmd == "windows") return Windows();
            if (cmd == "apps") return Apps();
            if (cmd == "launch") return Launch(ToStr(req, "kind"), ToStr(req, "target"));
            if (cmd == "screens") return Screens();
            if (cmd == "pointer") return Pointer();
            if (cmd == "screen") return ScreenShot(ToInt(req, "index", 0), ToInt(req, "maxSide", 1280), ToStr(req, "format") == "jpeg", Math.Max(30, Math.Min(95, ToInt(req, "quality", 70))));
            IntPtr h = new IntPtr(long.Parse((string)req["hwnd"]));
            if (cmd == "alive") return Native.IsWindow(h);
            if (!Native.IsWindow(h)) throw new Exception("Окно закрыто");
            if (cmd == "snapshot") return Snapshot(h, ToInt(req, "maxSide", 1280), ToBool(req, "image", true), ToStr(req, "format") == "jpeg", Math.Max(30, Math.Min(95, ToInt(req, "quality", 70))));
            if (cmd == "act") return Act(h, (Dictionary<string, object>)req["action"]);
            throw new Exception("Неизвестная команда " + cmd);
        }


        // ---------- 0.9: applications, Steam games, launching, monitors ----------

        static string[] StartMenuRoots()
        {
            return new[] { Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu), Environment.GetFolderPath(Environment.SpecialFolder.StartMenu) };
        }

        /// <summary>
        /// Directory.GetFiles(..., AllDirectories) throws UnauthorizedAccessException on the localized
        /// «Программы» junction and then returns nothing — including Steam.lnk. Walk each directory
        /// and skip the one that denies access or is a reparse point (do not follow it onto a disk).
        /// </summary>
        static List<string> EnumerateLnks(string root)
        {
            var found = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var stack = new Stack<string>();
            stack.Push(root);
            int guard = 0;
            while (stack.Count > 0 && guard < 4000 && found.Count < 2000)
            {
                guard++;
                string dir = stack.Pop();
                string full;
                try { full = Path.GetFullPath(dir); } catch { continue; }
                if (!seen.Add(full)) continue;
                string[] files = null;
                try { files = Directory.GetFiles(full, "*.lnk"); } catch { files = null; }
                if (files != null) foreach (var f in files) found.Add(f);
                string[] subs = null;
                try { subs = Directory.GetDirectories(full); } catch { subs = null; }
                if (subs == null) continue;
                foreach (var s in subs)
                {
                    try { if ((File.GetAttributes(s) & FileAttributes.ReparsePoint) != 0) continue; }
                    catch { continue; }
                    stack.Push(s);
                }
            }
            return found;
        }

        static bool AllowedDrive(string path)
        {
            try
            {
                string root = Path.GetPathRoot(Path.GetFullPath(path));
                if (string.IsNullOrEmpty(root) || root.Length < 2) return false;
                char d = char.ToUpperInvariant(root[0]);
                return d == 'C' || d == 'D' || d == 'E';
            }
            catch { return false; }
        }

        static bool BadExeName(string path)
        {
            string n = Path.GetFileName(path ?? "").ToLowerInvariant();
            if (n.Length == 0 || !n.EndsWith(".exe")) return true;
            return n.Contains("uninstall") || n.Contains("unins") || n.Contains("удал") || n.Contains("видал");
        }

        static void AddApp(List<object> list, HashSet<string> seen, string kind, string name, string path, string source, string process, string hwnd)
        {
            if (list.Count >= 450 || string.IsNullOrEmpty(name) || string.IsNullOrEmpty(path)) return;
            string key = kind + "|" + source + "|" + path;
            if (!seen.Add(key)) return;
            var d = new Dictionary<string, object> { { "kind", kind }, { "name", name }, { "path", path }, { "source", source } };
            if (!string.IsNullOrEmpty(process)) d["process"] = process;
            if (!string.IsNullOrEmpty(hwnd)) d["hwnd"] = hwnd;
            list.Add(d);
        }

        static string RegString(Microsoft.Win32.RegistryKey root, string sub, string name)
        {
            try
            {
                using (var k = root.OpenSubKey(sub))
                {
                    if (k == null) return null;
                    return k.GetValue(name) as string;
                }
            }
            catch { return null; }
        }

        /// <summary>Steam.exe from SteamPath, SteamExe or InstallPath. Not a game id and not a single hardcoded folder.</summary>
        static List<string> SteamClientExes()
        {
            var list = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var roots = new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine };
            var subs = new[] { @"Software\Valve\Steam", @"SOFTWARE\WOW6432Node\Valve\Steam", @"SOFTWARE\Valve\Steam" };
            var names = new[] { "SteamExe", "SteamPath", "InstallPath" };
            foreach (var root in roots)
            {
                foreach (var sub in subs)
                {
                    try
                    {
                        using (var k = root.OpenSubKey(sub))
                        {
                            if (k == null) continue;
                            foreach (var name in names)
                            {
                                string raw = k.GetValue(name) as string;
                                if (string.IsNullOrEmpty(raw)) continue;
                                raw = raw.Replace('/', '\\').Trim().Trim('"');
                                string exe = raw.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? raw : Path.Combine(raw, "steam.exe");
                                try { exe = Path.GetFullPath(exe); } catch { continue; }
                                if (!AllowedDrive(exe) || BadExeName(exe) || !File.Exists(exe)) continue;
                                if (seen.Add(exe)) list.Add(exe);
                            }
                        }
                    }
                    catch { }
                }
            }
            return list;
        }

        static object Wsh;

        static string ShortcutTarget(string lnk)
        {
            try
            {
                if (Wsh == null)
                {
                    Type t = Type.GetTypeFromProgID("WScript.Shell");
                    if (t == null) return null;
                    Wsh = Activator.CreateInstance(t);
                }
                object sc = Wsh.GetType().InvokeMember("CreateShortcut", BindingFlags.InvokeMethod | BindingFlags.Public | BindingFlags.Instance, null, Wsh, new object[] { lnk });
                object target = sc.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty | BindingFlags.Public | BindingFlags.Instance, null, sc, null);
                return target as string;
            }
            catch { return null; }
        }

        static void AddExe(List<object> list, HashSet<string> seen, string kind, string name, string exe, string source, string process)
        {
            if (string.IsNullOrEmpty(exe)) return;
            try { exe = Path.GetFullPath(exe.Trim().Trim('"')); } catch { return; }
            if (!AllowedDrive(exe) || BadExeName(exe) || !File.Exists(exe)) return;
            if (string.IsNullOrEmpty(name)) name = Path.GetFileNameWithoutExtension(exe);
            if (string.IsNullOrEmpty(process)) process = Path.GetFileName(exe);
            AddApp(list, seen, kind, name, exe, source, process, null);
        }

        static void AddAppPaths(List<object> list, HashSet<string> seen)
        {
            var roots = new[] { Microsoft.Win32.Registry.LocalMachine, Microsoft.Win32.Registry.CurrentUser };
            var subs = new[] { @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths", @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths" };
            int n = 0;
            foreach (var root in roots)
            {
                foreach (var sub in subs)
                {
                    try
                    {
                        using (var k = root.OpenSubKey(sub))
                        {
                            if (k == null) continue;
                            foreach (var name in k.GetSubKeyNames())
                            {
                                if (++n > 250) return;
                                using (var sk = k.OpenSubKey(name))
                                {
                                    if (sk == null) continue;
                                    string exe = sk.GetValue("") as string;
                                    if (string.IsNullOrEmpty(exe)) exe = sk.GetValue(null) as string;
                                    AddExe(list, seen, "exe", Path.GetFileNameWithoutExtension(name), exe, "app-paths", name);
                                }
                            }
                        }
                    }
                    catch { }
                }
            }
        }

        static string IconExe(string icon)
        {
            if (string.IsNullOrEmpty(icon)) return null;
            string s = icon.Trim().Trim('"');
            int i = s.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
            if (i < 0) return null;
            return s.Substring(0, i + 4).Trim('"');
        }

        static void AddUninstall(List<object> list, HashSet<string> seen)
        {
            var roots = new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine };
            var subs = new[] {
                @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
            };
            int n = 0;
            foreach (var root in roots)
            {
                foreach (var sub in subs)
                {
                    try
                    {
                        using (var k = root.OpenSubKey(sub))
                        {
                            if (k == null) continue;
                            foreach (var name in k.GetSubKeyNames())
                            {
                                if (++n > 300) return;
                                using (var sk = k.OpenSubKey(name))
                                {
                                    if (sk == null) continue;
                                    string display = sk.GetValue("DisplayName") as string;
                                    if (string.IsNullOrEmpty(display)) continue;
                                    string low = display.ToLowerInvariant();
                                    if (low.Contains("uninstall") || low.Contains("удал") || low.Contains("видал")) continue;
                                    string exe = IconExe(sk.GetValue("DisplayIcon") as string);
                                    AddExe(list, seen, "exe", display, exe, "uninstall", null);
                                    if (low == "steam" || low.StartsWith("steam "))
                                    {
                                        string loc = sk.GetValue("InstallLocation") as string;
                                        if (!string.IsNullOrEmpty(loc)) AddExe(list, seen, "exe", "Steam", Path.Combine(loc.Replace('/', '\\'), "steam.exe"), "uninstall", "steam.exe");
                                    }
                                }
                            }
                        }
                    }
                    catch { }
                }
            }
        }

        static void AddRunning(List<object> list, HashSet<string> seen)
        {
            var best = new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
            uint self = (uint)Process.GetCurrentProcess().Id;
            Native.EnumWindows((h, l) =>
            {
                try
                {
                    if (!Native.IsWindowVisible(h) || Native.GetWindow(h, Native.GW_OWNER) != IntPtr.Zero) return true;
                    if ((Native.GetWindowLong(h, Native.GWL_EXSTYLE) & Native.WS_EX_TOOLWINDOW) != 0) return true;
                    int cloaked;
                    if (Native.DwmGetWindowAttribute(h, Native.DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
                    string title = Title(h);
                    if (title.Length == 0 || title == "Kovrelon Computer Use") return true;
                    uint pid;
                    string proc = ProcName(h, out pid);
                    if (pid == self || proc == "?") return true;
                    bool mini = Native.IsIconic(h);
                    string exe = null;
                    try { exe = Process.GetProcessById((int)pid).MainModule.FileName; } catch { exe = null; }
                    string key = proc.ToLowerInvariant();
                    if (!best.ContainsKey(key) || (best[key][3] == "1" && !mini))
                        best[key] = new[] { h.ToInt64().ToString(), title, exe ?? "", mini ? "1" : "0", proc };
                }
                catch { }
                return true;
            }, IntPtr.Zero);
            foreach (var kv in best)
            {
                string[] v = kv.Value;
                string proc = v[4];
                string name = Path.GetFileNameWithoutExtension(proc);
                if (proc.Equals("steam.exe", StringComparison.OrdinalIgnoreCase) || proc.Equals("steamwebhelper.exe", StringComparison.OrdinalIgnoreCase)) name = "Steam";
                string path = v[2];
                bool helper = proc.Equals("steamwebhelper.exe", StringComparison.OrdinalIgnoreCase);
                if (helper || string.IsNullOrEmpty(path) || BadExeName(path) || !AllowedDrive(path)) path = v[0];
                AddApp(list, seen, "running", name, path, "running", proc, v[0]);
            }
            try
            {
                Process[] ps = Process.GetProcessesByName("steam");
                if (ps != null && ps.Length > 0)
                {
                    string exe = null;
                    try { exe = ps[0].MainModule.FileName; } catch { exe = null; }
                    if (string.IsNullOrEmpty(exe) || !File.Exists(exe))
                    {
                        var known = SteamClientExes();
                        if (known.Count > 0) exe = known[0];
                    }
                    AddExe(list, seen, "exe", "Steam", exe, "running", "steam.exe");
                }
            }
            catch { }
        }

        /// Start-menu shortcuts, the Steam client, install registry and programs that already have a window.
        static List<object> Apps()
        {
            var list = new List<object>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var root in StartMenuRoots())
            {
                if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
                foreach (var f in EnumerateLnks(root))
                {
                    string name = Path.GetFileNameWithoutExtension(f);
                    string low = name.ToLowerInvariant();
                    if (low.Contains("uninstall") || low.Contains("удал") || low.Contains("видал")) continue;
                    AddApp(list, seen, "app", name, f, "start-menu", null, null);
                    if (low.Contains("steam") || f.IndexOf("\\Steam\\", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        string target = ShortcutTarget(f);
                        if (!string.IsNullOrEmpty(target)) AddExe(list, seen, "exe", "Steam", target, "shortcut", "steam.exe");
                    }
                }
            }
            foreach (var g in SteamGames()) list.Add(g);
            foreach (var exe in SteamClientExes()) AddExe(list, seen, "exe", "Steam", exe, "steam-client", "steam.exe");
            AddRunning(list, seen);
            AddAppPaths(list, seen);
            AddUninstall(list, seen);
            return list;
        }

        static List<object> SteamGames()
        {
            var games = new List<object>();
            string steam = null;
            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam"))
                    if (k != null) steam = k.GetValue("SteamPath") as string;
            }
            catch { }
            if (string.IsNullOrEmpty(steam)) return games;
            steam = steam.Replace('/', '\\');
            var libs = new List<string> { Path.Combine(steam, "steamapps") };
            try
            {
                string vdf = Path.Combine(steam, "steamapps", "libraryfolders.vdf");
                if (File.Exists(vdf))
                    foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(File.ReadAllText(vdf), "\"path\"\\s+\"([^\"]+)\""))
                        libs.Add(Path.Combine(m.Groups[1].Value.Replace("\\\\", "\\"), "steamapps"));
            }
            catch { }
            var seen = new HashSet<string>();
            foreach (var lib in libs)
            {
                if (!Directory.Exists(lib)) continue;
                string[] mans;
                try { mans = Directory.GetFiles(lib, "appmanifest_*.acf"); } catch { continue; }
                foreach (var f in mans)
                {
                    try
                    {
                        string t = File.ReadAllText(f);
                        var id = System.Text.RegularExpressions.Regex.Match(t, "\"appid\"\\s+\"(\\d+)\"");
                        var nm = System.Text.RegularExpressions.Regex.Match(t, "\"name\"\\s+\"([^\"]+)\"");
                        if (!id.Success || !nm.Success || !seen.Add(id.Groups[1].Value)) continue;
                        string name = nm.Groups[1].Value;
                        // Steam runtimes and redistributables are not games.
                        if (name.StartsWith("Steamworks") || name.StartsWith("Proton") || name.StartsWith("Steam Linux Runtime")) continue;
                        games.Add(new Dictionary<string, object> { { "kind", "steam" }, { "name", name }, { "path", id.Groups[1].Value }, { "source", "steam-game" } });
                    }
                    catch { }
                }
            }
            return games;
        }

        static bool SamePath(string a, string b)
        {
            try { return string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase); }
            catch { return false; }
        }

        static bool AppPathHas(string full)
        {
            var roots = new[] { Microsoft.Win32.Registry.LocalMachine, Microsoft.Win32.Registry.CurrentUser };
            var subs = new[] { @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths", @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths" };
            string file = Path.GetFileName(full);
            foreach (var root in roots)
            {
                foreach (var sub in subs)
                {
                    string exe = RegString(root, sub + "\\" + file, "");
                    if (string.IsNullOrEmpty(exe)) exe = RegString(root, sub + "\\" + file, null);
                    if (!string.IsNullOrEmpty(exe) && SamePath(exe.Trim('"'), full)) return true;
                }
            }
            return false;
        }

        static bool UninstallHas(string full)
        {
            var roots = new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine };
            var subs = new[] { @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall", @"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall" };
            foreach (var root in roots)
            {
                foreach (var sub in subs)
                {
                    try
                    {
                        using (var k = root.OpenSubKey(sub))
                        {
                            if (k == null) continue;
                            foreach (var name in k.GetSubKeyNames())
                            {
                                using (var sk = k.OpenSubKey(name))
                                {
                                    if (sk == null) continue;
                                    string exe = IconExe(sk.GetValue("DisplayIcon") as string);
                                    if (!string.IsNullOrEmpty(exe) && !BadExeName(exe) && SamePath(exe, full)) return true;
                                }
                            }
                        }
                    }
                    catch { }
                }
            }
            return false;
        }

        static bool RunningHas(string full)
        {
            string name = Path.GetFileNameWithoutExtension(full);
            try
            {
                foreach (var p in Process.GetProcessesByName(name))
                {
                    try { if (SamePath(p.MainModule.FileName, full)) return true; } catch { }
                }
            }
            catch { }
            if (name.Equals("steam", StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    if (Process.GetProcessesByName("steam").Length > 0)
                        foreach (var e in SteamClientExes()) if (SamePath(e, full)) return true;
                }
                catch { }
            }
            return false;
        }

        static bool ShortcutPointsAt(string full)
        {
            int n = 0;
            foreach (var root in StartMenuRoots())
            {
                if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
                foreach (var f in EnumerateLnks(root))
                {
                    if (++n > 400) return false;
                    string low = Path.GetFileName(f).ToLowerInvariant();
                    if (!low.Contains(Path.GetFileNameWithoutExtension(full).ToLowerInvariant()) && f.IndexOf("\\Steam\\", StringComparison.OrdinalIgnoreCase) < 0) continue;
                    string t = ShortcutTarget(f);
                    if (!string.IsNullOrEmpty(t) && SamePath(t, full)) return true;
                }
            }
            return false;
        }

        /// <summary>Exe on C:, D: or E: that this helper can trace to a shortcut, the registry, Steam or a running process.</summary>
        static bool IsApprovedExe(string full)
        {
            if (!AllowedDrive(full) || BadExeName(full) || !File.Exists(full)) return false;
            foreach (var e in SteamClientExes()) if (SamePath(e, full)) return true;
            if (AppPathHas(full) || UninstallHas(full) || RunningHas(full) || ShortcutPointsAt(full)) return true;
            return false;
        }

        static bool IsFocusableWindow(IntPtr h)
        {
            if (h == IntPtr.Zero || !Native.IsWindow(h) || !Native.IsWindowVisible(h)) return false;
            if ((Native.GetWindowLong(h, Native.GWL_EXSTYLE) & Native.WS_EX_TOOLWINDOW) != 0) return false;
            string title = Title(h);
            if (title.Length == 0 || title == "Kovrelon Computer Use") return false;
            uint pid;
            Native.GetWindowThreadProcessId(h, out pid);
            if (pid == (uint)Process.GetCurrentProcess().Id) return false;
            return true;
        }

        static IntPtr WindowForProcessFile(string exeFile)
        {
            string want = Path.GetFileName(exeFile);
            IntPtr found = IntPtr.Zero;
            Native.EnumWindows((h, l) =>
            {
                try
                {
                    if (!IsFocusableWindow(h)) return true;
                    uint pid;
                    string proc = ProcName(h, out pid);
                    bool steamUi = want.Equals("steam.exe", StringComparison.OrdinalIgnoreCase) && proc.Equals("steamwebhelper.exe", StringComparison.OrdinalIgnoreCase);
                    if (!proc.Equals(want, StringComparison.OrdinalIgnoreCase) && !steamUi) return true;
                    found = h;
                    if (!Native.IsIconic(h)) return false;
                }
                catch { }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        static Dictionary<string, object> ResultFocus(IntPtr h, string detail)
        {
            uint pid;
            ProcName(h, out pid);
            return new Dictionary<string, object> { { "ok", true }, { "detail", detail }, { "focused", true }, { "hwnd", h.ToInt64().ToString() }, { "title", Title(h) }, { "pid", (int)pid } };
        }

        /// <summary>
        /// Starts one of: a Start-menu shortcut, an http(s) URL, a Steam game, a Settings page,
        /// an exe this helper discovered on C/D/E, or focuses a window that is already open.
        /// </summary>
        static Dictionary<string, object> Launch(string kind, string target)
        {
            if (string.IsNullOrEmpty(target)) throw new Exception("Пустая цель запуска");
            if (kind == "focus")
            {
                long id;
                if (!long.TryParse(target, out id)) throw new Exception("Неверный идентификатор окна");
                IntPtr h = new IntPtr(id);
                if (!IsFocusableWindow(h)) throw new Exception("Окно не найдено или его нельзя показать");
                Front(h);
                return ResultFocus(h, "Окно на переднем плане");
            }
            if (kind == "exe")
            {
                string full;
                try { full = Path.GetFullPath(target); } catch { throw new Exception("Неверный путь"); }
                if (!IsApprovedExe(full)) throw new Exception("Этот exe не из ярлыка меню «Пуск», реестра (SteamPath, App Paths, удаление) или запущенного процесса");
                IntPtr existing = WindowForProcessFile(full);
                if (existing != IntPtr.Zero)
                {
                    Front(existing);
                    return ResultFocus(existing, "Уже запущено, окно на переднем плане: " + full);
                }
                var started = Process.Start(new ProcessStartInfo(full) { UseShellExecute = true });
                return new Dictionary<string, object> { { "ok", true }, { "detail", "Запущено: " + full }, { "pid", started != null ? (object)started.Id : 0 } };
            }
            string what;
            if (kind == "url")
            {
                Uri u;
                if (!Uri.TryCreate(target, UriKind.Absolute, out u) || (u.Scheme != "https" && u.Scheme != "http")) throw new Exception("Разрешены только адреса http(s)");
                what = u.AbsoluteUri;
            }
            else if (kind == "steam")
            {
                int id;
                if (!int.TryParse(target, out id) || id <= 0) throw new Exception("Неверный номер игры Steam");
                what = "steam://rungameid/" + id;
            }
            else if (kind == "settings")
            {
                if (!System.Text.RegularExpressions.Regex.IsMatch(target, "^ms-settings:[a-z0-9-]*$")) throw new Exception("Неверная страница параметров Windows");
                what = target;
            }
            else if (kind == "app")
            {
                string full = Path.GetFullPath(target);
                bool inside = false;
                foreach (var r in StartMenuRoots()) if (!string.IsNullOrEmpty(r) && full.StartsWith(Path.GetFullPath(r) + "\\", StringComparison.OrdinalIgnoreCase)) inside = true;
                if (!inside || !full.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase) || !File.Exists(full)) throw new Exception("Запускать можно только ярлыки из меню «Пуск»");
                what = full;
            }
            else throw new Exception("Неизвестный вид запуска " + kind);
            var p = Process.Start(new ProcessStartInfo(what) { UseShellExecute = true });
            return new Dictionary<string, object> { { "ok", true }, { "detail", "Запущено: " + what }, { "pid", p != null ? (object)p.Id : 0 } };
        }

        static List<object> Screens()
        {
            var list = new List<object>();
            var all = System.Windows.Forms.Screen.AllScreens;
            for (int i = 0; i < all.Length; i++)
            {
                var b = all[i].Bounds;
                list.Add(new Dictionary<string, object> { { "index", i }, { "name", all[i].DeviceName }, { "primary", all[i].Primary }, { "x", b.Left }, { "y", b.Top }, { "width", b.Width }, { "height", b.Height } });
            }
            return list;
        }

        /// Whole-monitor capture (view only). Windows that asked not to be captured come out black.
        static Dictionary<string, object> ScreenShot(int index, int maxSide, bool jpeg, int quality)
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var all = System.Windows.Forms.Screen.AllScreens;
            if (index < 0 || index >= all.Length) throw new Exception("Нет монитора " + index);
            var b = all[index].Bounds;
            var res = new Dictionary<string, object> { { "hwnd", "screen:" + index }, { "title", "Монитор " + (index + 1) + " (" + b.Width + "×" + b.Height + ")" }, { "process", "" }, { "width", b.Width }, { "height", b.Height }, { "protected", false }, { "elements", new List<object>() }, { "maskedRects", 0 } };
            using (var bmp = new Bitmap(b.Width, b.Height, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(b.Left, b.Top, 0, 0, b.Size);
                double scale = Math.Min(1.0, (double)maxSide / Math.Max(b.Width, b.Height));
                int iw = Math.Max(1, (int)(b.Width * scale)), ih = Math.Max(1, (int)(b.Height * scale));
                using (var outBmp = new Bitmap(iw, ih))
                {
                    using (var g2 = Graphics.FromImage(outBmp))
                    {
                        g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g2.DrawImage(bmp, 0, 0, iw, ih);
                    }
                    using (var ms = new MemoryStream())
                    {
                        ImageCodecInfo codec = null;
                        if (jpeg) foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") codec = c;
                        if (codec != null)
                        {
                            using (var ep = new EncoderParameters(1))
                            {
                                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                                outBmp.Save(ms, codec, ep);
                            }
                            res["mime"] = "image/jpeg";
                        }
                        else { outBmp.Save(ms, ImageFormat.Png); res["mime"] = "image/png"; }
                        res["png"] = Convert.ToBase64String(ms.ToArray());
                    }
                }
                res["imageWidth"] = iw;
                res["imageHeight"] = ih;
            }
            res["captureMs"] = sw.ElapsedMilliseconds;
            return res;
        }

        static int ToInt(Dictionary<string, object> d, string k, int def) { return d.ContainsKey(k) && d[k] != null ? Convert.ToInt32(d[k]) : def; }
        static bool ToBool(Dictionary<string, object> d, string k, bool def) { return d.ContainsKey(k) && d[k] != null ? Convert.ToBoolean(d[k]) : def; }
        static string ToStr(Dictionary<string, object> d, string k) { return d.ContainsKey(k) && d[k] != null ? Convert.ToString(d[k]) : null; }

        static string ProcName(IntPtr h, out uint pid)
        {
            Native.GetWindowThreadProcessId(h, out pid);
            try { return Process.GetProcessById((int)pid).ProcessName + ".exe"; } catch { return "?"; }
        }
        static string Title(IntPtr h)
        {
            int n = Native.GetWindowTextLength(h);
            var sb = new StringBuilder(n + 1);
            Native.GetWindowText(h, sb, sb.Capacity);
            return sb.ToString();
        }
        static bool IsProtected(IntPtr h)
        {
            uint a;
            return Native.GetWindowDisplayAffinity(h, out a) && a != 0;
        }

        static List<object> Windows()
        {
            var list = new List<object>();
            uint self = (uint)Process.GetCurrentProcess().Id;
            Native.EnumWindows((h, l) =>
            {
                if (!Native.IsWindowVisible(h) || Native.GetWindow(h, Native.GW_OWNER) != IntPtr.Zero) return true;
                if ((Native.GetWindowLong(h, Native.GWL_EXSTYLE) & Native.WS_EX_TOOLWINDOW) != 0) return true;
                int cloaked;
                if (Native.DwmGetWindowAttribute(h, Native.DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
                string title = Title(h);
                if (title.Length == 0 || title == "Kovrelon Computer Use") return true;
                uint pid;
                string proc = ProcName(h, out pid);
                if (pid == self) return true;
                list.Add(new Dictionary<string, object> { { "hwnd", h.ToInt64().ToString() }, { "title", title }, { "pid", (int)pid }, { "process", proc }, { "protected", IsProtected(h) }, { "minimized", Native.IsIconic(h) } });
                return true;
            }, IntPtr.Zero);
            return list;
        }

        static Native.RECT Rect(IntPtr h)
        {
            Native.RECT r;
            if (!Native.GetWindowRect(h, out r)) throw new Exception("Не удалось получить размер окна");
            return r;
        }

        static string Role(AutomationElement e)
        {
            string p = e.Current.ControlType.ProgrammaticName;
            return p.StartsWith("ControlType.") ? p.Substring(12) : p;
        }

        static Dictionary<string, object> Snapshot(IntPtr h, int maxSide, bool image, bool jpeg, int quality)
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            uint pid;
            string proc = ProcName(h, out pid);
            bool prot = IsProtected(h);
            var r = Rect(h);
            int w = Math.Max(1, r.Right - r.Left), ht = Math.Max(1, r.Bottom - r.Top);
            var els = new List<object>();
            var cache = new List<AutomationElement>();
            var masks = new List<Rectangle>();
            if (!prot)
            {
                var root = AutomationElement.FromHandle(h);
                Walk(root, TreeWalker.ControlViewWalker, 0, r, els, cache, masks);
            }
            Cache[h.ToInt64()] = cache;
            int dpi = 96;
            try { uint d = Native.GetDpiForWindow(h); if (d >= 96) dpi = (int)d; } catch { dpi = 96; }
            var res = new Dictionary<string, object> { { "hwnd", h.ToInt64().ToString() }, { "title", Title(h) }, { "process", proc }, { "width", w }, { "height", ht }, { "screenX", r.Left }, { "screenY", r.Top }, { "dpi", dpi }, { "protected", prot }, { "elements", els }, { "maskedRects", masks.Count } };
            if (image && !prot && !Native.IsIconic(h))
            {
                using (var bmp = new Bitmap(w, ht, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(bmp))
                    {
                        IntPtr hdc = g.GetHdc();
                        bool ok = Native.PrintWindow(h, hdc, Native.PW_RENDERFULLCONTENT);
                        g.ReleaseHdc(hdc);
                        if (!ok) throw new Exception("PrintWindow не смог снять окно");
                        foreach (var m in masks) g.FillRectangle(Brushes.Black, m);
                    }
                    double scale = Math.Min(1.0, (double)maxSide / Math.Max(w, ht));
                    int iw = Math.Max(1, (int)(w * scale)), ih = Math.Max(1, (int)(ht * scale));
                    ImageScale[h.ToInt64()] = scale;
                    using (var outBmp = new Bitmap(iw, ih))
                    {
                        using (var g2 = Graphics.FromImage(outBmp))
                        {
                            g2.InterpolationMode = InterpolationMode.HighQualityBicubic;
                            g2.DrawImage(bmp, 0, 0, iw, ih);
                        }
                        using (var ms = new MemoryStream())
                        {
                            // 0.9: JPEG is several times smaller than PNG for screenshots (less context and RAM for the model).
                            ImageCodecInfo codec = null;
                            if (jpeg) foreach (var c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") codec = c;
                            if (codec != null)
                            {
                                using (var ep = new EncoderParameters(1))
                                {
                                    ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                                    outBmp.Save(ms, codec, ep);
                                }
                                res["mime"] = "image/jpeg";
                            }
                            else
                            {
                                outBmp.Save(ms, ImageFormat.Png);
                                res["mime"] = "image/png";
                            }
                            res["png"] = Convert.ToBase64String(ms.ToArray());
                        }
                    }
                    res["imageWidth"] = iw;
                    res["imageHeight"] = ih;
                }
            }
            res["pid"] = (long)pid;
            res["captureMs"] = sw.ElapsedMilliseconds;
            return res;
        }

        static void Walk(AutomationElement e, TreeWalker tw, int depth, Native.RECT wr, List<object> els, List<AutomationElement> cache, List<Rectangle> masks)
        {
            if (depth > 14 || cache.Count >= 400) return;
            AutomationElement c;
            try { c = tw.GetFirstChild(e); } catch { return; }
            while (c != null && cache.Count < 400)
            {
                try
                {
                    var cur = c.Current;
                    var b = cur.BoundingRectangle;
                    bool pw = cur.IsPassword;
                    if (!b.IsEmpty && b.Width > 0 && b.Height > 0 && !cur.IsOffscreen)
                    {
                        var rel = new Rectangle((int)b.X - wr.Left, (int)b.Y - wr.Top, (int)b.Width, (int)b.Height);
                        if (pw) masks.Add(rel);
                        var pats = new List<string>();
                        object pat;
                        if (c.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) pats.Add("invoke");
                        if (c.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) pats.Add("toggle");
                        if (c.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) pats.Add("select");
                        if (c.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat)) pats.Add("expand");
                        if (c.TryGetCurrentPattern(ScrollPattern.Pattern, out pat)) pats.Add("scroll");
                        string value = null;
                        if (c.TryGetCurrentPattern(ValuePattern.Pattern, out pat))
                        {
                            pats.Add("value");
                            if (pw) value = "••••";
                            else { value = ((ValuePattern)pat).Current.Value ?? ""; if (value.Length > 200) value = value.Substring(0, 200) + "…"; }
                        }
                        string name = cur.Name ?? "";
                        if (name.Length > 120) name = name.Substring(0, 120) + "…";
                        var d = new Dictionary<string, object> { { "id", cache.Count }, { "role", Role(c) }, { "name", name }, { "password", pw }, { "enabled", cur.IsEnabled }, { "rect", new[] { rel.X, rel.Y, rel.Width, rel.Height } }, { "patterns", pats }, { "depth", depth } };
                        if (value != null) d["value"] = value;
                        els.Add(d);
                        cache.Add(c);
                    }
                    Walk(c, tw, depth + 1, wr, els, cache, masks);
                }
                catch (ElementNotAvailableException) { }
                try { c = tw.GetNextSibling(c); } catch { c = null; }
            }
        }

        static bool SameForeground(IntPtr h, IntPtr fg)
        {
            if (fg == IntPtr.Zero || h == IntPtr.Zero) return false;
            if (fg == h) return true;
            if (Native.GetAncestor(fg, Native.GA_ROOT) == Native.GetAncestor(h, Native.GA_ROOT)) return true;
            return Native.GetAncestor(fg, Native.GA_ROOTOWNER) == Native.GetAncestor(h, Native.GA_ROOTOWNER);
        }

        /// <summary>
        /// The helper is a background process, so a plain SetForegroundWindow is refused while Kovrelon
        /// (or another app) is in front. Attach to the foreground thread, then accept Chrome's real
        /// top-level window even when the focused HWND is a child of the approved window.
        /// </summary>
        static void Front(IntPtr h)
        {
            if (Native.IsIconic(h)) Native.ShowWindow(h, Native.SW_RESTORE);
            else Native.ShowWindow(h, Native.SW_SHOW);
            uint ignored;
            uint targetThread = Native.GetWindowThreadProcessId(h, out ignored);
            uint our = Native.GetCurrentThreadId();
            IntPtr fg = Native.GetForegroundWindow();
            uint fgThread = fg == IntPtr.Zero ? 0 : Native.GetWindowThreadProcessId(fg, out ignored);
            bool attachedFg = false, attachedTarget = false;
            try
            {
                if (fgThread != 0 && fgThread != our) attachedFg = Native.AttachThreadInput(our, fgThread, true);
                if (targetThread != 0 && targetThread != our && targetThread != fgThread) attachedTarget = Native.AttachThreadInput(our, targetThread, true);
                Native.BringWindowToTop(h);
                Native.SetForegroundWindow(h);
            }
            finally
            {
                if (attachedTarget) Native.AttachThreadInput(our, targetThread, false);
                if (attachedFg) Native.AttachThreadInput(our, fgThread, false);
            }
            Thread.Sleep(80);
            if (SameForeground(h, Native.GetForegroundWindow())) return;
            var up = new Native.INPUT { type = 1 };
            up.U.ki = new Native.KEYBDINPUT { wVk = 0x12, dwFlags = 0x0002 };
            Native.SendInput(1, new[] { up }, Marshal.SizeOf(typeof(Native.INPUT)));
            Native.BringWindowToTop(h);
            Native.SetForegroundWindow(h);
            Thread.Sleep(80);
            if (!SameForeground(h, Native.GetForegroundWindow()))
                throw new Exception("Разрешённое окно не на переднем плане (Windows не дала переключить фокус). Щёлкните по нему и повторите.");
        }

        static bool CoversWindow(AutomationElement el, Native.RECT r)
        {
            try
            {
                var b = el.Current.BoundingRectangle;
                int w = r.Right - r.Left, ht = r.Bottom - r.Top;
                if (w < 1 || ht < 1 || b.Width < 1 || b.Height < 1 || double.IsNaN(b.Width) || double.IsInfinity(b.Width)) return false;
                return b.Width >= w * 0.85 && b.Height >= ht * 0.7;
            }
            catch (ElementNotAvailableException) { return false; }
        }

        static bool TryCenter(AutomationElement el, Native.RECT r, out int x, out int y)
        {
            x = 0; y = 0;
            try
            {
                var b = el.Current.BoundingRectangle;
                if (double.IsNaN(b.Width) || double.IsInfinity(b.Width) || b.Width < 1 || b.Height < 1) return false;
                x = (int)(b.X + b.Width / 2);
                y = (int)(b.Y + b.Height / 2);
                return x >= r.Left && y >= r.Top && x < r.Right && y < r.Bottom;
            }
            catch (ElementNotAvailableException) { return false; }
        }

        static AutomationElement El(IntPtr h, Dictionary<string, object> a)
        {
            if (!a.ContainsKey("element") || a["element"] == null) return null;
            List<AutomationElement> list;
            if (!Cache.TryGetValue(h.ToInt64(), out list)) throw new Exception("Нет снимка этого окна");
            int i = Convert.ToInt32(a["element"]);
            if (i < 0 || i >= list.Count) throw new Exception("Нет элемента #" + i);
            return list[i];
        }

        static Dictionary<string, object> Act(IntPtr h, Dictionary<string, object> a)
        {
            if (IsProtected(h)) throw new Exception("Окно защищено");
            string type = (string)a["type"];
            var el = El(h, a);
            if (el != null && el.Current.IsPassword && type == "type") throw new Exception("Ввод в поле пароля запрещён");
            Front(h);
            var r = Rect(h);
            string detail;
            if (type == "focus") detail = "Окно на переднем плане";
            else if (type == "click")
            {
                string button = ToStr(a, "button") ?? "left";
                bool dbl = ToBool(a, "double", false);
                bool forceMouse = ToBool(a, "mouse", false);
                bool explicitPoint = a.ContainsKey("x") && a["x"] != null && a.ContainsKey("y") && a["y"] != null;
                string role = "";
                try { if (el != null) role = Role(el); } catch (ElementNotAvailableException) { role = ""; }
                bool root = role == "Document" || (role == "Pane" && el != null && CoversWindow(el, r));
                if (root && !explicitPoint) throw new Exception("Это корень страницы (Document или большая область Pane), а не ссылка и не кнопка. Клик по нему не выполняется. Выберите Hyperlink или Button с нормальным прямоугольником, либо передайте x,y внутри окна.");
                bool unreliable = role == "Document" || role == "Pane" || role == "Hyperlink";
                int cx = 0, cy = 0;
                bool center = el != null && TryCenter(el, r, out cx, out cy);
                detail = null;
                if (!forceMouse && !unreliable && el != null && button == "left" && !dbl && center)
                {
                    try
                    {
                        object pat;
                        if (el.TryGetCurrentPattern(InvokePattern.Pattern, out pat)) { ((InvokePattern)pat).Invoke(); detail = "Invoke: " + el.Current.Name; }
                        else if (el.TryGetCurrentPattern(TogglePattern.Pattern, out pat)) { ((TogglePattern)pat).Toggle(); detail = "Toggle: " + el.Current.Name; }
                        else if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat)) { ((SelectionItemPattern)pat).Select(); detail = "Select: " + el.Current.Name; }
                    }
                    catch (ElementNotAvailableException) { detail = null; }
                    catch (Exception) { detail = null; }
                }
                if (detail == null)
                {
                    int x, y;
                    if (center) { x = cx; y = cy; }
                    else if (explicitPoint)
                    {
                        double s; if (!ImageScale.TryGetValue(h.ToInt64(), out s) || s <= 0) s = 1.0;
                        x = r.Left + (int)(Convert.ToDouble(a["x"]) / s); y = r.Top + (int)(Convert.ToDouble(a["y"]) / s);
                    }
                    else throw new Exception("У элемента нет кликабельного прямоугольника (пустой или за пределами окна). Сделайте новый снимок или кликните по координатам x,y.");
                    if (x < r.Left || y < r.Top || x >= r.Right || y >= r.Bottom) throw new Exception("Точка вне разрешённого окна");
                    Click(x, y, button, dbl);
                    detail = "Клик мышью (" + (x - r.Left) + ", " + (y - r.Top) + ")";
                }
            }
            else if (type == "type")
            {
                string text = ToStr(a, "text") ?? "";
                object pat;
                if (el != null)
                {
                    EnsureInside(el, r);
                    try { el.SetFocus(); } catch { }
                    int cx, cy;
                    if (TryCenter(el, r, out cx, out cy)) Click(cx, cy, "left", false);
                    if (ToBool(a, "replace", false) && el.TryGetCurrentPattern(ValuePattern.Pattern, out pat) && !((ValuePattern)pat).Current.IsReadOnly)
                    { ((ValuePattern)pat).SetValue(text); return new Dictionary<string, object> { { "ok", true }, { "detail", "Значение заменено (" + text.Length + " симв.)" } }; }
                }
                TypeText(text);
                detail = "Набрано " + text.Length + " симв.";
            }
            else if (type == "key") { Keys(ToStr(a, "keys") ?? ""); detail = "Клавиши " + ToStr(a, "keys"); }
            else if (type == "drag")
            {
                int x1, y1, x2, y2;
                if (!PointIn(h, a, "element", "x", "y", r, out x1, out y1)) throw new Exception("Начало перетаскивания вне разрешённого окна");
                if (!PointIn(h, a, "toElement", "x2", "y2", r, out x2, out y2)) throw new Exception("Конец перетаскивания вне разрешённого окна");
                Drag(x1, y1, x2, y2);
                detail = "Перетаскивание (" + (x1 - r.Left) + "," + (y1 - r.Top) + ") → (" + (x2 - r.Left) + "," + (y2 - r.Top) + ")";
            }
            else if (type == "scroll")
            {
                string dir = ToStr(a, "direction") ?? "down";
                int amount = Math.Max(1, Math.Min(20, ToInt(a, "amount", 3)));
                object pat;
                if (el != null && el.TryGetCurrentPattern(ScrollPattern.Pattern, out pat))
                {
                    var sp = (ScrollPattern)pat;
                    for (int i = 0; i < amount; i++)
                    {
                        if (dir == "down") sp.ScrollVertical(ScrollAmount.SmallIncrement);
                        else if (dir == "up") sp.ScrollVertical(ScrollAmount.SmallDecrement);
                        else if (dir == "right") sp.ScrollHorizontal(ScrollAmount.SmallIncrement);
                        else sp.ScrollHorizontal(ScrollAmount.SmallDecrement);
                    }
                }
                int x = (r.Left + r.Right) / 2, y = (r.Top + r.Bottom) / 2;
                if (el != null)
                {
                    var b = el.Current.BoundingRectangle;
                    if (b.Width >= 1 && b.Height >= 1) { x = (int)(b.X + b.Width / 2); y = (int)(b.Y + b.Height / 2); }
                }
                Wheel(x, y, dir, amount);
                detail = "Колесо мыши " + dir + " ×" + amount;
            }
            else throw new Exception("Неизвестное действие " + type);
            return new Dictionary<string, object> { { "ok", true }, { "detail", detail } };
        }

        /// Fresh UIA rectangle must still lie on the approved window. A moved window makes the last screenshot's coordinates stale.
        static void EnsureInside(AutomationElement el, Native.RECT r)
        {
            var b = el.Current.BoundingRectangle;
            if (b.Width < 1 || b.Height < 1) throw new Exception("Элемент больше не виден. Нужен новый снимок, клик по старому снимку отменён.");
            const int pad = 8;
            if (b.Left < r.Left - pad || b.Top < r.Top - pad || b.Right > r.Right + pad || b.Bottom > r.Bottom + pad)
                throw new Exception("Окно сдвинулось или элемент вышел за его границы. Действие отменено, нужен новый снимок.");
        }

        static bool PointIn(IntPtr h, Dictionary<string, object> a, string elKey, string xKey, string yKey, Native.RECT r, out int x, out int y)
        {
            x = 0; y = 0;
            AutomationElement el = null;
            if (a.ContainsKey(elKey) && a[elKey] != null)
            {
                List<AutomationElement> list;
                if (!Cache.TryGetValue(h.ToInt64(), out list)) throw new Exception("Нет снимка этого окна");
                int i = Convert.ToInt32(a[elKey]);
                if (i < 0 || i >= list.Count) throw new Exception("Нет элемента #" + i);
                el = list[i];
            }
            if (el != null)
            {
                EnsureInside(el, r);
                var b = el.Current.BoundingRectangle;
                x = (int)(b.X + b.Width / 2); y = (int)(b.Y + b.Height / 2);
            }
            else
            {
                if (!a.ContainsKey(xKey) || !a.ContainsKey(yKey) || a[xKey] == null || a[yKey] == null) return false;
                double s; if (!ImageScale.TryGetValue(h.ToInt64(), out s) || s <= 0) s = 1.0;
                x = r.Left + (int)(Convert.ToDouble(a[xKey]) / s); y = r.Top + (int)(Convert.ToDouble(a[yKey]) / s);
            }
            return x >= r.Left && y >= r.Top && x < r.Right && y < r.Bottom;
        }

        static Dictionary<string, object> Pointer()
        {
            Native.POINT p;
            if (!Native.GetCursorPos(out p)) throw new Exception("Не удалось прочитать курсор");
            var info = new Native.LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf(typeof(Native.LASTINPUTINFO)) };
            if (!Native.GetLastInputInfo(ref info)) throw new Exception("Не удалось прочитать последнее действие пользователя");
            return new Dictionary<string, object> { { "x", p.X }, { "y", p.Y }, { "tick", info.dwTime } };
        }

        static void Drag(int x1, int y1, int x2, int y2)
        {
            Native.SetCursorPos(x1, y1);
            Thread.Sleep(30);
            var down = new Native.INPUT { type = 0 }; down.U.mi = new Native.MOUSEINPUT { dwFlags = 0x0002u };
            Native.SendInput(1, new[] { down }, Marshal.SizeOf(typeof(Native.INPUT)));
            const int steps = 8;
            for (int i = 1; i <= steps; i++)
            {
                Native.SetCursorPos(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps);
                Thread.Sleep(16);
            }
            var up = new Native.INPUT { type = 0 }; up.U.mi = new Native.MOUSEINPUT { dwFlags = 0x0004u };
            Native.SendInput(1, new[] { up }, Marshal.SizeOf(typeof(Native.INPUT)));
        }

        static void Click(int x, int y, string button, bool dbl)
        {
            Native.SetCursorPos(x, y);
            uint down = button == "right" ? 0x0008u : 0x0002u, up = button == "right" ? 0x0010u : 0x0004u;
            int times = dbl ? 2 : 1;
            var list = new List<Native.INPUT>();
            for (int i = 0; i < times; i++)
            {
                var d = new Native.INPUT { type = 0 }; d.U.mi = new Native.MOUSEINPUT { dwFlags = down }; list.Add(d);
                var u = new Native.INPUT { type = 0 }; u.U.mi = new Native.MOUSEINPUT { dwFlags = up }; list.Add(u);
            }
            Native.SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(Native.INPUT)));
        }

        static void TypeText(string text)
        {
            var list = new List<Native.INPUT>();
            foreach (char ch in text)
            {
                if (ch == '\n') { AddVk(list, 0x0D, false); AddVk(list, 0x0D, true); continue; }
                if (ch == '\r') continue;
                var d = new Native.INPUT { type = 1 }; d.U.ki = new Native.KEYBDINPUT { wScan = ch, dwFlags = 0x0004 }; list.Add(d);
                var u = new Native.INPUT { type = 1 }; u.U.ki = new Native.KEYBDINPUT { wScan = ch, dwFlags = 0x0004 | 0x0002 }; list.Add(u);
            }
            for (int i = 0; i < list.Count; i += 64)
            {
                int n = Math.Min(64, list.Count - i);
                var chunk = list.GetRange(i, n).ToArray();
                uint sent = Native.SendInput((uint)n, chunk, Marshal.SizeOf(typeof(Native.INPUT)));
                if (sent == 0) throw new Exception("SendInput не удался при вводе текста");
                Thread.Sleep(10);
            }
        }

        static void Wheel(int x, int y, string dir, int amount)
        {
            Native.SetCursorPos(x, y);
            Thread.Sleep(20);
            bool horiz = dir == "left" || dir == "right";
            int delta = 120 * ((dir == "up" || dir == "right") ? 1 : -1);
            for (int i = 0; i < amount; i++)
            {
                var inp = new Native.INPUT { type = 0 };
                inp.U.mi = new Native.MOUSEINPUT { mouseData = unchecked((uint)delta), dwFlags = horiz ? 0x01000u : 0x0800u };
                uint sent = Native.SendInput(1, new[] { inp }, Marshal.SizeOf(typeof(Native.INPUT)));
                if (sent == 0) throw new Exception("SendInput не удался при прокрутке колесом мыши");
                Thread.Sleep(30);
            }
        }

        static void AddVk(List<Native.INPUT> list, ushort vk, bool up)
        {
            var k = new Native.INPUT { type = 1 };
            k.U.ki = new Native.KEYBDINPUT { wVk = vk, dwFlags = up ? 0x0002u : 0u };
            list.Add(k);
        }

        static readonly Dictionary<string, ushort> Vk = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase)
        {
            { "ctrl", 0x11 }, { "control", 0x11 }, { "shift", 0x10 }, { "alt", 0x12 }, { "enter", 0x0D }, { "return", 0x0D }, { "tab", 0x09 },
            { "esc", 0x1B }, { "escape", 0x1B }, { "backspace", 0x08 }, { "delete", 0x2E }, { "del", 0x2E }, { "insert", 0x2D }, { "home", 0x24 }, { "end", 0x23 },
            { "pageup", 0x21 }, { "pagedown", 0x22 }, { "left", 0x25 }, { "up", 0x26 }, { "right", 0x27 }, { "down", 0x28 }, { "space", 0x20 },
        };

        static void Keys(string combo)
        {
            var parts = combo.Replace(" ", "").Split('+');
            var codes = new List<ushort>();
            foreach (var p in parts)
            {
                if (p.Length == 0) continue;
                ushort v;
                int fn;
                if (Vk.TryGetValue(p, out v)) codes.Add(v);
                else if (p.Length == 1 && char.IsLetterOrDigit(p[0])) codes.Add((ushort)char.ToUpperInvariant(p[0]));
                else if ((p[0] == 'f' || p[0] == 'F') && p.Length <= 3 && int.TryParse(p.Substring(1), out fn) && fn >= 1 && fn <= 12) codes.Add((ushort)(0x70 + fn - 1));
                else throw new Exception("Неизвестная клавиша " + p);
            }
            if (codes.Count == 0) throw new Exception("Пустое сочетание клавиш");
            var list = new List<Native.INPUT>();
            foreach (var c in codes) AddVk(list, c, false);
            for (int i = codes.Count - 1; i >= 0; i--) AddVk(list, codes[i], true);
            Native.SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(Native.INPUT)));
        }
    }
}
