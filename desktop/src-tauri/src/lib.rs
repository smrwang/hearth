use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_notification::{Action, ActionType, NotificationExt};
use url::Url;

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const STATE_FILE: &str = "shell-state.json";
const RECENTS_LIMIT: usize = 8;
const REMOTE_LABEL: &str = "hearth";
const CONNECT_LABEL: &str = "connect";
const WINDOW_TITLE: &str = "Hearth";
const WINDOW_WIDTH: f64 = 1280.0;
const WINDOW_HEIGHT: f64 = 800.0;
const MIN_WINDOW_WIDTH: f64 = 360.0;
const MIN_WINDOW_HEIGHT: f64 = 600.0;
const MAX_INSTANCE_BYTES: u64 = 512 * 1024;
const MAX_INVITE_CHARS: usize = 200;
const NOTIFICATION_ACTION_TYPE: &str = "hearth-open";

/// Injected into the remote server webview before any page script runs. It is
/// installed on the window builder, so it is re-applied on top-level
/// navigations within the server origin. Calls use the public Tauri global
/// (`withGlobalTauri: true`) and look it up lazily, because our script and
/// Tauri's own bootstrap script may run in either order.
const REMOTE_INIT_SCRIPT: &str = r#"
(function () {
  if (window.__HEARTH_DESKTOP_BRIDGE__) return;
  try {
    Object.defineProperty(window, "__HEARTH_DESKTOP_BRIDGE__", { value: true });
  } catch (_) {}

  function call(command, args) {
    var tauri = window.__TAURI__;
    if (tauri && tauri.core && typeof tauri.core.invoke === "function") {
      return tauri.core.invoke(command, args || {});
    }
    if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === "function") {
      return window.__TAURI_INTERNALS__.invoke(command, args || {});
    }
    return Promise.reject(new Error("Hearth desktop bridge is not ready"));
  }

  window.hearthShell = Object.freeze({
    notify: function (title, body, link) {
      return call("notify", {
        title: title == null ? "Hearth" : String(title),
        body: body == null ? "" : String(body),
        link: link == null ? null : String(link)
      });
    },
    switchServer: function () {
      return call("switch_server");
    }
  });
})();
"#;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct RecentServer {
    server_url: String,
    name: Option<String>,
    registration: Option<String>,
    last_used_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct ShellState {
    server_url: Option<String>,
    recents: Vec<RecentServer>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct InstanceWire {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    logo: Option<String>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    registration: Option<String>,
    #[serde(default, alias = "invite_required")]
    invite_required: Option<bool>,
    #[serde(default, alias = "min_client_version")]
    min_client_version: Option<String>,
    #[serde(default)]
    announcement: Option<String>,
    #[serde(default)]
    features: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstanceInfo {
    server_url: String,
    name: String,
    description: String,
    logo: Option<String>,
    version: Option<String>,
    registration: String,
    invite_required: bool,
    min_client_version: Option<String>,
    announcement: Option<String>,
    features: Vec<String>,
}

fn clean_text(value: Option<String>, max_chars: usize) -> Option<String> {
    value.and_then(|raw| {
        let cleaned: String = raw
            .trim()
            .chars()
            .filter(|ch| !ch.is_control() || *ch == '\n' || *ch == '\t')
            .take(max_chars)
            .collect();
        let trimmed = cleaned.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

fn is_loopback_host(url: &Url) -> bool {
    let host = match url.host_str() {
        Some(host) => host.trim_matches(['[', ']']).to_ascii_lowercase(),
        None => return false,
    };
    if host == "localhost" || host.ends_with(".localhost") {
        return true;
    }
    match url.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        _ => false,
    }
}

/// Accepts https anywhere, and http only for loopback development servers.
/// Removes a trailing slash so the stored address and deep-link `u` value are
/// canonical. A path prefix is preserved for reverse-proxy sub-path deploys.
fn normalize_server_url(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("请输入 Hearth 服务器地址。".into());
    }
    let parsed = Url::parse(trimmed).map_err(|_| {
        "地址格式不正确，请填写完整地址，例如 https://chat.example.com。".to_string()
    })?;

    match parsed.scheme() {
        "https" => {}
        "http" => {
            if !is_loopback_host(&parsed) {
                return Err("公网服务器请使用 https；http 仅用于本机调试地址。".into());
            }
        }
        _ => return Err("仅支持 http(s) 服务器地址。".into()),
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("服务器地址里不要包含用户名或密码。".into());
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err("服务器地址里不要带 ? 参数或 # 片段，请单独粘贴连接链接。".into());
    }
    if parsed.host_str().is_none() {
        return Err("服务器地址缺少主机名。".into());
    }

    let normalized = parsed.as_str().trim_end_matches('/').to_string();
    if normalized.is_empty() {
        return Err("服务器地址格式不正确。".into());
    }
    Ok(normalized)
}

fn should_allow_navigation(
    scheme: &str,
    host: Option<&str>,
    port: Option<u16>,
    url: &Url,
) -> bool {
    url.scheme() == scheme
        && url.host_str() == host
        && url.port_or_known_default() == port
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("读取应用数据目录失败：{err}"))?;
    fs::create_dir_all(&dir).map_err(|err| format!("创建应用数据目录失败：{err}"))?;
    Ok(dir.join(STATE_FILE))
}

/// Missing or damaged local state must never prevent the connection page from
/// opening, so a malformed file falls back to an empty profile.
fn load_state(app: &AppHandle) -> Result<ShellState, String> {
    let path = state_path(app)?;
    match fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<ShellState>(&text) {
            Ok(state) => Ok(state),
            Err(err) => {
                eprintln!("Hearth: ignoring malformed local state: {err}");
                Ok(ShellState::default())
            }
        },
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(ShellState::default()),
        Err(err) => Err(format!("读取本地连接记录失败：{err}")),
    }
}

fn save_state(app: &AppHandle, state: &ShellState) -> Result<(), String> {
    let path = state_path(app)?;
    let json = serde_json::to_string_pretty(state)
        .map_err(|err| format!("生成本地连接记录失败：{err}"))?;
    fs::write(&path, json).map_err(|err| format!("保存本地连接记录失败：{err}"))
}

fn remember_server(
    app: &AppHandle,
    base: &str,
    name: Option<String>,
    registration: Option<String>,
) -> Result<(), String> {
    let mut state = load_state(app)?;
    let previous = state
        .recents
        .iter()
        .position(|recent| recent.server_url == base)
        .map(|index| state.recents.remove(index));
    let (previous_name, previous_registration) = previous
        .map(|recent| (recent.name, recent.registration))
        .unwrap_or((None, None));

    let entry = RecentServer {
        server_url: base.to_string(),
        name: clean_text(name, 160).or_else(|| clean_text(previous_name, 160)),
        registration: clean_text(registration, 32)
            .or_else(|| clean_text(previous_registration, 32)),
        last_used_at: now_unix(),
    };
    state.recents.insert(0, entry);
    state.recents.truncate(RECENTS_LIMIT);
    state.server_url = Some(base.to_string());
    save_state(app, &state)
}

fn window_icon() -> Result<tauri::image::Image<'static>, String> {
    tauri::image::Image::from_bytes(include_bytes!("../icons/128x128.png"))
        .map_err(|err| format!("加载应用图标失败：{err}"))
}

fn open_remote_window(app: &AppHandle, server_url: &str, invite: Option<&str>) -> Result<(), String> {
    let base = normalize_server_url(server_url)?;
    let mut target = Url::parse(&format!("{base}/"))
        .map_err(|err| format!("服务器地址格式不正确：{err}"))?;

    if let Some(code) = invite.map(str::trim).filter(|code| !code.is_empty()) {
        if code.chars().count() > MAX_INVITE_CHARS {
            return Err("邀请码过长，请使用服务器提供的原始连接链接。".into());
        }
        target.query_pairs_mut().append_pair("invite", code);
    }

    if let Some(existing) = app.get_webview_window(REMOTE_LABEL) {
        let _ = existing.close();
    }

    let scheme = target.scheme().to_string();
    let host = target.host_str().map(str::to_string);
    let port = target.port_or_known_default();

    WebviewWindowBuilder::new(app, REMOTE_LABEL, WebviewUrl::External(target))
        .title(WINDOW_TITLE)
        .icon(window_icon()?)
        .map_err(|err| format!("设置窗口图标失败：{err}"))?
        .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
        .min_inner_size(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
        .center()
        .initialization_script(REMOTE_INIT_SCRIPT)
        .on_navigation(move |url| should_allow_navigation(&scheme, host.as_deref(), port, url))
        .build()
        .map_err(|err| format!("创建服务器窗口失败：{err}"))?;

    if let Some(connect) = app.get_webview_window(CONNECT_LABEL) {
        let _ = connect.close();
    }
    Ok(())
}

fn open_connect_window(app: &AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(CONNECT_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(app, CONNECT_LABEL, WebviewUrl::App("index.html".into()))
        .title(WINDOW_TITLE)
        .icon(window_icon()?)
        .map_err(|err| format!("设置窗口图标失败：{err}"))?
        .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
        .min_inner_size(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
        .center()
        .build()
        .map_err(|err| format!("创建连接窗口失败：{err}"))?;
    Ok(())
}

#[tauri::command]
fn get_server_url(app: AppHandle) -> Result<Option<String>, String> {
    let saved = load_state(&app)?.server_url;
    Ok(saved.filter(|value| normalize_server_url(value).is_ok()))
}

#[tauri::command(rename_all = "snake_case")]
fn set_server_url(
    app: AppHandle,
    server_url: String,
    name: Option<String>,
    registration: Option<String>,
) -> Result<String, String> {
    let base = normalize_server_url(&server_url)?;
    remember_server(&app, &base, name, registration)?;
    Ok(base)
}

#[tauri::command]
fn clear_server_url(app: AppHandle) -> Result<(), String> {
    let mut state = load_state(&app)?;
    state.server_url = None;
    save_state(&app, &state)
}

#[tauri::command]
fn get_recent_servers(app: AppHandle) -> Result<Vec<RecentServer>, String> {
    Ok(load_state(&app)?.recents)
}

#[tauri::command]
fn clear_recent_servers(app: AppHandle) -> Result<(), String> {
    let mut state = load_state(&app)?;
    state.recents.clear();
    save_state(&app, &state)
}

fn request_error_message(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "连接服务器超时，请检查地址与网络后重试。".to_string()
    } else if err.is_connect() {
        "连不上这个服务器，请检查地址、端口与网络。".to_string()
    } else if err.is_redirect() {
        "服务器重定向次数过多，请检查地址是否正确。".to_string()
    } else {
        format!("请求服务器失败：{err}")
    }
}

#[tauri::command(rename_all = "snake_case")]
fn probe_instance(server_url: String) -> Result<InstanceInfo, String> {
    let base = normalize_server_url(&server_url)?;
    let endpoint = format!("{base}/api/v1/instance");
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::limited(3))
        .user_agent(format!("Hearth-Desktop/{APP_VERSION}"))
        .build()
        .map_err(|err| format!("初始化网络客户端失败：{err}"))?;

    let response = client
        .get(&endpoint)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .map_err(|err| request_error_message(&err))?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "服务器返回 HTTP {}，这似乎不是可用的 Hearth 服务。",
            status.as_u16()
        ));
    }
    if let Some(length) = response.content_length() {
        if length > MAX_INSTANCE_BYTES {
            return Err("服务器实例信息过大，已停止解析。".into());
        }
    }

    let mut body = Vec::new();
    response
        .take(MAX_INSTANCE_BYTES + 1)
        .read_to_end(&mut body)
        .map_err(|err| format!("读取服务器实例信息失败：{err}"))?;
    if body.len() as u64 > MAX_INSTANCE_BYTES {
        return Err("服务器实例信息过大，已停止解析。".into());
    }

    let wire: InstanceWire = serde_json::from_slice(&body)
        .map_err(|_| "服务器响应不是有效的 Hearth 实例信息。".to_string())?;
    let name = clean_text(wire.name, 160)
        .ok_or_else(|| "服务器响应缺少站点名称，可能不是可用的 Hearth 服务。".to_string())?;

    let registration = wire
        .registration
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let registration = if matches!(registration.as_str(), "open" | "invite" | "approval" | "closed")
    {
        registration
    } else {
        "unknown".to_string()
    };

    let logo = wire.logo.and_then(|value| {
        let trimmed = value.trim().to_string();
        match Url::parse(&trimmed) {
            Ok(url) if url.scheme() == "https" || url.scheme() == "http" => Some(trimmed),
            _ => None,
        }
    });

    Ok(InstanceInfo {
        server_url: base,
        name,
        description: clean_text(wire.description, 600).unwrap_or_default(),
        logo,
        version: clean_text(wire.version, 64),
        registration,
        invite_required: wire.invite_required.unwrap_or(false),
        min_client_version: clean_text(wire.min_client_version, 64),
        announcement: clean_text(wire.announcement, 500),
        features: wire
            .features
            .into_iter()
            .filter_map(|feature| clean_text(Some(feature), 40))
            .take(24)
            .collect(),
    })
}

#[tauri::command(rename_all = "snake_case")]
fn open_server(app: AppHandle, server_url: String, invite: Option<String>) -> Result<(), String> {
    let base = normalize_server_url(&server_url)?;
    remember_server(&app, &base, None, None)?;
    open_remote_window(&app, &base, invite.as_deref())
}

#[tauri::command]
fn switch_server(app: AppHandle) -> Result<(), String> {
    open_connect_window(&app)?;
    if let Some(remote) = app.get_webview_window(REMOTE_LABEL) {
        if let Err(err) = remote.close() {
            eprintln!("Hearth: closing remote window failed after opening connect: {err}");
        }
    }
    Ok(())
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String, link: Option<String>) -> Result<(), String> {
    let title = clean_text(Some(title), 120).unwrap_or_else(|| "Hearth".to_string());
    let body = clean_text(Some(body), 600).unwrap_or_else(|| "你有一条新的 Hearth 通知。".to_string());
    let pending_link = clean_text(link, 500);
    let id = NEXT_NOTIFICATION_ID.fetch_add(1, Ordering::Relaxed);
    let id = if id <= 0 {
        NEXT_NOTIFICATION_ID.store(2, Ordering::Relaxed);
        1
    } else {
        id
    };
    if let Some(link) = pending_link.as_ref() {
        if let Ok(mut pending) = pending_notification_links().lock() {
            pending.insert(id, link.clone());
        }
    }

    let mut builder = app
        .notification()
        .builder()
        .id(id)
        .title(title)
        .body(body);
    if pending_link.is_some() {
        builder = builder.action_type_id(NOTIFICATION_ACTION_TYPE);
    }
    match builder.show() {
        Ok(()) => Ok(()),
        Err(err) => {
            if let Ok(mut pending) = pending_notification_links().lock() {
                pending.remove(&id);
            }
            Err(format!("发送系统通知失败：{err}"))
        }
    }
}

fn pending_notification_links() -> &'static Mutex<HashMap<i32, String>> {
    static PENDING: OnceLock<Mutex<HashMap<i32, String>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

static NEXT_NOTIFICATION_ID: AtomicI32 = AtomicI32::new(1);

/// A notification link may be a path relative to the configured server (for
/// example `/post/1`). It is resolved against the server base and only used
/// when it stays on the same scheme/host/port as that server. This keeps the
/// link-click path aligned with the webview navigation allow-list.
fn notification_link_target(server_url: &str, link: &str) -> Option<Url> {
    let base = normalize_server_url(server_url).ok()?;
    let base_url = Url::parse(&format!("{base}/")).ok()?;
    let target = base_url.join(link.trim()).ok()?;
    if target.scheme() != base_url.scheme()
        || target.host_str() != base_url.host_str()
        || target.port_or_known_default() != base_url.port_or_known_default()
    {
        return None;
    }
    if target.scheme() != "https" && target.scheme() != "http" {
        return None;
    }
    Some(target)
}

fn open_notification_link(app: &AppHandle, link: &str) -> Result<(), String> {
    let state = load_state(app)?;
    let server_url = state
        .server_url
        .filter(|value| normalize_server_url(value).is_ok())
        .ok_or_else(|| "没有可用的服务器地址".to_string())?;
    let target = notification_link_target(&server_url, link)
        .ok_or_else(|| "通知链接不在当前服务器范围内".to_string())?;
    let remote = app
        .get_webview_window(REMOTE_LABEL)
        .ok_or_else(|| "服务器窗口尚未打开".to_string())?;
    let _ = remote.unminimize();
    let _ = remote.show();
    let _ = remote.set_focus();
    let literal = serde_json::to_string(target.as_str())
        .map_err(|err| format!("序列化通知链接失败：{err}"))?;
    remote
        .eval(&format!("window.location.assign({literal});"))
        .map_err(|err| format!("在服务器窗口中打开通知链接失败：{err}"))
}

fn register_notification_actions(app: &AppHandle) {
    let action_type = ActionType::builder(NOTIFICATION_ACTION_TYPE)
        .actions(vec![Action::builder("open", "打开 Hearth").build()])
        .build();
    if let Err(err) = app.notification().register_action_types(vec![action_type]) {
        eprintln!("Hearth: registering notification actions failed: {err}");
    }

    let action_app = app.clone();
    if let Err(err) = app.notification().on_action(move |performed| {
        if performed.action_id() != "tap" && performed.action_id() != "open" {
            return;
        }
        let Some(notification) = performed.notification() else {
            return;
        };
        let link = pending_notification_links()
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&notification.id()));
        if let Some(link) = link {
            if let Err(err) = open_notification_link(&action_app, &link) {
                eprintln!("Hearth: notification link action failed: {err}");
            }
        }
    }) {
        eprintln!("Hearth: registering notification action handler failed: {err}");
    }
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            get_server_url,
            set_server_url,
            clear_server_url,
            get_recent_servers,
            clear_recent_servers,
            probe_instance,
            open_server,
            switch_server,
            notify
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            register_notification_actions(&handle);
            let saved = load_state(&handle)
                .ok()
                .and_then(|state| state.server_url)
                .filter(|value| normalize_server_url(value).is_ok());

            let boot = match saved {
                Some(base) => open_remote_window(&handle, &base, None),
                None => open_connect_window(&handle),
            };

            if let Err(err) = boot {
                eprintln!("Hearth: startup window fallback: {err}");
                open_connect_window(&handle)
                    .map_err(std::io::Error::other)?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Hearth desktop");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn server_url_accepts_https_and_loopback_http() {
        assert_eq!(
            normalize_server_url("  https://chat.example.com/ ").unwrap(),
            "https://chat.example.com"
        );
        assert_eq!(
            normalize_server_url("https://example.com/hearth/").unwrap(),
            "https://example.com/hearth"
        );
        assert_eq!(
            normalize_server_url("http://localhost:8765/").unwrap(),
            "http://localhost:8765"
        );
        assert_eq!(
            normalize_server_url("http://localhost:8765").unwrap(),
            "http://localhost:8765"
        );
        assert_eq!(
            normalize_server_url("http://[::1]:8765/").unwrap(),
            "http://[::1]:8765"
        );
    }

    #[test]
    fn server_url_rejects_unsafe_or_ambiguous_input() {
        for input in [
            "",
            "   ",
            "http://example.com",
            "ftp://example.com",
            "file:///tmp/index.html",
            "https://user:pass@example.com",
            "https://example.com/?invite=abc",
            "https://example.com/#top",
        ] {
            assert!(
                normalize_server_url(input).is_err(),
                "input should be rejected: {input:?}"
            );
        }
    }

    #[test]
    fn navigation_is_limited_to_same_origin() {
        let initial = Url::parse("https://chat.example.com").unwrap();
        let scheme = initial.scheme();
        let host = initial.host_str();
        let port = initial.port_or_known_default();

        assert!(should_allow_navigation(
            scheme,
            host,
            port,
            &Url::parse("https://chat.example.com/threads/1?x=1").unwrap()
        ));
        assert!(!should_allow_navigation(
            scheme,
            host,
            port,
            &Url::parse("http://chat.example.com/").unwrap()
        ));
        assert!(!should_allow_navigation(
            scheme,
            host,
            port,
            &Url::parse("https://evil.example/").unwrap()
        ));
        assert!(!should_allow_navigation(
            scheme,
            host,
            port,
            &Url::parse("https://chat.example.com:8443/").unwrap()
        ));
    }

    #[test]
    fn notification_links_must_stay_on_the_configured_server() {
        let server = "http://localhost:8765";
        assert_eq!(
            notification_link_target(server, "/post/1")
                .unwrap()
                .as_str(),
            "http://localhost:8765/post/1"
        );
        assert_eq!(
            notification_link_target(server, "http://localhost:8765/post/2?reply=3")
                .unwrap()
                .as_str(),
            "http://localhost:8765/post/2?reply=3"
        );
        assert!(notification_link_target(server, "https://evil.example/").is_none());
        assert!(notification_link_target(server, "//evil.example/post").is_none());
        assert!(notification_link_target(server, "javascript:alert(1)").is_none());
    }

    #[test]
    fn probe_parses_a_camel_case_instance_and_skips_empty_features() {
        let listener = TcpListener::bind("localhost:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let _ = stream.read(&mut request);
            let body = r#"{
                "name": " 炉边测试站 ",
                "description": "本地测试实例",
                "logo": "https://example.com/logo.png",
                "version": "0.1.0",
                "registration": "INVITE",
                "inviteRequired": true,
                "minClientVersion": "0.1.0",
                "announcement": "测试公告",
                "features": ["chat", "  ", "projects"]
            }"#;
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.as_bytes().len(),
                body
            )
            .unwrap();
        });

        let info = probe_instance(format!("http://{addr}")).expect("fixture instance");
        handle.join().unwrap();

        assert_eq!(info.server_url, format!("http://{addr}"));
        assert_eq!(info.name, "炉边测试站");
        assert_eq!(info.description, "本地测试实例");
        assert_eq!(info.registration, "invite");
        assert!(info.invite_required);
        assert_eq!(info.features, vec!["chat".to_string(), "projects".to_string()]);
        assert_eq!(info.min_client_version.as_deref(), Some("0.1.0"));
    }
}
