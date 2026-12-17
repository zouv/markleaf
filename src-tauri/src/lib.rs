mod commands;
pub mod fs_ops;
pub mod markdown;
mod preferences;
mod single_instance;
#[cfg(target_os = "windows")]
mod window_edges;
mod window_state;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // 单实例插件必须最先注册：第二个实例会在窗口与其余初始化执行前被转发并退出。
    // 单窗口模式关闭时，回调会重新拉起带环境变量的独立进程，保持原有的多开行为。
    if !single_instance::is_multi_instance_child() {
        builder = builder.plugin(tauri_plugin_single_instance::init(
            single_instance::handle_second_instance,
        ));
    }

    builder
        .setup(|app| {
            #[cfg(target_os = "windows")]
            window_edges::install(app.handle());
            window_state::restore(app.handle());
            window_state::install(app.handle());
            // 主窗口初始隐藏，等前端首屏绘制完成后自行 show；
            // 这里做超时兜底，避免前端脚本异常时窗口一直不可见。
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                // 隐藏启动期间 WebView 用暖色纸底，避免任何一帧纯白
                let _ = window
                    .set_background_color(Some(tauri::utils::config::Color(246, 244, 239, 255)));
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    if !window.is_visible().unwrap_or(false) {
                        let _ = window.show();
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::startup_document,
            commands::open_markdown_file,
            commands::list_directory_entries,
            commands::open_file_directory,
            commands::open_external_url,
            commands::pick_markdown_file,
            commands::save_markdown_file,
            commands::save_markdown_dialog,
            commands::render_markdown,
            commands::toggle_markdown_task,
            commands::set_single_window_mode,
            commands::take_pending_open_documents
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Tauri application");
}
