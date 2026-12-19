Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class DpiQ {
  [DllImport("user32.dll")] public static extern IntPtr GetThreadDpiAwarenessContext();
  [DllImport("user32.dll")] public static extern int GetAwarenessFromDpiAwarenessContext(IntPtr c);
  [DllImport("shcore.dll")] public static extern int GetProcessDpiAwareness(IntPtr h, out int a);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  public static string Q() {
    int a;
    GetProcessDpiAwareness(IntPtr.Zero, out a);
    var c = GetThreadDpiAwarenessContext();
    return "process=" + a + " threadCtx=" + c.ToInt64() + " awareness=" + GetAwarenessFromDpiAwarenessContext(c)
      + " cx=" + GetSystemMetrics(0) + " cy=" + GetSystemMetrics(1)
      + " vx=" + GetSystemMetrics(76) + " vy=" + GetSystemMetrics(77)
      + " vw=" + GetSystemMetrics(78) + " vh=" + GetSystemMetrics(79);
  }
}
'@
[DpiQ]::Q()
Add-Type -AssemblyName System.Windows.Forms
$s = [System.Windows.Forms.Screen]::PrimaryScreen
"bounds=$($s.Bounds.Width)x$($s.Bounds.Height) at $($s.Bounds.X),$($s.Bounds.Y)"
