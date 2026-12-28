use std::path::Path;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(target_os = "windows")]
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const VALUE_NAME: &str = "InstantDownloadManagerFree";

/// Queries whether the Windows Run registry entry is currently configured.
pub fn is_startup_enabled() -> bool {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};

        let status = Command::new("reg")
            .args(["query", RUN_KEY, "/v", VALUE_NAME])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status();

        return status.map(|s| s.success()).unwrap_or(false);
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// Enables or disables launching Instant Download Manager Free on Windows startup
/// via `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`.
pub fn set_startup_enabled(enabled: bool, start_minimized: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        if !enabled {
            let output = Command::new("reg")
                .args(["delete", RUN_KEY, "/v", VALUE_NAME, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Failed to update startup registry key: {e}"))?;
            // Exit code 1 simply means the value didn't exist yet — treat as success.
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).to_lowercase();
                if !stderr.contains("unable to find") && !stderr.contains("cannot find") {
                    return Err(format!(
                        "Failed to remove startup entry: {}",
                        stderr.trim()
                    ));
                }
            }
            return Ok(());
        }

        let exe = std::env::current_exe()
            .map_err(|e| format!("Could not determine executable path: {e}"))?;
        let exe_str = exe.to_string_lossy();
        let command_value = if start_minimized {
            format!("\"{exe_str}\" --minimized")
        } else {
            format!("\"{exe_str}\"")
        };

        let output = Command::new("reg")
            .args([
                "add",
                RUN_KEY,
                "/v",
                VALUE_NAME,
                "/t",
                "REG_SZ",
                "/d",
                &command_value,
                "/f",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed to register startup entry: {e}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("Registry update failed: {}", stderr.trim()));
        }

        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (enabled, start_minimized);
        Ok(())
    }
}

/// Launches a file with its default OS handler (native shell open).
pub fn open_file_native(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err(format!("File not found on disk: {}", path.display()));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        // `explorer.exe <path>` delegates cleanly to ShellExecute with no quoting/console issues.
        Command::new("explorer.exe")
            .arg(path)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
        return Ok(());
    }
}

/// Opens the containing folder in the OS file manager and selects the file if it exists.
pub fn open_folder_native(path: &Path, fallback_dir: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        if path.exists() {
            let select_arg = format!("/select,{}", path.to_string_lossy());
            Command::new("explorer.exe")
                .arg(select_arg)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Failed to open folder: {e}"))?;
        } else if fallback_dir.exists() {
            Command::new("explorer.exe")
                .arg(fallback_dir)
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Failed to open folder: {e}"))?;
        } else {
            return Err(format!("Folder not found: {}", fallback_dir.display()));
        }
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let target = if fallback_dir.exists() {
            fallback_dir
        } else {
            path.parent().unwrap_or(fallback_dir)
        };
        open_file_native(target)
    }
}

/// Opens an external HTTP/HTTPS URL in the user's default web browser.
pub fn open_url_native(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http:// and https:// URLs can be opened.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
        return Ok(());
    }
}
