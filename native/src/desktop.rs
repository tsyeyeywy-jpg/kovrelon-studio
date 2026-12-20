use crate::intent::{Action, link};
use std::{
    mem::{size_of, zeroed},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::Gdi::*,
    Storage::Xps::PrintWindow,
    UI::{Input::KeyboardAndMouse::*, Shell::ShellExecuteW, WindowsAndMessaging::*},
};

#[derive(Clone, Debug, PartialEq)]
pub struct Window {
    handle: isize,
    pid: u32,
    pub title: String,
}
fn describe(hwnd: HWND) -> Option<Window> {
    // Win32 retains no references to these buffers.
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0
            || pid == std::process::id()
            || IsWindowVisible(hwnd) == 0
            || GetWindow(hwnd, GW_OWNER) != null_mut()
        {
            return None;
        }
        let mut buf = [0u16; 1024];
        let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if n <= 0 {
            return None;
        }
        let mut affinity = 0;
        if GetWindowDisplayAffinity(hwnd, &mut affinity) != 0 && affinity != 0 {
            return None;
        }
        let title = String::from_utf16_lossy(&buf[..n as usize]);
        if title == "Program Manager" {
            return None;
        }
        Some(Window {
            handle: hwnd as isize,
            pid,
            title,
        })
    }
}
pub fn windows() -> Vec<Window> {
    unsafe extern "system" fn visit(hwnd: HWND, ctx: isize) -> i32 {
        if let Some(w) = describe(hwnd) {
            unsafe { (*(ctx as *mut Vec<Window>)).push(w) }
        }
        1
    }
    let mut out = vec![];
    // EnumWindows invokes the callback synchronously on this thread.
    unsafe {
        EnumWindows(Some(visit), (&mut out as *mut Vec<Window>) as isize);
    }
    out
}
impl Window {
    fn checked(&self) -> Result<HWND, String> {
        let hwnd = self.handle as HWND;
        if describe(hwnd).as_ref() != Some(self) {
            return Err(
                "The window or tab has changed. Refresh the list and select the window again.".into(),
            );
        }
        Ok(hwnd)
    }
    fn focus(&self) -> Result<HWND, String> {
        let h = self.checked()?;
        unsafe {
            if IsIconic(h) != 0 {
                ShowWindowAsync(h, SW_RESTORE);
            }
            SetForegroundWindow(h);
            for _ in 0..10 {
                if GetForegroundWindow() == h && IsIconic(h) == 0 {
                    return self.checked();
                }
                std::thread::sleep(std::time::Duration::from_millis(40));
            }
        }
        Err("Failed to confirm focus. Nothing entered.".into())
    }
    pub fn click(&self, original: &image::RgbImage, point: [f32; 2]) -> Result<String, String> {
        if !point.iter().all(|v| (0.0..1.0).contains(v)) {
            return Err("Point outside the window".into());
        }
        let hwnd = self.focus()?;
        let latest = self.capture()?;
        let (w, h) = original.dimensions();
        let (x, y) = ((point[0] * w as f32) as u32, (point[1] * h as f32) as u32);
        if !same_target(original, &latest, x, y) {
            return Err("The click area has changed. Take a new photo.".into());
        }
        unsafe {
            let mut rect: RECT = zeroed();
            if GetWindowRect(hwnd, &mut rect) == 0
                || rect.right - rect.left != w as i32
                || rect.bottom - rect.top != h as i32
            {
                return Err("The window size has changed".into());
            }
            let pt = POINT {
                x: rect.left + x as i32,
                y: rect.top + y as i32,
            };
            if GetAncestor(WindowFromPoint(pt), GA_ROOT) != hwnd || SetCursorPos(pt.x, pt.y) == 0 {
                return Err("The target is blocked by another window".into());
            }
            let mut at: POINT = zeroed();
            if GetCursorPos(&mut at) == 0
                || at.x != pt.x
                || at.y != pt.y
                || GetAncestor(WindowFromPoint(at), GA_ROOT) != hwnd
                || GetForegroundWindow() != self.checked()?
                || [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LBUTTON]
                    .iter()
                    .any(|k| GetAsyncKeyState(*k as i32) < 0)
            {
                return Err("The focus or cursor position has changed. Click cancelled.".into());
            }
            let inputs = [MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP].map(|flags| INPUT {
                r#type: INPUT_MOUSE,
                Anonymous: INPUT_0 {
                    mi: MOUSEINPUT {
                        dwFlags: flags,
                        ..zeroed()
                    },
                },
            });
            if SendInput(2, inputs.as_ptr(), size_of::<INPUT>() as i32) != 2 {
                return Err("Windows did not confirm the click".into());
            }
        }
        Ok("Click transferred. Take a new photo to check the result.".into())
    }
    pub fn capture(&self) -> Result<image::RgbImage, String> {
        let h = self.checked()?;
        // Print only the selected HWND. Never fall back to copying the desktop.
        unsafe {
            let mut rect: RECT = zeroed();
            if IsIconic(h) != 0 || GetWindowRect(h, &mut rect) == 0 {
                return Err("First maximize the window".into());
            }
            let (w, hgt) = (rect.right - rect.left, rect.bottom - rect.top);
            if w < 2 || hgt < 2 || w as i64 * hgt as i64 > 20_000_000 {
                return Err("Inappropriate window size".into());
            }
            let dc = GetDC(h);
            if dc.is_null() {
                return Err("Window not available".into());
            }
            let mem = CreateCompatibleDC(dc);
            let mut info: BITMAPINFO = zeroed();
            info.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
            info.bmiHeader.biWidth = w;
            info.bmiHeader.biHeight = -hgt;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            let mut pixels = null_mut();
            let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut pixels, null_mut(), 0);
            let mut result = None;
            if !mem.is_null() && !bmp.is_null() && !pixels.is_null() {
                let old = SelectObject(mem, bmp);
                if !old.is_null() && PrintWindow(h, mem, 2) != 0 {
                    GdiFlush();
                    let buf =
                        std::slice::from_raw_parts(pixels as *const u8, (w * hgt * 4) as usize);
                    let mut rgb = Vec::with_capacity(buf.len() / 4 * 3);
                    for p in buf.chunks_exact(4) {
                        rgb.extend_from_slice(&[p[2], p[1], p[0]])
                    }
                    if rgb.iter().any(|v| *v != 0) {
                        result = image::RgbImage::from_raw(w as u32, hgt as u32, rgb)
                    }
                }
                SelectObject(mem, old);
            }
            if !bmp.is_null() {
                DeleteObject(bmp);
            }
            if !mem.is_null() {
                DeleteDC(mem);
            }
            ReleaseDC(h, dc);
            self.checked()?;
            result.ok_or_else(|| "The window did not allow receiving a snapshot or returned an empty frame".into())
        }
    }
}
fn same_target(a: &image::RgbImage, b: &image::RgbImage, x: u32, y: u32) -> bool {
    if a.dimensions() != b.dimensions() || x >= a.width() || y >= a.height() {
        return false;
    }
    let mut changed = 0;
    for row in y.saturating_sub(18)..(y + 19).min(a.height()) {
        for col in x.saturating_sub(36)..(x + 37).min(a.width()) {
            if a.get_pixel(col, row)
                .0
                .iter()
                .zip(b.get_pixel(col, row).0)
                .any(|(l, r)| l.abs_diff(r) > 24)
            {
                changed += 1;
                if changed > 18 {
                    return false;
                }
            }
        }
    }
    true
}
fn key(vk: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}
fn send(w: &Window, inputs: &[INPUT]) -> Result<String, String> {
    let hwnd = w.focus()?;
    unsafe {
        if GetForegroundWindow() != hwnd
            || [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN]
                .iter()
                .any(|k| GetAsyncKeyState(*k as i32) < 0)
        {
            return Err("Check window focus and release modifier keys".into());
        }
        if SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            size_of::<INPUT>() as i32,
        ) != inputs.len() as u32
        {
            return Err("Windows did not validate all input. Check the window before retrying.".into());
        }
    }
    Ok(format!(
        "Windows accepted the input for \"{}\". Check the result in the window.",
        w.title
    ))
}
pub fn execute(a: &Action, target: Option<&Window>) -> Result<String, String> {
    let window = || target.ok_or_else(|| "Select the window under Computer Use".to_string());
    match a {
        Action::App(_) | Action::Site(_) => {
            let dest = match a {
                Action::App(exe) if matches!(*exe, "calc.exe" | "notepad.exe" | "explorer.exe") => {
                    let root = std::env::var("SystemRoot").map_err(|e| e.to_string())?;
                    if *exe == "explorer.exe" {
                        format!(r"{root}\{exe}")
                    } else {
                        format!(r"{root}\System32\{exe}")
                    }
                }
                Action::Site(url) => link(url)?,
                _ => return Err("Application not listed".into()),
            };
            let utf: Vec<u16> = dest.encode_utf16().chain([0]).collect();
            let status = unsafe {
                ShellExecuteW(
                    null_mut(),
                    null(),
                    utf.as_ptr(),
                    null(),
                    null(),
                    SW_SHOWNORMAL,
                )
            } as isize;
            if status <= 32 {
                return Err(format!("Windows did not open the address or program ({status})"));
            }
            Ok(if matches!(a, Action::Site(_)) {
                "The link is sent to the browser. Check the page loading and entering the code in your browser."
            } else {
                "Windows accepted the startup command."
            }
            .into())
        }
        Action::Focus => {
            window()?.focus()?;
            Ok("Window in the foreground".into())
        }
        Action::Page(down) => {
            let k = if *down { VK_NEXT } else { VK_PRIOR };
            send(
                window()?,
                &[
                    key(k, 0, KEYEVENTF_EXTENDEDKEY),
                    key(k, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP),
                ],
            )
        }
        Action::Type(text) => {
            if text.is_empty() || text.chars().any(char::is_control) || text.chars().count() > 1000
            {
                return Err("Entry requires one line of up to 1000 characters".into());
            }
            let events = text
                .encode_utf16()
                .flat_map(|u| {
                    [
                        key(0, u, KEYEVENTF_UNICODE),
                        key(0, u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP),
                    ]
                })
                .collect::<Vec<_>>();
            send(window()?, &events)
        }
        _ => Err("Action not available".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn changed_target() {
        let a = image::RgbImage::new(80, 80);
        let b = image::RgbImage::from_pixel(80, 80, image::Rgb([0, 120, 0]));
        assert!(same_target(&a, &a, 40, 40));
        assert!(!same_target(&a, &b, 40, 40));
        assert!(!same_target(&a, &a, 80, 40));
    }
    #[test]
    fn no_blind_input() {
        assert!(execute(&Action::Page(true), None).is_err());
        assert!(execute(&Action::Type("X".into()), None).is_err());
        assert!(execute(&Action::App("other.exe"), None).is_err());
    }
    #[test]
    #[ignore]
    fn live_windows() {
        let w = windows();
        assert!(!w.is_empty());
        assert!(w.iter().any(|w| w.checked().is_ok()));
    }
}
