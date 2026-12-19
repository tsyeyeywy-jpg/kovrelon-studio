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
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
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
        // 5.0: stable window identity, window management, hit testing.
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
        [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder s, ref uint size);
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
        [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);

        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
        [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }

        public const uint GW_OWNER = 4, GA_ROOT = 2, GA_ROOTOWNER = 3, PW_RENDERFULLCONTENT = 2;
        public const int GWL_EXSTYLE = -20, WS_EX_TOOLWINDOW = 0x80, DWMWA_CLOAKED = 14, SW_RESTORE = 9, SW_SHOW = 5, SW_MINIMIZE = 6, SW_MAXIMIZE = 3;
        public const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    }

    public static class Host
    {
        static readonly JavaScriptSerializer Js = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        // Elements of the last snapshot, per window: actions refer to them by index.
        static readonly Dictionary<long, List<AutomationElement>> Cache = new Dictionary<long, List<AutomationElement>>();
        sealed class Frame
        {
            public string Id;
            public byte[] Grid;
            public List<Rectangle> Masks;
            public Rectangle Bounds;
        }
        static readonly Dictionary<long, Frame> Frames = new Dictionary<long, Frame>();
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
            if (cmd == "probe") return new Dictionary<string, object> { { "windows", Windows() }, { "active", Active() }, { "pointer", Pointer() } };
            if (cmd == "windows") return Windows();
            if (cmd == "apps") return Apps();
            if (cmd == "launch") return Launch(ToStr(req, "kind"), ToStr(req, "target"));
            if (cmd == "screens") return Screens();
            if (cmd == "pointer") return Pointer();
            if (cmd == "screen") return ScreenShot(ToInt(req, "index", 0), ToInt(req, "maxSide", 1280), ToStr(req, "format") != "png", Math.Max(30, Math.Min(95, ToInt(req, "quality", 60))));
            if (cmd == "active") return Active();
            if (cmd == "browsers") return Browsers();
            if (cmd == "browser") return LaunchBrowser(ToStr(req, "browser"), ToStr(req, "url"), ToBool(req, "newWindow", false));
            IntPtr h = new IntPtr(long.Parse((string)req["hwnd"]));
            if (cmd == "alive") return Native.IsWindow(h);
            if (!Native.IsWindow(h)) throw new Exception("Окно закрыто");
            if (cmd == "grid") return WindowGrid(h);
            if (cmd == "info") return WindowInfo(h);
            if (cmd == "winop") return WinOp(h, ToStr(req, "op"));
            if (cmd == "bstate") return BrowserState(h);
            if (cmd == "btab") return BrowserTab(h, ToInt(req, "index", -1));
            if (cmd == "focused") return Focused(h);
            if (cmd == "ptext") return PageText(h, Math.Max(500, Math.Min(40000, ToInt(req, "maxChars", 12000))), ToBool(req, "all", true));
            if (cmd == "snapshot")
            {
                int[] crop = null;
                var al = req.ContainsKey("crop") ? req["crop"] as System.Collections.IList : null;
                if (al != null)
                {
                    if (al.Count == 4) crop = new[] { Convert.ToInt32(al[0]), Convert.ToInt32(al[1]), Convert.ToInt32(al[2]), Convert.ToInt32(al[3]) };
                }
                return Snapshot(h, ToInt(req, "maxSide", 1280), ToBool(req, "image", true), ToStr(req, "format") != "png", Math.Max(30, Math.Min(95, ToInt(req, "quality", 60))), crop, ToBool(req, "browser", false));
            }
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

        // ---------- 5.0: browser detection engine ----------

        static readonly string[][] BrowserTable = new[]
        {
            // id, display name, exe file name, ProgId prefix of the https handler
            new[] { "chrome", "Google Chrome", "chrome.exe", "ChromeHTML" },
            new[] { "edge", "Microsoft Edge", "msedge.exe", "MSEdgeHTM" },
            new[] { "firefox", "Mozilla Firefox", "firefox.exe", "FirefoxURL" },
            new[] { "brave", "Brave", "brave.exe", "BraveHTML" },
            new[] { "opera", "Opera", "opera.exe", "Opera" },
            new[] { "vivaldi", "Vivaldi", "vivaldi.exe", "VivaldiHTM" },
        };

        static string Env(string name) { return Environment.GetEnvironmentVariable(name) ?? ""; }

        static List<string> KnownBrowserPaths(string id)
        {
            string pf = Env("ProgramFiles"), pf86 = Env("ProgramFiles(x86)"), local = Env("LOCALAPPDATA");
            var l = new List<string>();
            if (id == "chrome") { l.Add(pf + @"\Google\Chrome\Application\chrome.exe"); l.Add(pf86 + @"\Google\Chrome\Application\chrome.exe"); l.Add(local + @"\Google\Chrome\Application\chrome.exe"); }
            else if (id == "edge") { l.Add(pf86 + @"\Microsoft\Edge\Application\msedge.exe"); l.Add(pf + @"\Microsoft\Edge\Application\msedge.exe"); }
            else if (id == "firefox") { l.Add(pf + @"\Mozilla Firefox\firefox.exe"); l.Add(pf86 + @"\Mozilla Firefox\firefox.exe"); l.Add(local + @"\Mozilla Firefox\firefox.exe"); }
            else if (id == "brave") { l.Add(pf + @"\BraveSoftware\Brave-Browser\Application\brave.exe"); l.Add(pf86 + @"\BraveSoftware\Brave-Browser\Application\brave.exe"); l.Add(local + @"\BraveSoftware\Brave-Browser\Application\brave.exe"); }
            else if (id == "opera") { l.Add(local + @"\Programs\Opera\opera.exe"); l.Add(local + @"\Programs\Opera GX\opera.exe"); l.Add(pf + @"\Opera\opera.exe"); }
            else if (id == "vivaldi") { l.Add(local + @"\Vivaldi\Application\vivaldi.exe"); l.Add(pf + @"\Vivaldi\Application\vivaldi.exe"); }
            return l;
        }

        static string ExeFromCommand(string cmd)
        {
            if (string.IsNullOrEmpty(cmd)) return null;
            cmd = cmd.Trim();
            if (cmd.StartsWith("\"")) { int e = cmd.IndexOf('"', 1); return e > 1 ? cmd.Substring(1, e - 1) : null; }
            int i = cmd.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
            return i > 0 ? cmd.Substring(0, i + 4) : null;
        }

        /// Registered browsers (StartMenuInternet), App Paths and known install folders; the default https handler.
        static List<object> Browsers()
        {
            var found = new Dictionary<string, string>();
            foreach (var hive in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
            {
                try
                {
                    using (var k = hive.OpenSubKey(@"SOFTWARE\Clients\StartMenuInternet"))
                    {
                        if (k == null) continue;
                        foreach (var sub in k.GetSubKeyNames())
                        {
                            string exe = ExeFromCommand(RegString(hive, @"SOFTWARE\Clients\StartMenuInternet\" + sub + @"\shell\open\command", ""));
                            if (exe == null || !File.Exists(exe)) continue;
                            string file = Path.GetFileName(exe).ToLowerInvariant();
                            foreach (var row in BrowserTable) if (row[2] == file && !found.ContainsKey(row[0])) found[row[0]] = exe;
                        }
                    }
                }
                catch { }
            }
            foreach (var row in BrowserTable)
            {
                if (found.ContainsKey(row[0])) continue;
                string ap = RegString(Microsoft.Win32.Registry.LocalMachine, @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + row[2], "")
                    ?? RegString(Microsoft.Win32.Registry.CurrentUser, @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + row[2], "");
                if (!string.IsNullOrEmpty(ap) && File.Exists(ap.Trim('"'))) { found[row[0]] = ap.Trim('"'); continue; }
                foreach (var p in KnownBrowserPaths(row[0])) if (p.Length > 4 && File.Exists(p)) { found[row[0]] = p; break; }
            }
            string progId = RegString(Microsoft.Win32.Registry.CurrentUser, @"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice", "ProgId") ?? "";
            var running = new HashSet<string>();
            foreach (var p in Process.GetProcesses())
            {
                try { running.Add(p.ProcessName.ToLowerInvariant() + ".exe"); } catch { }
                finally { p.Dispose(); }
            }
            var list = new List<object>();
            foreach (var row in BrowserTable)
            {
                if (!found.ContainsKey(row[0])) continue;
                list.Add(new Dictionary<string, object> {
                    { "id", row[0] }, { "name", row[1] }, { "exe", found[row[0]] }, { "process", row[2] },
                    { "isDefault", progId.StartsWith(row[3], StringComparison.OrdinalIgnoreCase) }, { "running", running.Contains(row[2]) }
                });
            }
            return list;
        }

        /// Opens a URL (or just the browser) in exactly the browser that was asked for. Never the default browser instead.
        static Dictionary<string, object> LaunchBrowser(string id, string url, bool newWindow)
        {
            if (string.IsNullOrEmpty(id)) throw new Exception("Не указан браузер");
            string exe = null;
            foreach (Dictionary<string, object> b in Browsers()) if ((string)b["id"] == id) exe = (string)b["exe"];
            if (exe == null) throw new Exception("Браузер " + id + " не найден на этом компьютере");
            string args = "";
            if (!string.IsNullOrEmpty(url))
            {
                Uri u;
                if (!Uri.TryCreate(url, UriKind.Absolute, out u) || (u.Scheme != "https" && u.Scheme != "http")) throw new Exception("Разрешены только адреса http(s)");
                args = "\"" + u.AbsoluteUri.Replace("\"", "%22") + "\"";
            }
            if (newWindow) args = (id == "firefox" ? "-new-window " : "--new-window ") + args;
            var p = Process.Start(new ProcessStartInfo(exe, args.Trim()) { UseShellExecute = false });
            return new Dictionary<string, object> { { "ok", true }, { "detail", "Запущено: " + Path.GetFileName(exe) + (args.Length > 0 ? " " + args : "") }, { "pid", p != null ? (object)p.Id : 0 }, { "exe", exe } };
        }

        // ---------- 5.0: browser understanding through UI Automation (no DOM access, no cookies) ----------

        static readonly System.Text.RegularExpressions.Regex StopName = new System.Text.RegularExpressions.Regex("^(stop|stop loading|остановить|остановить загрузку|зупинити|зупинити завантаження|abbrechen|arrêter|detener|stoppen)", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        static readonly System.Text.RegularExpressions.Regex ReloadName = new System.Text.RegularExpressions.Regex("^(reload|refresh|обновить|перезагрузить|оновити|перезавантажити|neu laden|actualiser|recargar)", System.Text.RegularExpressions.RegexOptions.IgnoreCase);

        class Chrome
        {
            public List<AutomationElement> Tabs = new List<AutomationElement>();
            public AutomationElement Address;
            public AutomationElement Document;
            public bool? Loading;
            public int Visited;
        }

        /// Walks the browser's own UI (tab strip, toolbar), never inside the page. Bounded.
        static Chrome ScanChrome(IntPtr h)
        {
            var c = new Chrome();
            var root = AutomationElement.FromHandle(h);
            var r = Rect(h);
            double band = Math.Max(150, 150.0 * DpiOf(h) / 96.0);
            var cache = new CacheRequest();
            cache.Add(AutomationElement.ControlTypeProperty);
            cache.Add(AutomationElement.NameProperty);
            cache.Add(AutomationElement.IsPasswordProperty);
            cache.Add(AutomationElement.BoundingRectangleProperty);
            cache.Add(AutomationElement.HasKeyboardFocusProperty);
            cache.Add(SelectionItemPattern.Pattern);
            cache.Add(SelectionItemPattern.IsSelectedProperty);
            cache.Add(ValuePattern.Pattern);
            cache.Add(ValuePattern.ValueProperty);
            using (cache.Activate()) ScanChromeNode(root, 0, r, band, c);
            return c;
        }

        static int DpiOf(IntPtr h)
        {
            try { uint d = Native.GetDpiForWindow(h); return d >= 96 ? (int)d : 96; } catch { return 96; }
        }

        static void ScanChromeNode(AutomationElement e, int depth, Native.RECT wr, double band, Chrome c)
        {
            if (depth > 14 || c.Visited > 900) return;
            AutomationElementCollection children;
            try { children = e.FindAll(TreeScope.Children, Automation.ControlViewCondition); } catch { return; }
            foreach (AutomationElement ch in children)
            {
                if (++c.Visited > 900) return;
                try
                {
                    var cur = ch.Cached;
                    var ct = cur.ControlType;
                    if (ct == ControlType.Document)
                    {
                        if (c.Document == null) c.Document = ch;
                    }
                    else
                    {
                        var b = cur.BoundingRectangle;
                        bool top = !b.IsEmpty && b.Top - wr.Top < band;
                        if (ct == ControlType.TabItem && top) c.Tabs.Add(ch);
                        else if (ct == ControlType.Edit && top && !cur.IsPassword)
                        {
                            if (c.Address == null || b.Width > c.Address.Cached.BoundingRectangle.Width) c.Address = ch;
                        }
                        else if (ct == ControlType.Button && top)
                        {
                            string n = cur.Name ?? "";
                            if (StopName.IsMatch(n)) c.Loading = true;
                            else if (ReloadName.IsMatch(n) && c.Loading == null) c.Loading = false;
                        }
                        // Only containers can lead to the toolbar, tab strip or document.
                        if (ct != ControlType.TitleBar && ct != ControlType.TabItem &&
                            ct != ControlType.Button && ct != ControlType.Text && ct != ControlType.Image &&
                            ct != ControlType.Edit && ct != ControlType.MenuItem && ct != ControlType.Separator)
                            ScanChromeNode(ch, depth + 1, wr, band, c);
                    }
                }
                catch (ElementNotAvailableException) { }
            }
        }

        static int[] RelRect(System.Windows.Rect b, Native.RECT wr)
        {
            if (b.IsEmpty) return new[] { 0, 0, 0, 0 };
            return new[] { (int)b.X - wr.Left, (int)b.Y - wr.Top, (int)b.Width, (int)b.Height };
        }

        static Dictionary<string, object> BrowserState(IntPtr h)
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var r = Rect(h);
            var c = ScanChrome(h);
            var tabs = new List<object>();
            int active = -1;
            for (int i = 0; i < c.Tabs.Count; i++)
            {
                try
                {
                    var t = c.Tabs[i];
                    bool sel = false;
                    object pat;
                    if (t.TryGetCachedPattern(SelectionItemPattern.Pattern, out pat)) sel = ((SelectionItemPattern)pat).Cached.IsSelected;
                    if (sel && active < 0) active = i;
                    tabs.Add(new Dictionary<string, object> { { "id", String.Join(".", t.GetRuntimeId()) }, { "index", i }, { "title", t.Cached.Name ?? "" }, { "selected", sel }, { "rect", RelRect(t.Cached.BoundingRectangle, r) } });
                }
                catch (ElementNotAvailableException) { }
            }
            string url = null;
            bool addressFocused = false;
            if (c.Address != null)
            {
                try
                {
                    object pat;
                    if (c.Address.TryGetCachedPattern(ValuePattern.Pattern, out pat)) url = ((ValuePattern)pat).Cached.Value;
                    addressFocused = c.Address.Cached.HasKeyboardFocus;
                }
                catch (ElementNotAvailableException) { }
            }
            string docName = null, docUrl = null;
            bool docReady = false;
            if (c.Document != null)
            {
                try
                {
                    docName = c.Document.Cached.Name;
                    object pat;
                    if (c.Document.TryGetCachedPattern(ValuePattern.Pattern, out pat)) docUrl = ((ValuePattern)pat).Cached.Value;
                    docReady = TreeWalker.ControlViewWalker.GetFirstChild(c.Document) != null;
                }
                catch (ElementNotAvailableException) { }
            }
            var res = new Dictionary<string, object> {
                { "title", Title(h) }, { "tabs", tabs }, { "activeTab", active }, { "url", url ?? "" }, { "docUrl", docUrl ?? "" },
                { "addressFocused", addressFocused }, { "docTitle", docName ?? "" }, { "docReady", docReady }, { "scanMs", sw.ElapsedMilliseconds }
            };
            if (c.Loading.HasValue) res["loading"] = c.Loading.Value;
            if (c.Address != null) { try { res["addressRect"] = RelRect(c.Address.Current.BoundingRectangle, r); } catch (ElementNotAvailableException) { } }
            return res;
        }

        static Dictionary<string, object> BrowserTab(IntPtr h, int index)
        {
            var c = ScanChrome(h);
            if (index < 0 || index >= c.Tabs.Count) throw new Exception("Нет вкладки " + index + " (вкладок: " + c.Tabs.Count + ")");
            var t = c.Tabs[index];
            Front(h);
            string how = "select";
            object pat;
            bool done = false;
            try { if (t.TryGetCachedPattern(SelectionItemPattern.Pattern, out pat)) { ((SelectionItemPattern)pat).Select(); done = true; } } catch { done = false; }
            if (!done)
            {
                var r = Rect(h);
                int x, y;
                if (!TryCenter(t, r, out x, out y)) throw new Exception("У вкладки нет видимого прямоугольника");
                Click(h, x, y, "left", false);
                how = "mouse";
            }
            Thread.Sleep(150);
            return new Dictionary<string, object> { { "ok", true }, { "detail", "Вкладка " + index + " (" + how + "): " + (t.Current.Name ?? "") } };
        }

        static object Focused(IntPtr h)
        {
            AutomationElement f;
            try { f = AutomationElement.FocusedElement; } catch { return null; }
            if (f == null) return null;
            var r = Rect(h);
            var cur = f.Current;
            var d = new Dictionary<string, object> { { "role", Role(f) }, { "name", cur.Name ?? "" }, { "password", cur.IsPassword }, { "rect", RelRect(cur.BoundingRectangle, r) } };
            if (!cur.IsPassword)
            {
                object pat;
                var cache = new CacheRequest();
                cache.Add(ValuePattern.Pattern);
                cache.Add(ValuePattern.ValueProperty);
                if (f.GetUpdatedCache(cache).TryGetCachedPattern(ValuePattern.Pattern, out pat)) { string v = ((ValuePattern)pat).Cached.Value ?? ""; d["value"] = v.Length > 300 ? v.Substring(0, 300) : v; }
            }
            return d;
        }

        /// Readable text of the page (Document subtree) in document order, through UI Automation only.
        static Dictionary<string, object> PageText(IntPtr h, int maxChars, bool all)
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var c = ScanChrome(h);
            if (c.Document == null) throw new Exception("Страница не найдена: у окна нет Document в UI Automation (страница ещё грузится или браузер не отдаёт доступность)");
            var sb = new StringBuilder();
            int nodes = 0;
            string last = null;
            var cr = new CacheRequest();
            cr.Add(AutomationElement.NameProperty);
            cr.Add(AutomationElement.ControlTypeProperty);
            cr.Add(AutomationElement.IsOffscreenProperty);
            cr.Add(AutomationElement.IsPasswordProperty);
            cr.Add(TogglePattern.ToggleStateProperty);
            cr.Add(SelectionItemPattern.IsSelectedProperty);
            cr.Add(ValuePattern.ValueProperty);
            cr.TreeFilter = Automation.ControlViewCondition;
            AutomationElementCollection items;
            using (cr.Activate()) items = c.Document.FindAll(TreeScope.Descendants, Automation.ControlViewCondition);
            foreach (AutomationElement e in items)
            {
                if (sb.Length >= maxChars || nodes > 6000) break;
                nodes++;
                try
                {
                    var ct = (ControlType)e.GetCachedPropertyValue(AutomationElement.ControlTypeProperty);
                    if (!all && (bool)e.GetCachedPropertyValue(AutomationElement.IsOffscreenProperty)) continue;
                    string name = (e.GetCachedPropertyValue(AutomationElement.NameProperty) as string) ?? "";
                    string line = null;
                    if (ct == ControlType.Text || ct == ControlType.Header || ct == ControlType.HeaderItem) line = name;
                    else if (ct == ControlType.Hyperlink) line = name.Length > 0 ? "[ссылка] " + name : null;
                    else if (ct == ControlType.Button) line = name.Length > 0 ? "[кнопка] " + name : null;
                    else if (ct == ControlType.CheckBox || ct == ControlType.RadioButton)
                    {
                        string mark = "( )";
                        object ts = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true);
                        object sel = e.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty, true);
                        if (ts is ToggleState && (ToggleState)ts == ToggleState.On) mark = "(x)";
                        if (sel is bool && (bool)sel) mark = "(x)";
                        line = (ct == ControlType.CheckBox ? "[флажок " : "[вариант ") + mark + "] " + name;
                    }
                    else if (ct == ControlType.Edit || ct == ControlType.ComboBox)
                    {
                        bool pw = (bool)e.GetCachedPropertyValue(AutomationElement.IsPasswordProperty);
                        object v = pw ? null : e.GetCachedPropertyValue(ValuePattern.ValueProperty, true);
                        string val = v as string;
                        line = "[поле" + (ct == ControlType.ComboBox ? " списка" : "") + "] " + name + (pw ? " = ••••" : (val != null && val.Length > 0 ? " = " + (val.Length > 200 ? val.Substring(0, 200) + "…" : val) : " (пусто)"));
                    }
                    else if (ct == ControlType.ListItem && name.Length > 0) line = "• " + name;
                    else if (ct == ControlType.Image && name.Length > 0) line = "[изображение] " + name;
                    if (string.IsNullOrEmpty(line)) continue;
                    line = line.Replace("\r", " ").Replace("\n", " ").Trim();
                    if (line.Length == 0 || line == last) continue;
                    if (line.Length > 600) line = line.Substring(0, 600) + "…";
                    sb.Append(line).Append('\n');
                    last = line;
                }
                catch (ElementNotAvailableException) { }
                catch (InvalidCastException) { }
            }
            string text = sb.ToString();
            bool cut = text.Length >= maxChars;
            if (cut) text = text.Substring(0, maxChars);
            return new Dictionary<string, object> { { "title", Title(h) }, { "docTitle", c.Document.Cached.Name ?? "" }, { "text", text }, { "truncated", cut }, { "nodes", nodes }, { "ms", sw.ElapsedMilliseconds } };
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
                        g2.InterpolationMode = InterpolationMode.Bilinear;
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
            IntPtr fg = Native.GetForegroundWindow();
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
                list.Add(Describe(h, title, pid, proc, fg));
                return true;
            }, IntPtr.Zero);
            return list;
        }

        // ---------- 5.0: stable identity (HWND + PID + exe + class), window management ----------

        static readonly Dictionary<uint, string> ExeCache = new Dictionary<uint, string>();

        static string ExePath(uint pid)
        {
            string cached;
            if (ExeCache.TryGetValue(pid, out cached)) return cached;
            string path = "";
            IntPtr hp = Native.OpenProcess(Native.PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
            if (hp != IntPtr.Zero)
            {
                try
                {
                    var sb = new StringBuilder(1024);
                    uint size = (uint)sb.Capacity;
                    if (Native.QueryFullProcessImageName(hp, 0, sb, ref size)) path = sb.ToString();
                }
                finally { Native.CloseHandle(hp); }
            }
            if (ExeCache.Count > 500) ExeCache.Clear();
            ExeCache[pid] = path;
            return path;
        }

        static string ClassOf(IntPtr h)
        {
            var sb = new StringBuilder(256);
            Native.GetClassName(h, sb, sb.Capacity);
            return sb.ToString();
        }

        static Dictionary<string, object> Describe(IntPtr h, string title, uint pid, string proc, IntPtr fg)
        {
            Native.RECT r;
            Native.GetWindowRect(h, out r);
            return new Dictionary<string, object> {
                { "hwnd", h.ToInt64().ToString() }, { "title", title }, { "pid", (int)pid }, { "process", proc },
                { "protected", IsProtected(h) }, { "minimized", Native.IsIconic(h) }, { "maximized", Native.IsZoomed(h) },
                { "cls", ClassOf(h) }, { "exe", ExePath(pid) }, { "foreground", fg != IntPtr.Zero && SameForeground(h, fg) },
                { "rect", new[] { r.Left, r.Top, Math.Max(0, r.Right - r.Left), Math.Max(0, r.Bottom - r.Top) } }
            };
        }

        static Dictionary<string, object> WindowInfo(IntPtr h)
        {
            uint pid;
            string proc = ProcName(h, out pid);
            var d = Describe(h, Title(h), pid, proc, Native.GetForegroundWindow());
            int cloaked;
            d["visible"] = Native.IsWindowVisible(h);
            d["owned"] = Native.GetWindow(h, Native.GW_OWNER) != IntPtr.Zero;
            d["cloaked"] = Native.DwmGetWindowAttribute(h, Native.DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0;
            return d;
        }

        /// The foreground top-level window (or null when Windows reports none).
        static object Active()
        {
            IntPtr fg = Native.GetForegroundWindow();
            if (fg == IntPtr.Zero) return null;
            IntPtr root = Native.GetAncestor(fg, Native.GA_ROOTOWNER);
            if (root == IntPtr.Zero) root = fg;
            uint pid;
            string proc = ProcName(root, out pid);
            return Describe(root, Title(root), pid, proc, fg);
        }

        /// minimize / maximize / restore / focus / bounds. Never closes a window.
        static Dictionary<string, object> WinOp(IntPtr h, string op)
        {
            if (IsProtected(h) && op != "bounds") throw new Exception("Окно защищено");
            if (op == "close") {
                if (!Native.PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero)) throw new Exception("PERMISSION_DENIED");
                Thread.Sleep(300);
                return new Dictionary<string, object> { {"closed", !Native.IsWindow(h)} };
            }
            if (op == "minimize") Native.ShowWindow(h, Native.SW_MINIMIZE);
            else if (op == "maximize") { Native.ShowWindow(h, Native.SW_MAXIMIZE); Front(h); }
            else if (op == "restore") { Native.ShowWindow(h, Native.SW_RESTORE); Front(h); }
            else if (op == "focus") Front(h);
            else if (op != "bounds") throw new Exception("Неизвестная операция с окном " + op);
            Thread.Sleep(op == "bounds" ? 0 : 120);
            return WindowInfo(h);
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

        static Dictionary<string, object> Snapshot(IntPtr h, int maxSide, bool image, bool jpeg, int quality, int[] crop, bool browser)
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
                CachedWalk(root, r, els, cache, masks, browser);
            }
            long uiaMs = sw.ElapsedMilliseconds;
            Frames.Remove(h.ToInt64());
            Cache[h.ToInt64()] = cache;
            int dpi = DpiOf(h);
            var res = new Dictionary<string, object> { { "hwnd", h.ToInt64().ToString() }, { "title", Title(h) }, { "process", proc }, { "width", w }, { "height", ht }, { "screenX", r.Left }, { "screenY", r.Top }, { "dpi", dpi }, { "protected", prot }, { "elements", els }, { "maskedRects", masks.Count } };
            res["uiaMs"] = uiaMs;
            if (image && !prot && !Native.IsIconic(h))
            {
                using (var bmp = new Bitmap(w, ht, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(bmp))
                    {
                        IntPtr hdc = g.GetHdc();
                        long printStart = sw.ElapsedMilliseconds;
                        bool ok = Native.PrintWindow(h, hdc, Native.PW_RENDERFULLCONTENT);
                        g.ReleaseHdc(hdc);
                        res["printWindowMs"] = sw.ElapsedMilliseconds - printStart;
                        if (!ok) throw new Exception("PrintWindow не смог снять окно");
                        foreach (var m in masks) g.FillRectangle(Brushes.Black, m);
                    }
                    // Retain a bounded, masked comparison grid. Never export unmasked pixels.
                    if (Frames.Count >= 32) Frames.Clear();
                    var frame = new Frame { Id = Guid.NewGuid().ToString("N"), Bounds = new Rectangle(r.Left, r.Top, w, ht),
                        Masks = masks, Grid = Convert.FromBase64String(Grid(bmp)) };
                    Frames[h.ToInt64()] = frame;
                    res["frameId"] = frame.Id;
                    // 5.0: a crop (window pixels) is a zoom into one area; coordinates stay mappable.
                    int cx = 0, cy = 0, cw = w, ch = ht;
                    if (crop != null)
                    {
                        cx = Math.Max(0, Math.Min(w - 1, crop[0])); cy = Math.Max(0, Math.Min(ht - 1, crop[1]));
                        cw = Math.Max(8, Math.Min(w - cx, crop[2])); ch = Math.Max(8, Math.Min(ht - cy, crop[3]));
                    }
                    double scale = Math.Min(crop != null ? 2.0 : 1.0, (double)maxSide / Math.Max(cw, ch));
                    int iw = Math.Max(1, (int)(cw * scale)), ih = Math.Max(1, (int)(ch * scale));
                    if (crop == null) ImageScale[h.ToInt64()] = scale;
                    using (var outBmp = new Bitmap(iw, ih))
                    {
                        using (var g2 = Graphics.FromImage(outBmp))
                        {
                            g2.InterpolationMode = InterpolationMode.Bilinear;
                            g2.DrawImage(bmp, new Rectangle(0, 0, iw, ih), new Rectangle(cx, cy, cw, ch), GraphicsUnit.Pixel);
                        }
                        res["grid"] = Grid(outBmp);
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
                    res["encodeMs"] = sw.ElapsedMilliseconds - uiaMs - (long)res["printWindowMs"];
                    res["imageOriginX"] = cx;
                    res["imageOriginY"] = cy;
                    res["imageScale"] = scale;
                }
            }
            res["pid"] = (long)pid;
            res["captureMs"] = sw.ElapsedMilliseconds;
            return res;
        }

        /// 32×18 luminance thumbnail (base64). The server compares two of them to see how much of the window changed.
        static string Grid(Bitmap src)
        {
            using (var t = new Bitmap(32, 18))
            {
                using (var g = Graphics.FromImage(t))
                {
                    g.InterpolationMode = InterpolationMode.Bilinear;
                    g.DrawImage(src, 0, 0, 32, 18);
                }
                var bytes = new byte[32 * 18];
                for (int y = 0; y < 18; y++)
                    for (int x = 0; x < 32; x++)
                    {
                        var c = t.GetPixel(x, y);
                        bytes[y * 32 + x] = (byte)((c.R * 299 + c.G * 587 + c.B * 114) / 1000);
                    }
                return Convert.ToBase64String(bytes);
            }
        }

        static readonly HashSet<string> PageRoles = new HashSet<string> { "Button", "Hyperlink", "Edit", "ComboBox", "CheckBox", "RadioButton", "ListItem", "MenuItem", "TabItem", "Slider", "Spinner", "TreeItem", "DataItem", "Text", "Image", "Header", "HeaderItem", "List", "Table", "Group" };

        // Compare thumbnails locally. Only the digest crosses stdio, never unmasked pixels.
        static string WindowGrid(IntPtr h, Frame expected = null)
        {
            if (IsProtected(h) || Native.IsIconic(h) || !Native.IsWindowVisible(h)) return null;
            var r = Rect(h);
            using (var bmp = new Bitmap(Math.Max(1, r.Right - r.Left), Math.Max(1, r.Bottom - r.Top), PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(bmp))
                {
                    IntPtr dc = g.GetHdc();
                    try { if (!Native.PrintWindow(h, dc, Native.PW_RENDERFULLCONTENT)) return null; }
                    finally { g.ReleaseHdc(dc); }
                }
                if (expected != null)
                {
                    if (expected.Bounds != new Rectangle(r.Left, r.Top, bmp.Width, bmp.Height)) return null;
                    using (var g = Graphics.FromImage(bmp))
                        foreach (var m in expected.Masks) g.FillRectangle(Brushes.Black, m);
                    var current = Convert.FromBase64String(Grid(bmp));
                    int changed = 0;
                    for (int i = 0; i < current.Length; i++)
                        if (Math.Abs(current[i] - expected.Grid[i]) > 10) changed++;
                    return changed * 100 < current.Length * 8 ? "stable" : null;
                }
                using (var sha = System.Security.Cryptography.SHA256.Create())
                    return Convert.ToBase64String(sha.ComputeHash(Convert.FromBase64String(Grid(bmp))));
            }
        }

        static CacheRequest ElementRequest()
        {
            var cr = new CacheRequest();
            cr.TreeFilter = Automation.ControlViewCondition;
            cr.Add(AutomationElement.NameProperty);
            cr.Add(AutomationElement.ControlTypeProperty);
            cr.Add(AutomationElement.BoundingRectangleProperty);
            cr.Add(AutomationElement.IsOffscreenProperty);
            cr.Add(AutomationElement.IsPasswordProperty);
            cr.Add(AutomationElement.IsEnabledProperty);
            cr.Add(AutomationElement.HasKeyboardFocusProperty);
            cr.Add(InvokePattern.Pattern);
            cr.Add(TogglePattern.Pattern);
            cr.Add(TogglePattern.ToggleStateProperty);
            cr.Add(SelectionItemPattern.Pattern);
            cr.Add(SelectionItemPattern.IsSelectedProperty);
            cr.Add(ValuePattern.Pattern);
            cr.Add(ValuePattern.ValueProperty);
            cr.Add(ExpandCollapsePattern.Pattern);
            cr.Add(ScrollPattern.Pattern);
            return cr;
        }

        static void CachedWalk(AutomationElement root, Native.RECT wr, List<object> els, List<AutomationElement> cache, List<Rectangle> masks, bool browser)
        {
            AutomationElementCollection items;
            using (ElementRequest().Activate()) items = root.FindAll(TreeScope.Descendants, Automation.ControlViewCondition);
            double pageTop = wr.Top + 150;
            if (browser) foreach (AutomationElement e in items)
            {
                if (e.Cached.ControlType == ControlType.Document && !e.Cached.IsOffscreen && !e.Cached.BoundingRectangle.IsEmpty)
                { pageTop = e.Cached.BoundingRectangle.Top; break; }
            }
            int ui = 0, page = 0;
            foreach (AutomationElement e in items)
            {
                var cur = e.Cached;
                var b = cur.BoundingRectangle;
                if (b.IsEmpty || b.Width <= 0 || b.Height <= 0) continue;
                // Mask every password even beyond the context limit.
                if (cur.IsPassword) masks.Add(new Rectangle((int)b.X - wr.Left, (int)b.Y - wr.Top, (int)b.Width, (int)b.Height));
                if (cur.IsOffscreen || b.Right < wr.Left || b.Bottom < wr.Top || b.Left > wr.Right || b.Top > wr.Bottom) continue;
                bool toolbar = browser && b.Top < pageTop;
                if (browser)
                {
                    string role = cur.ControlType.ProgrammaticName.Replace("ControlType.", "");
                    if (!PageRoles.Contains(role)) continue;
                    if (toolbar && (ui >= 60 || !(role == "TabItem" || role == "Edit" || role == "Button" || role == "MenuItem" || role == "ComboBox"))) continue;
                    if (!toolbar && page >= 450) continue;
                    if ((role == "Text" || role == "Image" || role == "List" || role == "Group" || role == "Table") && String.IsNullOrWhiteSpace(cur.Name)) continue;
                }
                else if (cache.Count >= 400) continue;
                if (AddElement(e, toolbar ? 0 : 1, wr, els, cache, browser ? (toolbar ? "ui" : "page") : null))
                { if (toolbar) ui++; else page++; }
            }
        }

        static bool AddElement(AutomationElement c, int depth, Native.RECT wr, List<object> els, List<AutomationElement> cache, string area)
        {
            var cur = c.Cached;
            var b = cur.BoundingRectangle;
            if (b.IsEmpty || b.Width <= 0 || b.Height <= 0) return false;
            bool pw = cur.IsPassword;
            var rel = new Rectangle((int)b.X - wr.Left, (int)b.Y - wr.Top, (int)b.Width, (int)b.Height);
            var pats = new List<string>();
            object pat;
            string role = cur.ControlType.ProgrammaticName.Replace("ControlType.", "");
            bool text = role == "Text" || role == "Image" || role == "Header" || role == "HeaderItem" || role == "Group" || role == "List" || role == "Table";
            if (!text)
            {
                if (c.TryGetCachedPattern(InvokePattern.Pattern, out pat)) pats.Add("invoke");
                if (c.TryGetCachedPattern(TogglePattern.Pattern, out pat)) pats.Add("toggle");
                if (c.TryGetCachedPattern(SelectionItemPattern.Pattern, out pat)) pats.Add("select");
                if (c.TryGetCachedPattern(ExpandCollapsePattern.Pattern, out pat)) pats.Add("expand");
            }
            if (c.TryGetCachedPattern(ScrollPattern.Pattern, out pat)) pats.Add("scroll");
            string value = null;
            if ((role == "Edit" || role == "ComboBox") && c.TryGetCachedPattern(ValuePattern.Pattern, out pat))
            {
                pats.Add("value");
                if (pw) value = "••••";
                else { value = ((ValuePattern)pat).Cached.Value ?? ""; if (value.Length > 200) value = value.Substring(0, 200) + "…"; }
            }
            string state = null;
            try
            {
                if (pats.Contains("toggle") && c.TryGetCachedPattern(TogglePattern.Pattern, out pat)) state = ((TogglePattern)pat).Cached.ToggleState == ToggleState.On ? "on" : "off";
                else if (pats.Contains("select") && (role == "RadioButton" || role == "TabItem" || role == "ListItem") && c.TryGetCachedPattern(SelectionItemPattern.Pattern, out pat)) state = ((SelectionItemPattern)pat).Cached.IsSelected ? "selected" : null;
            }
            catch (InvalidOperationException) { state = null; }
            string name = pw ? "••••" : cur.Name ?? "";
            if (name.Length > 160) name = name.Substring(0, 160) + "…";
            var d = new Dictionary<string, object> { { "id", cache.Count }, { "role", role }, { "name", name }, { "password", pw }, { "enabled", cur.IsEnabled }, { "rect", new[] { rel.X, rel.Y, rel.Width, rel.Height } }, { "patterns", pats }, { "depth", depth }, { "area", area } };
            if (value != null) d["value"] = value;
            if (state != null) d["state"] = state;
            els.Add(d);
            cache.Add(c);
            return true;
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
            else if (!Native.IsWindowVisible(h)) throw new Exception("Окно больше не видно. Восстановите его вручную.");
            // Showing an already visible maximized Chrome can hide it. Focus without changing its show state.
            if (SameForeground(h, Native.GetForegroundWindow())) return;
            Native.SetForegroundWindow(h);
            if (SameForeground(h, Native.GetForegroundWindow())) return;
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
            SendChecked(1, new[] { up }, Marshal.SizeOf(typeof(Native.INPUT)));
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
            if (a.ContainsKey("moveMs") && a["moveMs"] != null) MoveMs = Math.Max(0, Math.Min(800, Convert.ToInt32(a["moveMs"])));
            string observed = ToStr(a, "frameId");
            if (observed != null)
            {
                Frame expected;
                if (!Frames.TryGetValue(h.ToInt64(), out expected) || expected.Id != observed || WindowGrid(h, expected) != "stable")
                    throw new Exception("STALE_ELEMENT: окно изменилось после снимка");
            }
            var el = El(h, a);
            if (el != null && (el.Current.Name != el.Cached.Name || el.Current.BoundingRectangle != el.Cached.BoundingRectangle || !el.Current.IsEnabled))
                throw new Exception("STALE_ELEMENT");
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
                        if (el.TryGetCachedPattern(InvokePattern.Pattern, out pat)) { ((InvokePattern)pat).Invoke(); detail = "Invoke: " + el.Current.Name; }
                        else if (el.TryGetCachedPattern(TogglePattern.Pattern, out pat)) { ((TogglePattern)pat).Toggle(); detail = "Toggle: " + el.Current.Name; }
                        else if (el.TryGetCachedPattern(SelectionItemPattern.Pattern, out pat)) { ((SelectionItemPattern)pat).Select(); detail = "Select: " + el.Current.Name; }
                    }
                    catch (ElementNotAvailableException) { detail = null; }
                    catch (Exception) { detail = null; }
                }
                if (detail == null)
                {
                    int x, y;
                    if (center) { x = cx; y = cy; }
                    else if (explicitPoint) WindowPoint(h, a, "x", "y", r, out x, out y);
                    else throw new Exception("У элемента нет кликабельного прямоугольника (пустой или за пределами окна). Сделайте новый снимок или кликните по координатам x,y.");
                    if (x < r.Left || y < r.Top || x >= r.Right || y >= r.Bottom) throw new Exception("Точка вне разрешённого окна");
                    string cover = CoveredBy(h, x, y);
                    if (cover != null) throw new Exception("COVERED:" + cover);
                    Click(h, x, y, button, dbl);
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
                    if (ToBool(a, "replace", false) && el.TryGetCachedPattern(ValuePattern.Pattern, out pat) && !((ValuePattern)pat).Current.IsReadOnly)
                    { ((ValuePattern)pat).SetValue(text); return new Dictionary<string, object> { { "ok", true }, { "detail", "Значение заменено (" + text.Length + " симв.)" } }; }
                }
                var focused = AutomationElement.FocusedElement;
                if (focused == null || focused.Current.IsPassword || !SameForeground(h, Native.GetForegroundWindow()))
                    throw new Exception("Ввод запрещён: проверьте фокус и поле пароля");
                TypeText(text);
                detail = "Набрано " + text.Length + " симв.";
            }
            else if (type == "key") { Keys(ToStr(a, "keys") ?? ""); detail = "Клавиши " + ToStr(a, "keys"); }
            else if (type == "move")
            {
                int x, y;
                if (el != null && TryCenter(el, r, out x, out y)) { }
                else if (a.ContainsKey("x") && a["x"] != null && a.ContainsKey("y") && a["y"] != null) WindowPoint(h, a, "x", "y", r, out x, out y);
                else throw new Exception("Нужен элемент или x,y");
                if (x < r.Left || y < r.Top || x >= r.Right || y >= r.Bottom) throw new Exception("Точка вне разрешённого окна");
                MoveSmooth(x, y);
                detail = "Курсор наведён (" + (x - r.Left) + ", " + (y - r.Top) + ")";
            }
            else if (type == "drag")
            {
                int x1, y1, x2, y2;
                if (!PointIn(h, a, "element", "x", "y", r, out x1, out y1)) throw new Exception("Начало перетаскивания вне разрешённого окна");
                if (!PointIn(h, a, "toElement", "x2", "y2", r, out x2, out y2)) throw new Exception("Конец перетаскивания вне разрешённого окна");
                string cover = CoveredBy(h, x1, y1);
                if (cover != null) throw new Exception("COVERED:" + cover);
                if (CoveredBy(h,x2,y2)!=null) throw new Exception("WRONG_TARGET");
                Drag(h, x1, y1, x2, y2);
                detail = "Перетаскивание (" + (x1 - r.Left) + "," + (y1 - r.Top) + ") → (" + (x2 - r.Left) + "," + (y2 - r.Top) + ")";
            }
            else if (type == "scroll")
            {
                string dir = ToStr(a, "direction") ?? "down";
                int amount = Math.Max(1, Math.Min(20, ToInt(a, "amount", 3)));
                object pat;
                if (el != null && el.TryGetCachedPattern(ScrollPattern.Pattern, out pat))
                {
                    var sp = (ScrollPattern)pat;
                    for (int i = 0; i < amount; i++)
                    {
                        if (ToBool(a,"smooth",false)) Thread.Sleep(24);
                        if (dir == "down") sp.ScrollVertical(ScrollAmount.SmallIncrement);
                        else if (dir == "up") sp.ScrollVertical(ScrollAmount.SmallDecrement);
                        else if (dir == "right") sp.ScrollHorizontal(ScrollAmount.SmallIncrement);
                        else sp.ScrollHorizontal(ScrollAmount.SmallDecrement);
                    }
                    detail = "Прокрутка " + dir + " ×" + amount;
                }
                else
                {
                    int x = (r.Left + r.Right) / 2, y = (r.Top + r.Bottom) / 2;
                    if (el != null) { var b = el.Current.BoundingRectangle; x = (int)(b.X + b.Width / 2); y = (int)(b.Y + b.Height / 2); }
                    else if (a.ContainsKey("x") && a["x"] != null && a.ContainsKey("y") && a["y"] != null) WindowPoint(h, a, "x", "y", r, out x, out y);
                    MoveSmooth(x, y);
                    bool horiz = dir == "left" || dir == "right";
                    int steps = ToBool(a,"smooth",false) ? amount * 3 : 1;
                    int delta = 120 * amount / steps * ((dir == "up" || dir == "right") ? 1 : -1);
                    var inp = new Native.INPUT { type = 0 };
                    inp.U.mi = new Native.MOUSEINPUT { mouseData = unchecked((uint)delta), dwFlags = horiz ? 0x01000u : 0x0800u };
                    for(int i=0;i<steps;i++) {
                        CheckPointer(h,x,y);
                        SendChecked(1,new[]{inp},Marshal.SizeOf(typeof(Native.INPUT)));
                        if(steps>1) Thread.Sleep(10);
                    }
                    detail = "Колесо мыши " + dir + " ×" + amount;
                }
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
                WindowPoint(h, a, xKey, yKey, r, out x, out y);
            }
            return x >= r.Left && y >= r.Top && x < r.Right && y < r.Bottom;
        }

        /// 5.0: the server sends window pixels (space = "window"); older callers send image pixels of the last full snapshot.
        static void WindowPoint(IntPtr h, Dictionary<string, object> a, string xKey, string yKey, Native.RECT r, out int x, out int y)
        {
            double px = Convert.ToDouble(a[xKey]), py = Convert.ToDouble(a[yKey]);
            if (ToStr(a, "space") == "window") { x = r.Left + (int)Math.Round(px); y = r.Top + (int)Math.Round(py); return; }
            double s; if (!ImageScale.TryGetValue(h.ToInt64(), out s) || s <= 0) s = 1.0;
            x = r.Left + (int)(px / s); y = r.Top + (int)(py / s);
        }

        /// Another application's window lies over this point (a dialog of another app, the Kovrelon panel…): the click would land there.
        static string CoveredBy(IntPtr h, int x, int y)
        {
            var p = new Native.POINT { X = x, Y = y };
            IntPtr at = Native.WindowFromPoint(p);
            if (at == IntPtr.Zero) return null;
            IntPtr root = Native.GetAncestor(at, Native.GA_ROOT);
            if (root == IntPtr.Zero) root = at;
            if (root == h || SameForeground(h, at)) return null;
            uint pa, pb;
            Native.GetWindowThreadProcessId(root, out pa);
            Native.GetWindowThreadProcessId(h, out pb);
            if (pa == pb) return null; // menus, pop-ups and dialogs of the same application
            string t = Title(root);
            return t.Length > 0 ? t : ClassOf(root);
        }

        static Dictionary<string, object> Pointer()
        {
            Native.POINT p;
            if (!Native.GetCursorPos(out p)) throw new Exception("Не удалось прочитать курсор");
            var info = new Native.LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf(typeof(Native.LASTINPUTINFO)) };
            if (!Native.GetLastInputInfo(ref info)) throw new Exception("Не удалось прочитать последнее действие пользователя");
            uint idle = unchecked((uint)Environment.TickCount - info.dwTime);
            return new Dictionary<string, object> { { "x", p.X }, { "y", p.Y }, { "tick", info.dwTime }, { "idle", (long)idle } };
        }

        static void CheckPointer(IntPtr h, int x, int y)
        {
            Native.POINT p;
            if (!Native.GetCursorPos(out p) || p.X != x || p.Y != y ||
                !SameForeground(h,Native.GetForegroundWindow()) || CoveredBy(h,x,y)!=null)
                throw new Exception("WRONG_TARGET: cursor or focus changed");
        }

        static void Drag(IntPtr h, int x1, int y1, int x2, int y2)
        {
            MoveSmooth(x1, y1);
            Thread.Sleep(30);
            CheckPointer(h,x1,y1);
            var down = new Native.INPUT { type = 0 }; down.U.mi = new Native.MOUSEINPUT { dwFlags = 0x0002u };
            SendChecked(1, new[] { down }, Marshal.SizeOf(typeof(Native.INPUT)));
            try
            {
                const int steps = 8;
                for (int i = 1; i <= steps; i++)
                {
                    int x=x1+(x2-x1)*i/steps, y=y1+(y2-y1)*i/steps;
                    if(!Native.SetCursorPos(x,y)) throw new Exception("PERMISSION_DENIED");
                    CheckPointer(h,x,y);
                    Thread.Sleep(16);
                }
            }
            finally
            {
                var up = new Native.INPUT { type = 0 }; up.U.mi = new Native.MOUSEINPUT { dwFlags = 0x0004u };
                SendChecked(1, new[] { up }, Marshal.SizeOf(typeof(Native.INPUT)));
            }
        }

        /// 5.0: the real cursor travels visibly to the target (ease-out, ~MoveMs) instead of jumping.
        /// The user sees where the agent is going; apps that need a hover (menus, tooltips) get it.
        public static int MoveMs = 150;
        static void MoveSmooth(int x, int y)
        {
            Native.POINT p;
            if (MoveMs <= 0 || !Native.GetCursorPos(out p)) { Native.SetCursorPos(x, y); return; }
            int dx = x - p.X, dy = y - p.Y;
            double dist = Math.Sqrt((double)dx * dx + (double)dy * dy);
            if (dist < 4) { Native.SetCursorPos(x, y); return; }
            int steps = Math.Max(6, Math.Min(30, (int)(dist / 25)));
            int pause = Math.Max(4, MoveMs / steps);
            for (int i = 1; i <= steps; i++)
            {
                double t = (double)i / steps;
                double e = 1 - (1 - t) * (1 - t) * (1 - t);
                Native.SetCursorPos(p.X + (int)Math.Round(dx * e), p.Y + (int)Math.Round(dy * e));
                Thread.Sleep(pause);
            }
            Native.SetCursorPos(x, y);
            Thread.Sleep(30);
        }

        static void Click(IntPtr h, int x, int y, string button, bool dbl)
        {
            MoveSmooth(x, y);
            CheckPointer(h,x,y);
            uint down = button == "middle" ? 0x0020u : button == "right" ? 0x0008u : 0x0002u, up = button == "middle" ? 0x0040u : button == "right" ? 0x0010u : 0x0004u;
            int times = dbl ? 2 : 1;
            var list = new List<Native.INPUT>();
            for (int i = 0; i < times; i++)
            {
                var d = new Native.INPUT { type = 0 }; d.U.mi = new Native.MOUSEINPUT { dwFlags = down }; list.Add(d);
                var u = new Native.INPUT { type = 0 }; u.U.mi = new Native.MOUSEINPUT { dwFlags = up }; list.Add(u);
            }
            SendChecked((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(Native.INPUT)));
        }

        static void SendChecked(uint count, Native.INPUT[] inputs, int size)
        {
            if(Native.SendInput(count,inputs,size)!=count) throw new Exception("PERMISSION_DENIED: SendInput");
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
                SendChecked((uint)n, chunk, Marshal.SizeOf(typeof(Native.INPUT)));
                Thread.Sleep(10);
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
            { "win", 0x5B }, { "ctrl", 0x11 }, { "control", 0x11 }, { "shift", 0x10 }, { "alt", 0x12 }, { "enter", 0x0D }, { "return", 0x0D }, { "tab", 0x09 },
            { "esc", 0x1B }, { "escape", 0x1B }, { "backspace", 0x08 }, { "delete", 0x2E }, { "del", 0x2E }, { "insert", 0x2D }, { "home", 0x24 }, { "end", 0x23 },
            { "pageup", 0x21 }, { "pagedown", 0x22 }, { "pgup", 0x21 }, { "pgdn", 0x22 }, { "left", 0x25 }, { "up", 0x26 }, { "right", 0x27 }, { "down", 0x28 }, { "space", 0x20 },
            { "arrowleft", 0x25 }, { "arrowup", 0x26 }, { "arrowright", 0x27 }, { "arrowdown", 0x28 },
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
            SendChecked((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(Native.INPUT)));
        }
    }
}
