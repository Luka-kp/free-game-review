// HTTP for chess.com's public API and for updates.

use serde::Serialize;
use std::time::Duration;
use tauri::State;

pub struct Http {
    pub client: reqwest::Client,
}

impl Http {
    pub fn new(version: &str) -> Self {
        let builder = reqwest::Client::builder()
            .user_agent(format!("FreeGameReview/{version}"))
            .connect_timeout(Duration::from_secs(15));
        // Android has no system certificate store reachable from here, so use
        // Mozilla's root certificates there.
        #[cfg(target_os = "android")]
        let builder = {
            let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
            let tls = rustls::ClientConfig::builder().with_root_certificates(roots).with_no_client_auth();
            builder.tls_backend_preconfigured(tls)
        };
        Http { client: builder.build().expect("HTTP client") }
    }
}

#[derive(Serialize)]
pub struct HttpResponse {
    status: u16,
    body: String,
}

/// GET a chess.com API URL. Only api.chess.com is reachable through this.
#[tauri::command]
pub async fn chesscom_get(state: State<'_, Http>, url: String) -> Result<HttpResponse, String> {
    if !url.starts_with("https://api.chess.com/") {
        return Err("Only chess.com's API can be fetched.".into());
    }
    let res = state
        .client
        .get(&url)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| "Could not reach chess.com. Check your internet connection.".to_string())?;
    let status = res.status().as_u16();
    let body = res.text().await.map_err(|_| "chess.com's answer was cut off. Try again.".to_string())?;
    Ok(HttpResponse { status, body })
}
