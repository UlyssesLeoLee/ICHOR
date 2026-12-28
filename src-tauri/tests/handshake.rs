//! Standalone unit test: `rustc --test src-tauri/tests/handshake.rs -o /tmp/handshake-test && /tmp/handshake-test`
#[path = "../src/handshake.rs"]
mod handshake;

#[test]
fn reads_actual_port_including_random_fallback() {
    let json = r#"{
  "schema": 1,
  "port": 53107,
  "pid": 1234,
  "host": "127.0.0.1",
  "startedAt": "2026-12-28T00:00:00.000Z",
  "requestedPort": 4100,
  "fallback": { "requestedPort": 4100, "reason": "port-conflict" }
}"#;
    assert_eq!(handshake::parse_handshake_port(json), Some(53107));
}

#[test]
fn refuses_missing_schema_invalid_or_out_of_range_port() {
    assert_eq!(handshake::parse_handshake_port(r#"{"port": 4100}"#), None);
    assert_eq!(handshake::parse_handshake_port(r#"{"schema": 1, "port": "4100"}"#), None);
    assert_eq!(handshake::parse_handshake_port(r#"{"schema": 1, "port": 70000}"#), None);
    assert_eq!(handshake::parse_handshake_port(r#"{"schema": 1, "port": 0}"#), None);
    assert_eq!(handshake::parse_handshake_port(""), None);
}
