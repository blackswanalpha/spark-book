//! What happens when the page dies or stops answering.
//!
//! A window's page runs in a process of its own, and the app outlives it.
//! WebKit says when that process has gone, but nobody listened: the window
//! stayed with nothing in it, and all that was left was to quit, which ended
//! every shell. Now the page is loaded again and takes the session up where
//! it was. The checkpoint, the drafts and the shells are all on this side.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::plugin::{Builder, TauriPlugin};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent, Wry};

use crate::{checkpoint, project_new, watch};

/// Deaths closer together than this have one cause. A page that freezes as
/// soon as it is up takes more than a minute to die again.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const TOGETHER: Duration = Duration::from_secs(180);

/// How often a page is asked for a sign of life, in seconds.
#[cfg(target_os = "linux")]
const ASK_EVERY: u32 = 5;
/// After how many such turns without an answer the window can be closed over
/// its head, and after how many it is taken for frozen. Turns are counted,
/// not time, or a laptop that slept would wake to a page that had been
/// silent for hours.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const SILENT: u32 = 3;
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const FROZEN: u32 = 12;
/// The same for a page that is still starting. On a machine with too much to
/// do that alone can take most of a minute, and one ended for it would only
/// have to start again.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const NEVER_UP: u32 = 60;

/// Longest error text taken from a page.
const ERROR_MAX: usize = 4000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub enum Cause {
    Crashed,
    OutOfMemory,
    Frozen,
}

/// What a page that was loaded again is told about the one before it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    cause: Cause,
    /// Bring the tabs back with none in front. The file that was there may
    /// be what ends the page, and only the one in front is shown.
    without_file: bool,
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
enum Next {
    Reload { without_file: bool },
    Ask,
}

/// When the pages of one window died, as far as it still matters.
#[derive(Default)]
struct Deaths(Vec<Instant>);

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
impl Deaths {
    fn add(&mut self, now: Instant) -> Next {
        self.0.retain(|then| now.duration_since(*then) < TOGETHER);
        self.0.push(now);
        match self.0.len() {
            1 => Next::Reload { without_file: false },
            2 => Next::Reload { without_file: true },
            _ => Next::Ask,
        }
    }
}

/// Whether a page answers, as far as it has been asked.
#[derive(Default)]
struct Pulse {
    /// It has answered since it was loaded.
    up: bool,
    /// Turns since it was asked, 0 once it has answered.
    turns: u32,
}

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
enum Turn {
    Ask,
    Wait,
    End,
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
impl Pulse {
    fn turn(&mut self) -> Turn {
        self.turns += 1;
        match self.turns {
            1 => Turn::Ask,
            n if n > if self.up { FROZEN } else { NEVER_UP } => {
                *self = Pulse::default();
                Turn::End
            }
            _ => Turn::Wait,
        }
    }

    fn answered(&mut self) {
        *self = Pulse { up: true, turns: 0 };
    }

    fn silent(&self) -> bool {
        self.turns > SILENT
    }
}

#[derive(Default)]
struct State {
    deaths: HashMap<String, Deaths>,
    recovered: HashMap<String, Recovery>,
    /// Windows whose page is gone.
    dead: HashSet<String>,
    pulses: HashMap<String, Pulse>,
}

#[derive(Default)]
pub struct Pages(Mutex<State>);

impl Pages {
    fn guard(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn cannot_answer(&self, label: &str) -> bool {
        let state = self.guard();
        state.dead.contains(label) || state.pulses.get(label).is_some_and(Pulse::silent)
    }
}

pub fn plugin() -> TauriPlugin<Wry> {
    let builder = Builder::new("page")
        .setup(|app, _| {
            app.manage(Pages::default());
            Ok(())
        })
        .on_page_load(|webview, load| {
            if load.event() == PageLoadEvent::Started {
                begin(webview.app_handle(), webview.label());
            }
        })
        .on_event(|app, event| {
            // The page is what answers a request to close, with a question
            // about unsaved work. One that cannot would keep the window open.
            // Its drafts stay, and come back at the next launch.
            if let RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { .. }, .. } = event {
                if app.state::<Pages>().cannot_answer(label) {
                    if let Some(window) = app.get_webview_window(label) {
                        let _ = window.destroy();
                    }
                }
            }
        });
    #[cfg(target_os = "linux")]
    let builder = builder.on_webview_ready(|webview| linux::listen(&webview));
    builder.build()
}

/// A page is starting in window `label`. What the one before it had going on
/// this side ends, all but the shells: those are taken over (`pty_adopt`).
fn begin(app: &AppHandle, label: &str) {
    {
        let pages = app.state::<Pages>();
        let mut state = pages.guard();
        state.dead.remove(label);
        state.pulses.remove(label);
    }
    if let Some(manager) = app.try_state::<watch::WatchManager>() {
        watch::shutdown_window(&manager, label);
    }
    if let Some(manager) = app.try_state::<project_new::CloneManager>() {
        project_new::shutdown_window(&manager, label);
    }
    if label == checkpoint::MAIN_LABEL {
        if let Some(manager) = app.try_state::<checkpoint::CheckpointManager>() {
            checkpoint::begin_page(&manager);
        }
    }
}

/// Why this page was loaded again, once, or `None` for one that was opened.
#[tauri::command]
pub fn page_recovery(window: tauri::Window, pages: tauri::State<'_, Pages>) -> Option<Recovery> {
    pages.guard().recovered.remove(window.label())
}

/// Write down an error the page could not deal with. Its console goes with it.
#[tauri::command]
pub fn page_error(window: tauri::Window, text: String) {
    let text: String = text.chars().take(ERROR_MAX).collect();
    log::error!("page \"{}\": {text}", window.label());
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use tauri::Webview;
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    use webkit2gtk::gio::Cancellable;
    use webkit2gtk::glib::{self, prelude::ObjectExt, ControlFlow};
    use webkit2gtk::{WebInspectorExt, WebProcessTerminationReason as Reason, WebView, WebViewExt};

    pub fn listen(webview: &Webview<Wry>) {
        let app = webview.app_handle().clone();
        let label = webview.label().to_string();
        let listening = webview.with_webview(move |platform| {
            let view = platform.inner();

            let (a, l) = (app.clone(), label.clone());
            view.connect_web_process_terminated(move |_, reason| {
                let cause = match reason {
                    Reason::ExceededMemoryLimit => Cause::OutOfMemory,
                    // Nothing ends one but the watch below.
                    Reason::TerminatedByApi => Cause::Frozen,
                    _ => Cause::Crashed,
                };
                died(&a, &l, cause);
            });

            let weak = view.downgrade();
            glib::timeout_add_seconds_local(ASK_EVERY, move || {
                let Some(view) = weak.upgrade() else {
                    return ControlFlow::Break;
                };
                look(&app, &label, &view);
                ControlFlow::Continue
            });
        });
        if let Err(e) = listening {
            log::error!("a page that dies will not come back: {e}");
        }
    }

    /// One turn of the watch.
    ///
    /// The page is asked, and does not report by itself: a hidden one has its
    /// timers slowed and would be taken for frozen. WebKit has a property for
    /// this too, but it went on saying that a page stuck in a loop answers.
    fn look(app: &AppHandle, label: &str, view: &WebView) {
        let pages = app.state::<Pages>();
        let turn = {
            let mut state = pages.guard();
            // One that is stopped at a breakpoint is not frozen.
            if state.dead.contains(label) || view.inspector().is_some_and(|i| i.web_view().is_some()) {
                state.pulses.remove(label);
                return;
            }
            state.pulses.entry(label.to_string()).or_default().turn()
        };
        match turn {
            Turn::Ask => {
                let (app, label) = (app.clone(), label.to_string());
                #[allow(deprecated)] // its successor needs WebKitGTK 2.40
                view.run_javascript("1", None::<&Cancellable>, move |answer| {
                    // It fails when the page ends before it could answer.
                    if answer.is_ok() {
                        app.state::<Pages>().guard().pulses.entry(label).or_default().answered();
                    }
                });
            }
            Turn::Wait => {}
            Turn::End => view.terminate_web_process(),
        }
    }

    fn died(app: &AppHandle, label: &str, cause: Cause) {
        let pages = app.state::<Pages>();
        let mut state = pages.guard();
        state.dead.insert(label.to_string());
        let next = state.deaths.entry(label.to_string()).or_default().add(Instant::now());
        log::error!("page \"{label}\" died: {cause:?}, next: {next:?}");
        match next {
            Next::Reload { without_file } => {
                state.recovered.insert(label.to_string(), Recovery { cause, without_file });
                reload(app, label);
            }
            // It is not going to stay up. The shells still run, and quitting
            // ends them, so that is not done unasked.
            Next::Ask => ask(app, label, cause),
        }
    }

    /// From another thread, so it happens once WebKit is done with the old page.
    fn reload(app: &AppHandle, label: &str) {
        let (app, label) = (app.clone(), label.to_string());
        tauri::async_runtime::spawn(async move {
            let Some(window) = app.get_webview_window(&label) else { return };
            if let Err(e) = window.reload() {
                log::error!("page \"{label}\" could not be loaded again: {e}");
            }
        });
    }

    fn ask(app: &AppHandle, label: &str, cause: Cause) {
        let (again, name) = (app.clone(), label.to_string());
        app.dialog()
            .message(
                "sparkBook stopped three times in a row.\n\n\
                 Your tabs and unsaved text are kept, and come back when you open it again. \
                 Quitting ends what runs in its terminals.",
            )
            .title("sparkBook keeps stopping")
            .kind(MessageDialogKind::Error)
            .buttons(MessageDialogButtons::OkCancelCustom("Quit".into(), "Try again".into()))
            .show(move |quit| {
                if quit {
                    return again.exit(0);
                }
                let pages = again.state::<Pages>();
                let mut state = pages.guard();
                state.deaths.remove(&name);
                state.recovered.insert(name.clone(), Recovery { cause, without_file: true });
                reload(&again, &name);
            });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_that_dies_again_at_once_comes_back_without_its_file() {
        let mut deaths = Deaths::default();
        let start = Instant::now();
        let at = |s| start + Duration::from_secs(s);
        assert_eq!(deaths.add(at(0)), Next::Reload { without_file: false });
        assert_eq!(deaths.add(at(5)), Next::Reload { without_file: true });
        assert_eq!(deaths.add(at(9)), Next::Ask);
    }

    #[test]
    fn deaths_far_apart_have_nothing_to_do_with_each_other() {
        let mut deaths = Deaths::default();
        let start = Instant::now();
        for hour in 0..5 {
            let now = start + Duration::from_secs(hour * 3600);
            assert_eq!(deaths.add(now), Next::Reload { without_file: false });
        }
    }

    /// Turns until a page that stops answering is ended.
    fn turns_to_the_end(pulse: &mut Pulse) -> u32 {
        (1..).find(|_| pulse.turn() == Turn::End).unwrap()
    }

    #[test]
    fn a_page_that_stops_answering_is_ended_and_one_that_starts_gets_longer() {
        let mut pulse = Pulse::default();
        assert_eq!(turns_to_the_end(&mut pulse), NEVER_UP + 1);
        assert_eq!(pulse.turn(), Turn::Ask);
        pulse.answered();
        assert_eq!(turns_to_the_end(&mut pulse), FROZEN + 1);
    }

    #[test]
    fn a_page_that_answers_late_is_left_alone() {
        let mut pulse = Pulse::default();
        for _ in 0..20 {
            assert_eq!(pulse.turn(), Turn::Ask);
            for _ in 1..FROZEN {
                assert_eq!(pulse.turn(), Turn::Wait);
            }
            assert!(pulse.silent());
            pulse.answered();
            assert!(!pulse.silent());
        }
    }

    #[test]
    fn the_page_gets_the_names_it_knows() {
        let told = Recovery { cause: Cause::OutOfMemory, without_file: true };
        assert_eq!(
            serde_json::to_value(told).unwrap(),
            serde_json::json!({ "cause": "outOfMemory", "withoutFile": true })
        );
    }
}
