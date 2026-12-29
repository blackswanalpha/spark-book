//! What a window shows before its page has drawn anything.
//!
//! A web view is white until then, which flashes at whoever uses a dark
//! theme. It gets the background of the saved theme instead, so the opening
//! screen comes up on its own colour.

use tauri::{window::Color, Manager, Theme, WebviewWindow};

/// `--bg` of each theme in src/theme/tokens.css. A test keeps them the same.
const BACKGROUNDS: [(&str, Color); 5] = [
    ("light", Color(0xf8, 0xf8, 0xf9, 255)),
    ("dark", Color(0x05, 0x05, 0x06, 255)),
    ("navy", Color(0x08, 0x14, 0x26, 255)),
    ("amber", Color(0xfa, 0xf4, 0xe6, 255)),
    ("red", Color(0x18, 0x0a, 0x0d, 255)),
];

/// The background for the saved settings. A theme that is not known, or none,
/// follows the system, as the page does.
fn background(settings: Option<&str>, system: Theme) -> Color {
    let saved = settings
        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
        .and_then(|v| v["spark.theme"].as_str().map(str::to_owned));
    let of = |name: &str| BACKGROUNDS.iter().find(|(n, _)| *n == name).map(|(_, c)| *c);
    saved.as_deref().and_then(of).unwrap_or_else(|| {
        of(if system == Theme::Dark { "dark" } else { "light" }).unwrap_or(BACKGROUNDS[0].1)
    })
}

pub fn paint(window: &WebviewWindow) {
    let settings = window
        .path()
        .app_data_dir()
        .ok()
        .and_then(|dir| std::fs::read_to_string(dir.join("settings.json")).ok());
    let color = background(settings.as_deref(), window.theme().unwrap_or(Theme::Light));
    if let Err(e) = window.set_background_color(Some(color)) {
        log::warn!("the window keeps its white background: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_colours_are_those_of_the_themes() {
        let css = include_str!("../../src/theme/tokens.css");
        for (name, Color(r, g, b, _)) in BACKGROUNDS {
            let rule = css.split(&format!(":root[data-theme=\"{name}\"] {{")).nth(1).expect(name);
            let bg = rule.split("--bg:").nth(1).and_then(|s| s.split(';').next()).expect(name);
            assert_eq!(bg.trim(), format!("#{r:02x}{g:02x}{b:02x}"), "{name}");
        }
    }

    #[test]
    fn the_saved_theme_wins_and_the_system_fills_in() {
        let is = |settings, system, name: &str| {
            let want = BACKGROUNDS.iter().find(|(n, _)| *n == name).unwrap().1;
            let got = background(settings, system);
            assert_eq!((got.0, got.1, got.2), (want.0, want.1, want.2), "{settings:?}");
        };
        is(Some(r#"{"spark.theme":"navy"}"#), Theme::Light, "navy");
        is(Some(r#"{"spark.theme":"light"}"#), Theme::Dark, "light");
        is(Some(r#"{"spark.theme":"system"}"#), Theme::Dark, "dark");
        is(Some(r#"{"spark.theme":7}"#), Theme::Light, "light");
        is(Some("not json"), Theme::Dark, "dark");
        is(None, Theme::Light, "light");
    }
}
