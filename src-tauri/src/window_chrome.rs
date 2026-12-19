//! Integrated title bar for macOS calendar windows. Task editors keep AppKit's default chrome.
use objc2::MainThreadMarker;
use objc2_app_kit::{NSView, NSWindow, NSWindowButton, NSWindowStyleMask};
use objc2_foundation::{NSPoint, NSRect, NSSize};
use tauri::utils::config::{Color, WindowConfig};
use tauri::{Builder, Context, TitleBarStyle, Window, WindowEvent, Wry};

// Centre the native controls within the 64-point navigation rail.
const BUTTON_X: [f64; 3] = [12., 32., 52.];
const TITLEBAR_HEIGHT: f64 = 50.; // .workspace-rail .rail-drag and .mac-drag-cap
const BUTTON_Y: f64 = TITLEBAR_HEIGHT / 2.;

fn is_calendar(label: &str) -> bool {
    label == "main" || label.starts_with("calendar-")
}

fn overlay(config: &mut WindowConfig) {
    config.decorations = true;
    config.title_bar_style = TitleBarStyle::Overlay;
    config.hidden_title = true;
    config.background_color = Some(Color(19, 19, 20, 255));
    // Keep a single owner of the title bar frame. Tao would otherwise resize
    // it again in drawRect after the button origins have been calculated.
    config.traffic_light_position = None;
}

pub fn calendar_config(label: String) -> WindowConfig {
    let mut config = WindowConfig {
        label,
        ..WindowConfig::default()
    };
    overlay(&mut config);
    config
}

pub fn install(builder: Builder<Wry>, mut context: Context<Wry>) -> (Builder<Wry>, Context<Wry>) {
    for window in &mut context.config_mut().app.windows {
        if is_calendar(&window.label) {
            overlay(window);
        }
    }
    let builder = builder
        .append_invoke_initialization_script(";window.__MELLORIN_MACOS__ = true;")
        .on_page_load(|view, _| align(&view.window()))
        .on_window_event(|window, event| {
            if matches!(
                event,
                WindowEvent::Resized(_)
                    | WindowEvent::Moved(_)
                    | WindowEvent::Focused(_)
                    | WindowEvent::ScaleFactorChanged { .. }
                    | WindowEvent::ThemeChanged(_)
            ) {
                align(window);
            }
        });
    (builder, context)
}

// The standard buttons keep their native appearance, actions and hit testing.
fn align(window: &Window) {
    if !is_calendar(window.label()) {
        return;
    }
    let Some(_main_thread) = MainThreadMarker::new() else {
        return;
    };
    let Ok(handle) = window.ns_window() else {
        return;
    };
    // SAFETY: Tauri returns the live NSWindow of this window. Only borrow it
    // synchronously in the main-thread event, never across an event or await.
    let Some(native) = (unsafe { handle.cast::<NSWindow>().as_ref() }) else {
        return;
    };
    if native.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return;
    }
    let kinds = [
        NSWindowButton::CloseButton,
        NSWindowButton::MiniaturizeButton,
        NSWindowButton::ZoomButton,
    ];
    let height = native.frame().size.height;
    // AppKit can reset the title bar to its system height during zoom or
    // resize. Restore the whole row *before* converting window coordinates.
    // SAFETY: As in Tao, obtain the title bar container from the installed
    // close button. Retain the view while updating it on the main thread.
    let Some(container) = native
        .standardWindowButton(NSWindowButton::CloseButton)
        .and_then(|button| unsafe { button.superview() })
        .and_then(|parent| unsafe { parent.superview() })
    else {
        return;
    };
    let frame = container.frame();
    let target = titlebar_frame(frame, height);
    if target != frame {
        container.setFrame(target);
    }
    for (kind, x) in kinds.into_iter().zip(BUTTON_X) {
        let Some(button) = native.standardWindowButton(kind) else {
            continue;
        };
        // SAFETY: the retained button is still installed in the window's view
        // hierarchy. Its parent is retained for the duration of this update.
        let Some(parent) = (unsafe { button.superview() }) else {
            continue;
        };
        let frame = NSView::frame(&button);
        let center = parent.convertPoint_fromView(NSPoint::new(x, height - BUTTON_Y), None);
        let origin = button_origin(center, frame.size);
        if frame.origin != origin {
            button.setFrameOrigin(origin);
        }
    }
}

fn titlebar_frame(mut frame: NSRect, height: f64) -> NSRect {
    frame.size.height = TITLEBAR_HEIGHT;
    frame.origin.y = height - TITLEBAR_HEIGHT;
    frame
}

fn button_origin(center: NSPoint, size: NSSize) -> NSPoint {
    NSPoint::new(center.x - size.width / 2., center.y - size.height / 2.)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_calendar_windows_overlay_native_decorations() {
        assert!(is_calendar("main"));
        assert!(is_calendar("calendar-1"));
        assert!(!is_calendar("task-abcd"));
        let config = calendar_config("calendar-1".into());
        assert!(config.decorations && config.hidden_title);
        assert!(matches!(config.title_bar_style, TitleBarStyle::Overlay));
        assert!(matches!(
            config.background_color,
            Some(Color(19, 19, 20, 255))
        ));
        assert!(config.traffic_light_position.is_none());
    }

    #[test]
    fn resize_restores_the_top_row_before_placing_buttons() {
        for (width, height) in [(400., 520.), (1690., 1048.)] {
            for native_height in [28., 32., 50.] {
                let initial = NSRect::new(
                    NSPoint::new(0., height - native_height),
                    NSSize::new(width, native_height),
                );
                let row = titlebar_frame(initial, height);
                assert_eq!(row.size, NSSize::new(width, 50.));
                assert_eq!(row.origin.y + row.size.height, height);
                assert_eq!(titlebar_frame(row, height), row);
                let center_in_row = height - BUTTON_Y - row.origin.y;
                assert_eq!(center_in_row, 25.);
            }
        }
    }

    #[test]
    fn native_centers_use_logical_points_and_actual_control_sizes() {
        for size in [NSSize::new(14., 14.), NSSize::new(16., 15.)] {
            for (i, x) in BUTTON_X.into_iter().enumerate() {
                let origin = button_origin(NSPoint::new(x, BUTTON_Y), size);
                assert_eq!(origin.x + size.width / 2., 12. + i as f64 * 20.);
                assert_eq!(origin.y + size.height / 2., 25.);
            }
        }
    }
}
