Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class DpiSet {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int a);
  [DllImport("shcore.dll")] public static extern int GetProcessDpiAwareness(IntPtr h, out int a);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public static string Try() {
    bool ctx = false;
    try { ctx = SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception e) { return "ctx-throw " + e.Message; }
    int hr = -1;
    if (!ctx) {
      try { hr = SetProcessDpiAwareness(2); } catch (Exception e) { return "aware-throw " + e.Message; }
      if (hr != 0) SetProcessDPIAware();
    }
    int a;
    GetProcessDpiAwareness(IntPtr.Zero, out a);
    return "ctxOk=" + ctx + " hr=" + hr + " process=" + a + " cx=" + GetSystemMetrics(0) + " cy=" + GetSystemMetrics(1);
  }
}
'@
[DpiSet]::Try()
Add-Type -AssemblyName System.Windows.Forms
$s = [System.Windows.Forms.Screen]::PrimaryScreen
"bounds=$($s.Bounds.Width)x$($s.Bounds.Height)"
