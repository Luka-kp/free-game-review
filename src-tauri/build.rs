fn main() {
    // Release builds embed the read-only key for the private updates repo.
    // It lives outside the repo (~/.free-game-review/update-token.txt) or in
    // FGR_UPDATE_TOKEN, so it is never committed. Without it, updates are off.
    println!("cargo:rerun-if-env-changed=FGR_UPDATE_TOKEN");
    let file = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .map(|home| std::path::Path::new(&home).join(".free-game-review").join("update-token.txt"));
    if let Ok(file) = &file {
        println!("cargo:rerun-if-changed={}", file.display());
    }
    let token = std::env::var("FGR_UPDATE_TOKEN")
        .ok()
        .or_else(|| std::fs::read_to_string(file.ok()?).ok())
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty());
    if let Some(token) = token {
        println!("cargo:rustc-env=FGR_UPDATE_TOKEN={token}");
    }

    tauri_build::build()
}
