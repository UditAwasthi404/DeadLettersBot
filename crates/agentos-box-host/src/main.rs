use std::net::SocketAddr;

#[tokio::main]
async fn main() -> Result<(), String> {
    let port: u16 = std::env::var("AGENTOS_BOX_HOST_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8788);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let database_url = std::env::var("DATABASE_URL").ok();
    eprintln!("agentos-box-host listening on http://{addr}");
    agentos_box_host::serve(addr, database_url).await
}
