fn main() {
    // Generate an `allow-$command`/`deny-$command` ACL permission for every
    // command exposed to the UI. Remote (server-hosted) webviews are denied
    // custom commands by Tauri unless a capability explicitly grants them.
    let attributes = tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_server_url",
            "set_server_url",
            "clear_server_url",
            "get_recent_servers",
            "clear_recent_servers",
            "probe_instance",
            "open_server",
            "switch_server",
            "notify",
        ]),
    );
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
