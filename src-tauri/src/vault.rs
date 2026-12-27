//! Machines: the window's relay keys (the key that names this Mac on the relay, its sealing key pair
//! and the public keys of the machines it trusts), kept in the login Keychain instead of the window's
//! own storage. The window owns the format; Rust only checks that it is a small JSON object.

use security_framework::passwords::{get_generic_password, set_generic_password};

const SERVICE: &str = "Spaera Machines";
const MAX_BYTES: usize = 64 * 1024;
// errSecItemNotFound
const NOT_FOUND: i32 = -25300;

fn account() -> &'static str {
    if crate::demo::is_demo() {
        "relay-demo"
    } else {
        "relay"
    }
}

pub fn read() -> Result<Option<String>, String> {
    match get_generic_password(SERVICE, account()) {
        Ok(bytes) => Ok(String::from_utf8(bytes).ok().filter(|text| valid(text))),
        Err(error) if error.code() == NOT_FOUND => Ok(None),
        Err(error) => Err(format!("Spaera could not read its Machines keys from the Keychain ({error}).")),
    }
}

pub fn write(value: &str) -> Result<(), String> {
    if !valid(value) {
        return Err("Spaera refused to save keys it does not recognise.".into());
    }
    set_generic_password(SERVICE, account(), value.as_bytes()).map_err(|error| format!("Spaera could not save its Machines keys to the Keychain ({error})."))
}

pub fn valid(value: &str) -> bool {
    value.len() <= MAX_BYTES && serde_json::from_str::<serde_json::Value>(value).map(|parsed| parsed.is_object()).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::valid;

    #[test]
    fn only_small_json_objects_are_kept() {
        assert!(valid(r#"{"accountKey":"x"}"#));
        assert!(!valid("[]"));
        assert!(!valid("not json"));
        assert!(!valid(&format!(r#"{{"x":"{}"}}"#, "a".repeat(70_000))));
    }
}
