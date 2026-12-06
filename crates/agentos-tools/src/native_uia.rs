//! Windows UI Automation via COM (feature `native_uia`).
//! Not used for the VM browser path — host desktop accessibility only.

use super::uia::{UiaError, UiaSnapshot};

#[cfg(all(windows, feature = "native_uia"))]
use super::uia::UiaNode;

/// Capture host UI Automation nodes when compiled with `native_uia` on Windows.
pub fn capture_host_uia() -> Result<UiaSnapshot, UiaError> {
    #[cfg(all(windows, feature = "native_uia"))]
    {
        return capture_foreground();
    }
    #[cfg(not(all(windows, feature = "native_uia")))]
    {
        Err(UiaError::Denied)
    }
}

#[cfg(all(windows, feature = "native_uia"))]
fn capture_foreground() -> Result<UiaSnapshot, UiaError> {
    use windows::core::BSTR;
    use windows::Win32::Foundation::{BOOL, HWND};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, IUIAutomationElement};
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|_| UiaError::Denied)?;
        let hwnd: HWND = GetForegroundWindow();
        if hwnd == HWND::default() {
            return Err(UiaError::Denied);
        }
        let root: IUIAutomationElement = automation
            .ElementFromHandle(hwnd)
            .map_err(|_| UiaError::Denied)?;
        let name: BSTR = root.CurrentName().unwrap_or_default();
        let name = name.to_string();
        let password = root.CurrentIsPassword().unwrap_or(BOOL(0)) == true;
        let enabled = root.CurrentIsEnabled().unwrap_or(BOOL(1)) == true;
        Ok(UiaSnapshot::from_nodes(
            1,
            vec![UiaNode {
                snapshot_id: 1,
                node_id: 1,
                role: "window".into(),
                name,
                enabled,
                password,
            }],
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feature_off_denies() {
        if !cfg!(feature = "native_uia") {
            assert_eq!(capture_host_uia().unwrap_err(), UiaError::Denied);
        }
    }
}
