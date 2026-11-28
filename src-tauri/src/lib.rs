// 订单跟进清单 · Tauri 2 应用逻辑（桌面与安卓共用）
// 首次启动填服务端地址 → 打开小窗（默认不置顶，托盘可钉住/取消），
// 关闭窗口 = 隐藏到托盘，托盘菜单退出才真正退出。数据都在服务端。
use std::fs;
use std::path::PathBuf;
use std::time::Duration;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuItem};
#[cfg(desktop)]
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

fn config_file(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_data_dir().ok()?.join("server-url.txt"))
}

fn read_server_url(app: &AppHandle) -> Option<String> {
    let f = config_file(app)?;
    let s = fs::read_to_string(f).ok()?;
    let s = s.trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

fn persist_server_url(app: &AppHandle, url: &str) -> Result<(), String> {
    let f = config_file(app).ok_or("无法确定配置文件位置")?;
    if let Some(dir) = f.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    fs::write(f, url).map_err(|e| e.to_string())
}

#[tauri::command]
fn check_server(url: String) -> bool {
    let health = format!("{}/api/health", url.trim_end_matches('/'));
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(4))
        .timeout(Duration::from_secs(4))
        .build()
        .get(&health)
        .call()
        .map(|r| r.status() == 200)
        .unwrap_or(false)
}

#[tauri::command]
fn save_server_url(app: AppHandle, window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    let url = url.trim().to_string();
    persist_server_url(&app, &url)?;
    // 窗口创建必须回到主线程，否则事件循环死锁（界面“未响应”）
    let handle = app.clone();
    app.run_on_main_thread(move || server_url_changed(&handle, &url))
        .map_err(|e| e.to_string())?;
    window.close().map_err(|e| e.to_string())
}

/// 服务端地址确定后：关掉配置窗口，打开主界面。
fn server_url_changed(app: &AppHandle, url: &str) {
    if let Some(setup) = app.get_webview_window("setup") {
        let _ = setup.close();
    }
    open_main(app, url);
}

#[cfg(desktop)]
fn open_main(app: &AppHandle, url: &str) {
    let pinned = pinned_state(app);
    let main_url = format!("{}/", url.trim_end_matches('/'));
    let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(main_url.parse().unwrap()))
        .title("订单跟进")
        .inner_size(400.0, 640.0)
        .min_inner_size(320.0, 420.0)
        .resizable(true)
        .always_on_top(pinned)
        .skip_taskbar(pinned)
        .build()
        .expect("创建主窗口失败");
    let _ = win.show();
}

#[cfg(mobile)]
fn open_main(app: &AppHandle, url: &str) {
    // 安卓：主界面由原生 Activity 承载（WebView 资源已打包），
    // 这里只记录服务端地址；悬浮球服务由 MainActivity 启动。
    let _ = (app, url);
}

fn pinned_state(app: &AppHandle) -> bool {
    match config_file(app) {
        Some(f) => {
            let pf = f.with_extension("pinned");
            fs::read_to_string(pf).map(|s| s.trim() == "1").unwrap_or(false)
        }
        None => false,
    }
}

#[cfg(desktop)]
fn set_pinned(app: &AppHandle, on: bool) {
    if let Some(f) = config_file(app) {
        let pf = f.with_extension("pinned");
        let _ = fs::write(pf, if on { "1" } else { "0" });
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_always_on_top(on);
        let _ = win.set_skip_taskbar(on);
    }
    if let Some(tray) = app.tray_by_id("main-tray") {
        rebuild_tray_menu(&tray, on);
    }
}

#[cfg(desktop)]
fn show_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(desktop)]
fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let pinned = pinned_state(app);
    let tray = TrayIconBuilder::with_id("main-tray")
        .icon(app.default_window_icon().cloned().unwrap())
        .tooltip("订单跟进清单")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| handle_tray_event(app, event.id().as_ref()))
        .on_tray_icon_event(|tray, event| {
            if let tauri::tray::TrayIconEvent::Click { button: tauri::tray::MouseButton::Left, button_state: tauri::tray::MouseButtonState::Up, .. } = event {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    if win.is_visible().unwrap_or(false) && !win.is_minimized().unwrap_or(false) {
                        let _ = win.hide();
                    } else {
                        show_main(app);
                    }
                }
            }
        })
        .build(app)?;
    rebuild_tray_menu(&tray, pinned);
    Ok(())
}

#[cfg(mobile)]
fn build_tray(_app: &AppHandle) -> tauri::Result<()> {
    Ok(())
}

#[cfg(desktop)]
fn rebuild_tray_menu(tray: &tauri::tray::TrayIcon, pinned: bool) {
    let app = tray.app_handle();
    let toggle = MenuItem::with_id(app, "pin", if pinned { "取消钉在桌面" } else { "钉在桌面（置顶）" }, true, None::<&str>).unwrap();
    let show = MenuItem::with_id(app, "show", "显示 / 隐藏小窗", true, None::<&str>).unwrap();
    let reload = MenuItem::with_id(app, "reload", "重新加载小窗", true, None::<&str>).unwrap();
    let reset = MenuItem::with_id(app, "reset", "重新设置服务端地址", true, None::<&str>).unwrap();
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>).unwrap();
    let menu = Menu::with_items(app, &[&toggle, &show, &reload, &reset, &quit]).unwrap();
    let _ = tray.set_menu(Some(menu));
}

#[cfg(desktop)]
fn handle_tray_event(app: &AppHandle, id: &str) {
    match id {
        "pin" => {
            let on = !pinned_state(app);
            set_pinned(app, on);
        }
        "show" => {
            if let Some(win) = app.get_webview_window("main") {
                if win.is_visible().unwrap_or(false) && !win.is_minimized().unwrap_or(false) {
                    let _ = win.hide();
                } else {
                    show_main(app);
                }
            }
        }
        "reload" => {
            if let (Some(win), Some(url)) = (app.get_webview_window("main"), read_server_url(app)) {
                let _ = win.navigate(format!("{}/", url.trim_end_matches('/')).parse().unwrap());
            }
        }
        "reset" => {
            let _ = persist_server_url(app, "");
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.destroy();
            }
            open_setup(app);
        }
        "quit" => {
            app.exit(0);
        }
        _ => {}
    }
}

fn open_setup(app: &AppHandle) {
    if app.get_webview_window("setup").is_some() {
        return;
    }
    let _ = WebviewWindowBuilder::new(
        app,
        "setup",
        WebviewUrl::App("setup.html".into()),
    )
    .title("连接服务端")
    .inner_size(420.0, 320.0)
    .resizable(false)
    .build()
    .expect("创建配置窗口失败");
}

/// 应用入口：桌面与安卓各自调用
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![check_server, save_server_url])
        .setup(|app| {
            #[cfg(desktop)]
            {
                let handle = app.handle().clone();
                match read_server_url(&handle) {
                    Some(url) => open_main(&handle, &url),
                    None => open_setup(&handle),
                }
                build_tray(&handle)?;
            }
            #[cfg(mobile)]
            {
                // 安卓：主界面由原生 Activity 承载打包好的 React 资源，
                // 悬浮球服务由 MainActivity 启动，这里无需额外窗口。
            }
            Ok(())
        });

    #[cfg(desktop)]
    {
        let app = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                show_main(app);
            }))
            .on_window_event(|window, event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    if window.label() == "main" {
                        let _ = window.hide();
                        api.prevent_close();
                    }
                }
            })
            .build(tauri::generate_context!())
            .expect("error while running tauri application");
        app.run(|_app, _event| {});
    }

    #[cfg(mobile)]
    {
        builder
            .run(tauri::generate_context!())
            .expect("error while running tauri application");
    }
}

