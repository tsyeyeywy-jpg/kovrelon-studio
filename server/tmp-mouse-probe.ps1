Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class MouseProbe {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll", SetLastError = true, EntryPoint = "SendInput")] public static extern uint SendInput2(uint n, INPUT2[] inputs, int size);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }

  [StructLayout(LayoutKind.Explicit)]
  public struct INPUT2 {
    [FieldOffset(0)] public uint type;
    [FieldOffset(8)] public MOUSEINPUT mi;
  }

  public static string Probe() {
    SetProcessDpiAwarenessContext(new IntPtr(-4));
    int size1 = Marshal.SizeOf(typeof(INPUT));
    int size2 = Marshal.SizeOf(typeof(INPUT2));
    int sizeM = Marshal.SizeOf(typeof(MOUSEINPUT));
    POINT p;
    GetCursorPos(out p);
    int ox = p.X, oy = p.Y;
    int tx = Math.Min(ox + 80, GetSystemMetrics(0) - 20);
    int ty = oy;
    // Current layout: SetCursorPos + SendInput down/up without absolute move
    SetCursorPos(tx, ty);
    Thread.Sleep(30);
    var list = new INPUT[2];
    list[0].type = 0;
    list[0].U.mi.dwFlags = 0x0002;
    list[1].type = 0;
    list[1].U.mi.dwFlags = 0x0004;
    uint n = SendInput(2, list, Marshal.SizeOf(typeof(INPUT)));
    int err = Marshal.GetLastWin32Error();
    GetCursorPos(out p);
    int afterX = p.X, afterY = p.Y;
    // Explicit layout absolute move back
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    int ax = (int)((ox - vx) * 65535.0 / Math.Max(1, vw - 1));
    int ay = (int)((oy - vy) * 65535.0 / Math.Max(1, vh - 1));
    var back = new INPUT2();
    back.type = 0;
    back.mi.dx = ax;
    back.mi.dy = ay;
    back.mi.dwFlags = 0x0001 | 0x8000 | 0x4000;
    uint n2 = SendInput2(1, new INPUT2[] { back }, Marshal.SizeOf(typeof(INPUT2)));
    int err2 = Marshal.GetLastWin32Error();
    Thread.Sleep(40);
    GetCursorPos(out p);
    return "sizeSeq=" + size1 + " sizeExplicit=" + size2 + " mouse=" + sizeM
      + " from=" + ox + "," + oy + " target=" + tx + "," + ty
      + " afterSet+click=" + afterX + "," + afterY + " send=" + n + " err=" + err
      + " backSend=" + n2 + " err2=" + err2 + " final=" + p.X + "," + p.Y
      + " virt=" + vx + "," + vy + " " + vw + "x" + vh;
  }
}
'@
[MouseProbe]::Probe()
