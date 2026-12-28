//! ATS-TMS desktop shell: pure parser for the Bridge handshake file.
//!
//! The Bridge publishes `<ATS_DATA_DIR>/bridge-handshake.json` (ATS-110)
//! with the ACTUAL bound port, which may be a random fallback port after a
//! port conflict. The Tauri frontend must never guess the default port; it asks Rust for
//! the handshake port via `bridge_port()`.
//!
//! Deliberately dependency-free so `rustc --test src-tauri/tests/handshake.rs`
//! can test it standalone without building the tauri crate tree.

/// Extract the integer `port` field from a handshake JSON document.
///
/// A minimal scanner is used on purpose: the handshake is written by our own
/// Bridge (`JSON.stringify(record, null, 2)`), and this function only needs
/// one integer field without pulling in a JSON parser. Wrong schema or a
/// non-integer port yields `None` -> the frontend shows a clear diagnostic.
pub fn parse_handshake_port(text: &str) -> Option<u16> {
    if !text.contains("\"schema\"") || !text.contains("\"port\"") {
        return None;
    }
    let key = "\"port\"";
    let start = text.find(key)? + key.len();
    let rest = text[start..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() || digits.len() > 5 {
        return None;
    }
    let port: u32 = digits.parse().ok()?;
    if (1..=65535).contains(&port) {
        Some(port as u16)
    } else {
        None
    }
}
