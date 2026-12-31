/* ============================================================
   sparkBook · src-tauri/src/pty.rs

   Real terminal sessions. A `portable-pty` child process runs an
   actual login shell; its output is fed through a `vt100` parser
   that keeps the authoritative screen state here in Rust. The
   renderer receives already-resolved cell grids over the
   `pty://frame` event and never has to emulate anything itself.

   This replaces the previous xterm.js + fake-command-table panel.

   Privilege: `PtyPrivilege::Root` re-spawns the shell through
   pkexec (falling back to `sudo -i`) so the OS — not sparkBook —
   collects the password. No credential ever transits this process.
   ============================================================ */

use std::collections::HashMap;
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use portable_pty::{CommandBuilder, NativePtySystem, PtySize, PtySystem};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::pty_io::{self, Front, Got, Jobs, Table, Wake};
use crate::pty_sink::{contains_ris, TermSink, PALETTE};
use crate::HostError;

/* ---------- Wire types ---------- */

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PtyPrivilege {
    /// A shell running as the current user. The safe default.
    #[default]
    User,
    Root,
}

/// One horizontal run of cells sharing identical styling. Runs keep
/// frames small: a typical 80x24 screen is a few hundred spans rather
/// than 1920 individual cells.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Span {
    /// Column the run starts at (0-based).
    pub col: u16,
    pub text: String,
    /// `#rrggbb`, or `null` for the theme's default foreground.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bg: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub bold: bool,
    /// SGR 2 (faint). Painted as a fainter colour, not as bold — the
    /// hints and secondary text of most TUIs are dim, and drawing them
    /// bold inverted their emphasis.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub dim: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub underline: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub inverse: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Row {
    pub y: u16,
    pub spans: Vec<Span>,
}

/// Mouse reporting the program running in the terminal has turned on.
/// Mirrors `vt100::MouseProtocolMode`; the renderer only needs to know
/// whether *any* reporting is active, but carrying the mode keeps the
/// wire honest if click reporting is added later.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MouseMode {
    None,
    Press,
    PressRelease,
    ButtonMotion,
    AnyMotion,
}

impl From<vt100::MouseProtocolMode> for MouseMode {
    fn from(m: vt100::MouseProtocolMode) -> Self {
        match m {
            vt100::MouseProtocolMode::None => Self::None,
            vt100::MouseProtocolMode::Press => Self::Press,
            vt100::MouseProtocolMode::PressRelease => Self::PressRelease,
            vt100::MouseProtocolMode::ButtonMotion => Self::ButtonMotion,
            vt100::MouseProtocolMode::AnyMotion => Self::AnyMotion,
        }
    }
}

/// How mouse reports must be framed. Mirrors `vt100::MouseProtocolEncoding`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MouseEncoding {
    Default,
    Utf8,
    Sgr,
}

impl From<vt100::MouseProtocolEncoding> for MouseEncoding {
    fn from(e: vt100::MouseProtocolEncoding) -> Self {
        match e {
            vt100::MouseProtocolEncoding::Default => Self::Default,
            vt100::MouseProtocolEncoding::Utf8 => Self::Utf8,
            vt100::MouseProtocolEncoding::Sgr => Self::Sgr,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub id: String,
    pub rows: u16,
    pub cols: u16,
    /// Only rows that changed since the last frame, unless `full`.
    pub lines: Vec<Row>,
    pub full: bool,
    pub cursor_row: u16,
    pub cursor_col: u16,
    pub cursor_visible: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// DECCKM. Arrow keys must be sent as SS3 (`ESC O A`) rather than
    /// CSI (`ESC [ A`) while set — readline and vim both rely on this.
    pub application_cursor: bool,
    /// Bracketed paste (DEC 2004): wrap pasted text in ESC[200~ / ESC[201~.
    pub bracketed_paste: bool,
    /// How many rows the view is currently scrolled back.
    pub scrollback: usize,
    /// Rows available above the viewport — the largest `scrollback` the
    /// buffer can currently take. The renderer needs it to size a
    /// scrollbar and to clamp a drag without a round trip per pixel.
    pub scrollback_max: usize,
    /// True while a full-screen program (an editor, a pager, a TUI) owns
    /// the screen. The alternate grid has no scrollback by construction,
    /// so a wheel must be handed to the program instead of moving a
    /// viewport that cannot move.
    pub alternate_screen: bool,
    /// Mouse reporting the program asked for, and how to frame it.
    pub mouse_mode: MouseMode,
    pub mouse_encoding: MouseEncoding,
    /// DEC 1004: send `CSI I` / `CSI O` when the surface gains or loses focus.
    pub focus_reporting: bool,
    /// Kitty keyboard flags in force (see `pty_sink::KITTY_SUPPORTED`).
    /// Non-zero changes how the renderer encodes keys.
    pub kitty_flags: u8,
    /// Frame counter — lets the renderer drop out-of-order deliveries.
    pub seq: u64,
    /// Where the shell is now, which `cd` moves away from the directory
    /// it was spawned in. Absent when it cannot be determined.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyExit {
    pub id: String,
    pub code: i32,
    /// Set when the session ended because spawning failed outright.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySession {
    pub id: String,
    pub shell: String,
    pub cwd: String,
    pub privilege: PtyPrivilege,
    pub rows: u16,
    pub cols: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RootSupport {
    /// A privilege helper exists, so the Root toggle can work.
    pub available: bool,
    /// "pkexec" | "sudo" | "none"
    pub method: String,
    /// True when the process is *already* running as uid 0.
    pub already_root: bool,
}

type SessionParser = vt100::Parser<TermSink>;

/// What a session tells the renderer.
enum PtyEvent {
    Frame(Frame),
    Exit(PtyExit),
    Clipboard(PtyClipboard),
    Bell(PtyBell),
}

/// Where a session's events go. The app's version is `events_to`; tests
/// collect them, so a session can run without a window.
type Emit = Arc<dyn Fn(PtyEvent) + Send + Sync>;

fn events_to(app: AppHandle) -> Emit {
    Arc::new(move |event| {
        let _ = match event {
            // A frame with no changed rows still matters when the cursor
            // moved, so it goes out, on the cheaper channel.
            PtyEvent::Frame(f) if f.lines.is_empty() && !f.full => app.emit("pty://cursor", &f),
            PtyEvent::Frame(f) => app.emit("pty://frame", &f),
            PtyEvent::Exit(e) => {
                /* Drop the session from the manager now that it is over.
                   Without this a shell you exited stayed in the table for the
                   life of the window, holding its master pty fd, its writer and
                   a vt100 parser with 5000 lines of scrollback — a leak that
                   grew every time someone typed `exit` and left the tab open,
                   and that made `pty_list` report shells that no longer ran.
                   An id is never reused, so this can only remove what ended. */
                if let Some(manager) = app.try_state::<PtyManager>() {
                    if let Ok(mut sessions) = manager.sessions.lock() {
                        sessions.remove(&e.id);
                    }
                }
                app.emit("pty://exit", &e)
            }
            PtyEvent::Clipboard(c) => app.emit("pty://clipboard", &c),
            PtyEvent::Bell(b) => app.emit("pty://bell", &b),
        };
    })
}

/* ---------- Session state ---------- */

struct Session {
    id: String,
    shell: String,
    cwd: String,
    privilege: PtyPrivilege,
    /// Label of the window whose view holds this shell. A window that
    /// goes away takes its shells with it — see `shutdown_window` — and
    /// `pty_adopt` moves one when the terminal is popped out.
    owner: Mutex<String>,
    parser: Arc<Mutex<SessionParser>>,
    /// When the last bell was forwarded; bells are rate limited so a
    /// program that rings in a loop cannot flood the event channel.
    last_bell: Mutex<Option<Instant>>,
    /// Input queue for the writer thread; `None` once the session is over.
    /// See `spawn_writer` for why writes do not happen on the caller.
    writer: Mutex<Option<std::sync::mpsc::Sender<Vec<u8>>>>,
    /// Taken when the session is hung up. The reader and the writer thread
    /// hold the other two descriptors of the master.
    master: Mutex<Option<Box<dyn portable_pty::MasterPty + Send>>>,
    /// Calls the reader and the writer thread off their descriptors.
    wake: Arc<Wake>,
    child: Mutex<Box<dyn portable_pty::Child + Send + Sync>>,
    /// The shell's process id, for reading its working directory.
    pid: Option<u32>,
    /// Something was typed or pasted into it. See `typed`.
    used: AtomicBool,
    /// What ran in the terminal when it was closed.
    jobs: Mutex<Option<Jobs>>,
    /// Set once the shell is over or the session was hung up; the reader
    /// loop and the frame pump both use it to stop.
    closed: Arc<AtomicBool>,
    /// "The parser moved, someone should paint." The reader sets it and
    /// notifies; the frame pump blocks on it. See `spawn_reader`.
    dirty: Arc<Signal>,
    /// Last grid we serialised, used to emit only changed rows.
    last_rows: Mutex<Vec<String>>,
    /// Title and directory as last sent.
    told: Mutex<(Option<String>, Option<String>)>,
    /// False while no view shows this terminal, which paces its frames.
    visible: AtomicBool,
    seq: AtomicU64,
    size: Mutex<(u16, u16)>,
    /// Held across build *and* emit of a frame — see `emit_frame`.
    emit_lock: Mutex<()>,
    emit: Emit,
}

/// A flag with a condition variable, so the frame pump can sleep until
/// there is something to do instead of polling.
#[derive(Default)]
struct Signal {
    flag: Mutex<bool>,
    cv: Condvar,
}

impl Signal {
    fn raise(&self) {
        if let Ok(mut f) = self.flag.lock() {
            *f = true;
        }
        // Notified even if the lock was poisoned: a pump waiting on a
        // timeout still wakes, and a missed wake is a stalled terminal.
        self.cv.notify_all();
    }

    /// Clear the flag and report whether it had been raised.
    fn take(&self) -> bool {
        match self.flag.lock() {
            Ok(mut f) => std::mem::replace(&mut *f, false),
            Err(_) => true,
        }
    }
}

#[derive(Default)]
pub struct PtyManager {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    /// Hung up, and not yet seen to be gone. An exit waits for these too.
    leaving: Arc<Mutex<Vec<Arc<Session>>>>,
    next_id: AtomicU64,
}

impl PtyManager {
    fn get(&self, id: &str) -> Result<Arc<Session>, HostError> {
        self.sessions
            .lock()
            .map_err(poisoned)?
            .get(id)
            .cloned()
            .ok_or_else(|| HostError::NotFound {
                path: format!("pty session {id}"),
            })
    }

    /// The id and the process of every shell that is open, in any window.
    pub(crate) fn shells(&self) -> Vec<(String, u32)> {
        let Ok(sessions) = self.sessions.lock() else {
            return Vec::new();
        };
        let open = sessions
            .values()
            .filter(|s| !s.closed.load(Ordering::SeqCst));
        open.filter_map(|s| Some((s.id.clone(), s.pid?))).collect()
    }
}

fn poisoned<T>(_: T) -> HostError {
    HostError::Internal {
        message: "pty manager lock poisoned".into(),
    }
}

/* ---------- Colour resolution ----------

   vt100 hands back either a palette index or true colour. The
   renderer wants concrete hex so a frame paints without needing a
   palette of its own; indices 0..15 use the standard xterm ANSI
   palette, 16..255 the 6x6x6 cube + greyscale ramp.
*/

pub(crate) fn ansi_rgb(idx: u8) -> (u8, u8, u8) {
    const BASE: [(u8, u8, u8); 16] = [
        (0x00, 0x00, 0x00),
        (0xcd, 0x31, 0x31),
        (0x0d, 0xbc, 0x79),
        (0xe5, 0xe5, 0x10),
        (0x24, 0x72, 0xc8),
        (0xbc, 0x3f, 0xbc),
        (0x11, 0xa8, 0xcd),
        (0xe5, 0xe5, 0xe5),
        (0x66, 0x66, 0x66),
        (0xf1, 0x4c, 0x4c),
        (0x23, 0xd1, 0x8b),
        (0xf5, 0xf5, 0x43),
        (0x3b, 0x8e, 0xea),
        (0xd6, 0x70, 0xd6),
        (0x29, 0xb8, 0xdb),
        (0xff, 0xff, 0xff),
    ];
    if idx < 16 {
        BASE[idx as usize]
    } else if idx < 232 {
        let i = idx - 16;
        let level = |v: u8| -> u8 {
            if v == 0 {
                0
            } else {
                55 + v * 40
            }
        };
        (level(i / 36), level((i % 36) / 6), level(i % 6))
    } else {
        let v = 8 + (idx - 232) * 10;
        (v, v, v)
    }
}

fn ansi_hex(idx: u8) -> String {
    let (r, g, b) = ansi_rgb(idx);
    format!("#{r:02x}{g:02x}{b:02x}")
}

fn color_hex(c: vt100::Color) -> Option<String> {
    match c {
        vt100::Color::Default => None,
        vt100::Color::Idx(i) => Some(ansi_hex(i)),
        vt100::Color::Rgb(r, g, b) => Some(format!("#{r:02x}{g:02x}{b:02x}")),
    }
}

/* ---------- Grid serialisation ---------- */

/// Build the run-length span list for one screen row, plus a cheap
/// fingerprint used to skip unchanged rows on the next frame.
fn row_spans(screen: &vt100::Screen, y: u16, cols: u16) -> (Vec<Span>, String) {
    let mut spans: Vec<Span> = Vec::new();
    let mut key = String::with_capacity(cols as usize * 2);

    let mut run: Option<Span> = None;
    // Class and width of `run`, for the merge rule below.
    let mut run_class = GlyphClass::Text;
    let mut run_cells = 0usize;
    for x in 0..cols {
        let cell = screen.cell(y, x);
        // A wide glyph occupies two columns; the second is a continuation
        // cell whose contents repeat the same character. Emitting it would
        // render the glyph twice and push the rest of the row right.
        if cell.is_some_and(vt100::Cell::is_wide_continuation) {
            key.push('\u{2}');
            continue;
        }
        let wide = cell.is_some_and(vt100::Cell::is_wide);
        let (contents, fg, bg, bold, dim, italic, underline, inverse) = match cell {
            Some(c) => {
                let text = c.contents();
                (
                    if text.is_empty() {
                        " ".to_string()
                    } else {
                        text.to_string()
                    },
                    color_hex(c.fgcolor()),
                    color_hex(c.bgcolor()),
                    c.bold(),
                    c.dim(),
                    c.italic(),
                    c.underline(),
                    c.inverse(),
                )
            }
            None => (" ".to_string(), None, None, false, false, false, false, false),
        };

        key.push_str(&contents);
        key.push('\u{1}');
        key.push_str(fg.as_deref().unwrap_or("-"));
        key.push_str(bg.as_deref().unwrap_or("-"));
        // One character per attribute combination: a row that went from
        // bold to italic with the same text must still count as changed.
        key.push(char::from(
            b'0' + ((bold as u8)
                | ((dim as u8) << 1)
                | ((italic as u8) << 2)
                | ((underline as u8) << 3)
                | ((inverse as u8) << 4)),
        ));

        /* Spans are placed by column, but the text inside one is laid out
           by the font. A glyph the bundled face does not carry comes from
           a fallback font with its own advance, and every character after
           it in the same run drifts off its column — which is how a status
           line full of emoji or symbols ends up misaligned. Such a glyph
           gets a span of its own, so the next one starts on its column
           again. Box drawing and Braille also come from a fallback, but
           TUIs draw long runs of them and one span per cell would be
           thousands of spans a screen; short runs keep their drift under
           a pixel. */
        let class = if wide {
            GlyphClass::Own
        } else {
            glyph_class(&contents)
        };
        let isolate = class == GlyphClass::Own;

        let same = !isolate
            && class == run_class
            && (class != GlyphClass::Grid || run_cells < GRID_RUN_MAX)
            && run.as_ref().is_some_and(|r| {
                r.fg == fg
                    && r.bg == bg
                    && r.bold == bold
                    && r.dim == dim
                    && r.italic == italic
                    && r.underline == underline
                    && r.inverse == inverse
            });

        if same {
            // `run` is Some whenever `same` is true.
            if let Some(r) = run.as_mut() {
                r.text.push_str(&contents);
            }
            run_cells += 1;
        } else {
            if let Some(r) = run.take() {
                spans.push(r);
            }
            let span = Span {
                col: x,
                text: contents,
                fg,
                bg,
                bold,
                dim,
                italic,
                underline,
                inverse,
            };
            if isolate {
                spans.push(span);
            } else {
                run = Some(span);
                run_class = class;
                run_cells = 1;
            }
        }
    }
    if let Some(r) = run.take() {
        spans.push(r);
    }

    // Trim trailing blanks off the last run when it carries no styling —
    // they repaint as background anyway and are most of a typical row.
    // A styled run (e.g. a selection bar) keeps its blanks: there the
    // background colour is the content.
    if let Some(last) = spans.last_mut() {
        if last.fg.is_none()
            && last.bg.is_none()
            && !last.bold
            && !last.dim
            && !last.italic
            && !last.underline
            && !last.inverse
        {
            let trimmed = last.text.trim_end_matches(' ');
            if trimmed.is_empty() {
                spans.pop();
            } else if trimmed.len() != last.text.len() {
                last.text.truncate(trimmed.len());
            }
        }
    }

    (spans, key)
}

/// How a cell's text may share a span with its neighbours (see `row_spans`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GlyphClass {
    /// Latin, which the bundled JetBrains Mono subset carries at the cell's
    /// exact advance: runs of any length.
    Text,
    /// Box drawing, block elements and Braille: from a fallback monospace
    /// face, near but not exactly the cell advance. Short runs.
    Grid,
    /// Anything else — symbols, emoji, CJK: one span per glyph.
    Own,
}

/// Longest run of `Grid` glyphs in one span. A fallback monospace advance
/// is within ~0.5% of the cell, so 16 of them drift well under a pixel.
const GRID_RUN_MAX: usize = 16;

fn glyph_class(text: &str) -> GlyphClass {
    let mut class = GlyphClass::Text;
    for c in text.chars() {
        let u = c as u32;
        if u < 0x0250 {
            continue;
        }
        if (0x2500..=0x259f).contains(&u) || (0x2800..=0x28ff).contains(&u) {
            class = GlyphClass::Grid;
        } else {
            return GlyphClass::Own;
        }
    }
    class
}

/// How much of the screen a frame carries.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Paint {
    Full,
    Changes,
    /// Only what a hidden terminal is asked for: its title and directory.
    /// The rows stay owed.
    Status,
}

fn build_frame(session: &Session, paint: Paint) -> Result<Frame, HostError> {
    let mut parser = session.parser.lock().map_err(poisoned)?;
    // vt100 exposes the scrollback *offset* but not the buffer's length.
    // `set_scrollback` clamps to that length and has no other effect, so
    // asking for more than could ever exist and reading the value back is
    // the length; restoring the previous offset leaves the screen as it was.
    let scrollback_max = {
        let screen = parser.screen_mut();
        let current = screen.scrollback();
        screen.set_scrollback(usize::MAX);
        let max = screen.scrollback();
        screen.set_scrollback(current);
        max
    };
    let screen = parser.screen();
    let (rows, cols) = screen.size();

    let mut last = session.last_rows.lock().map_err(poisoned)?;
    let resized = last.len() != rows as usize;
    let full = paint == Paint::Full || resized;
    if resized {
        last.clear();
        last.resize(rows as usize, String::new());
    }

    let mut lines = Vec::new();
    let painted = if full || paint == Paint::Changes { rows } else { 0 };
    for y in 0..painted {
        let (spans, key) = row_spans(screen, y, cols);
        if full || last[y as usize] != key {
            last[y as usize] = key;
            lines.push(Row { y, spans });
        }
    }

    let (cursor_row, cursor_col) = screen.cursor_position();
    let (title, cwd) = status(session, &parser);
    if let Ok(mut told) = session.told.lock() {
        *told = (title.clone(), cwd.clone());
    }
    Ok(Frame {
        id: session.id.clone(),
        rows,
        cols,
        lines,
        full,
        cursor_row,
        cursor_col,
        cursor_visible: !screen.hide_cursor(),
        title,
        application_cursor: screen.application_cursor(),
        bracketed_paste: screen.bracketed_paste(),
        scrollback: screen.scrollback(),
        scrollback_max,
        alternate_screen: screen.alternate_screen(),
        mouse_mode: screen.mouse_protocol_mode().into(),
        mouse_encoding: screen.mouse_protocol_encoding().into(),
        focus_reporting: parser.callbacks().focus_reporting,
        kitty_flags: parser.callbacks().kitty_flags(screen.alternate_screen()),
        seq: session.seq.fetch_add(1, Ordering::SeqCst),
        cwd,
    })
}

fn status(session: &Session, parser: &SessionParser) -> (Option<String>, Option<String>) {
    let sink = parser.callbacks();
    (
        sink.title.clone(),
        live_cwd(session.pid, sink.osc7_cwd.as_deref()),
    )
}

/// Whether the title or the directory is no longer the one last sent.
fn status_changed(session: &Session) -> bool {
    let Ok(parser) = session.parser.lock() else { return false };
    let now = status(session, &parser);
    session.told.lock().is_ok_and(|told| *told != now)
}

/// The shell's current directory. The kernel's answer comes first: it
/// needs no cooperation from the shell and cannot be spoofed by output a
/// program prints. OSC 7 covers what the kernel will not tell us — a
/// root shell owned by another uid, or a platform without `/proc`.
fn live_cwd(pid: Option<u32>, osc7: Option<&str>) -> Option<String> {
    #[cfg(target_os = "linux")]
    if let Some(pid) = pid {
        if let Ok(path) = std::fs::read_link(format!("/proc/{pid}/cwd")) {
            return Some(path.to_string_lossy().into_owned());
        }
    }
    #[cfg(not(target_os = "linux"))]
    let _ = pid;
    osc7.map(str::to_owned)
}

fn emit_frame(session: &Session, paint: Paint) {
    /* Frames are built from three threads: the pump, the reader's final
       flush, and the resize/scroll/refresh commands. `build_frame` takes
       its sequence number under the parser lock, but the emit happened
       after that lock was released — so two frames could leave in the
       opposite order to their numbers. The renderer drops the lower one,
       and when that was the full repaint a resize or scroll had just
       produced, the delta it kept was applied against a grid of the wrong
       shape: a mostly blank screen until the next full frame. Ordering
       the emit with the build closes that. */
    let _ordered = session
        .emit_lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    match build_frame(session, paint) {
        Ok(frame) => (session.emit)(PtyEvent::Frame(frame)),
        Err(e) => {
            log_err("build_frame", &e);
        }
    }
}

fn log_err(what: &str, e: &HostError) {
    eprintln!("[pty] {what} failed: {e}");
}

/* ---------- Privilege helpers ---------- */

fn which(bin: &str) -> bool {
    std::env::var_os("PATH")
        .map(|paths| {
            std::env::split_paths(&paths).any(|dir| {
                let p = dir.join(bin);
                p.is_file()
            })
        })
        .unwrap_or(false)
}

#[cfg(unix)]
fn is_root() -> bool {
    // SAFETY: getuid is always safe; it takes no arguments and cannot fail.
    unsafe { libc_getuid() == 0 }
}

#[cfg(unix)]
extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

#[cfg(not(unix))]
fn is_root() -> bool {
    false
}

fn root_method() -> &'static str {
    if is_root() {
        return "none";
    }
    if cfg!(target_os = "windows") {
        return "none";
    }
    if which("pkexec") {
        "pkexec"
    } else if which("sudo") {
        "sudo"
    } else {
        "none"
    }
}

pub(crate) fn default_shell() -> String {
    if cfg!(target_os = "windows") {
        std::env::var("COMSPEC").unwrap_or_else(|_| "powershell.exe".into())
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into())
    }
}

/// What a program started from here must not inherit from the terminal, or
/// the Claude Code session, that sparkBook itself was started from.
pub(crate) const INHERITED: &[&str] = &[
    "VTE_VERSION",
    "KITTY_WINDOW_ID",
    "KITTY_PID",
    "KITTY_INSTALLATION_DIR",
    "WEZTERM_EXECUTABLE",
    "WEZTERM_PANE",
    "WEZTERM_UNIX_SOCKET",
    "ITERM_SESSION_ID",
    "TERM_SESSION_ID",
    "WT_SESSION",
    "WT_PROFILE_ID",
    "ALACRITTY_WINDOW_ID",
    "ALACRITTY_SOCKET",
    "GHOSTTY_RESOURCES_DIR",
    "GHOSTTY_BIN_DIR",
    "KONSOLE_VERSION",
    "KONSOLE_DBUS_SESSION",
    "TMUX",
    "TMUX_PANE",
    // Markers of the Claude Code session sparkBook may have been
    // started from (`npm run tauri dev` run by an agent). Inherited,
    // they make a `claude` started in this terminal think it is a
    // child session and switch its transcripts off. User settings
    // such as CLAUDE_CODE_USE_BEDROCK are left alone.
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_PID",
    "CLAUDE_EFFORT",
    "AI_AGENT",
];

/// Build the command for a session. For `Root` this wraps the shell in
/// pkexec/sudo so the OS runs its own authentication; sparkBook never
/// sees or forwards a password.
fn build_command(
    shell: &str,
    cwd: &str,
    privilege: PtyPrivilege,
) -> Result<CommandBuilder, HostError> {
    let mut cmd = match privilege {
        PtyPrivilege::User => {
            let mut c = CommandBuilder::new(shell);
            if !cfg!(target_os = "windows") {
                c.arg("-i");
            }
            c
        }
        PtyPrivilege::Root => {
            if is_root() {
                let mut c = CommandBuilder::new(shell);
                if !cfg!(target_os = "windows") {
                    c.arg("-i");
                }
                c
            } else {
                match root_method() {
                    "pkexec" => {
                        let mut c = CommandBuilder::new("pkexec");
                        // Keep the caller's environment out of the elevated
                        // shell; polkit refuses most of it anyway.
                        c.arg("--user");
                        c.arg("root");
                        c.arg(shell);
                        c.arg("-i");
                        c
                    }
                    "sudo" => {
                        // `-i` gives a root login shell; sudo prompts on the
                        // PTY we just allocated, so the user types into the
                        // terminal itself.
                        let mut c = CommandBuilder::new("sudo");
                        c.arg("-i");
                        c
                    }
                    _ => {
                        return Err(HostError::PermissionDenied {
                            path: "root: neither pkexec nor sudo is available".into(),
                        })
                    }
                }
            }
        }
    };

    cmd.cwd(cwd);
    // TERM drives what programs think they can render. xterm-256color is
    // what vt100 models most faithfully.
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    // Identify as ourselves, and drop the identity of whatever terminal
    // launched the app: a sparkBook started from kitty or GNOME Terminal
    // inherited KITTY_WINDOW_ID / VTE_VERSION, and programs then used
    // protocols (kitty graphics, VTE's OSC 7 hook) this terminal lacks.
    cmd.env("TERM_PROGRAM", "sparkBook");
    cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
    for inherited in INHERITED {
        cmd.env_remove(inherited);
    }
    Ok(cmd)
}

/* ---------- Commands ---------- */

#[tauri::command]
pub fn pty_root_support() -> RootSupport {
    let already = is_root();
    let method = root_method();
    RootSupport {
        available: already || method != "none",
        method: method.to_string(),
        already_root: already,
    }
}

#[tauri::command]
pub fn pty_default_shell() -> String {
    default_shell()
}

fn parse_hex(s: &str) -> Option<(u8, u8, u8)> {
    let h = s.trim().strip_prefix('#')?;
    if h.len() != 6 || !h.is_ascii() {
        return None;
    }
    let ch = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some((ch(0)?, ch(2)?, ch(4)?))
}

/// The theme's terminal colours, for programs that ask (OSC 10/11/12 —
/// neovim and many TUIs pick a light or dark scheme from the answer).
/// Unparseable values leave the previous colour in place.
#[tauri::command]
pub fn pty_set_palette(fg: String, bg: String, cursor: Option<String>) {
    let mut p = PALETTE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(c) = parse_hex(&fg) {
        p.fg = c;
        p.cursor = c;
    }
    if let Some(c) = parse_hex(&bg) {
        p.bg = c;
    }
    if let Some(c) = cursor.as_deref().and_then(parse_hex) {
        p.cursor = c;
    }
}

#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    window: tauri::Window,
    manager: tauri::State<'_, PtyManager>,
    cwd: String,
    rows: Option<u16>,
    cols: Option<u16>,
    shell: Option<String>,
    privilege: Option<PtyPrivilege>,
) -> Result<PtySession, HostError> {
    let rows = rows.unwrap_or(24).max(1);
    let cols = cols.unwrap_or(80).max(1);
    let privilege = privilege.unwrap_or_default();
    let shell = shell.unwrap_or_else(default_shell);

    // A cwd that no longer exists makes the spawn fail with an opaque
    // errno; fall back to home so the terminal always opens. `~` is what
    // the renderer asks for when no folder is open.
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| "/".into());
    let cwd = if cwd == "~" {
        home.clone()
    } else if let Some(rest) = cwd.strip_prefix("~/") {
        format!("{}/{rest}", home.trim_end_matches('/'))
    } else {
        cwd
    };
    let cwd = if std::path::Path::new(&cwd).is_dir() {
        cwd
    } else {
        home
    };

    // Saved with its tab, so no other run may give the same one out.
    let id = format!(
        "pty-{}-{}",
        std::process::id(),
        manager.next_id.fetch_add(1, Ordering::SeqCst) + 1
    );
    let cmd = build_command(&shell, &cwd, privilege)?;
    let info = PtySession {
        id: id.clone(),
        shell,
        cwd,
        privilege,
        rows,
        cols,
    };
    let (session, reader) = open_session(&info, window.label(), cmd, events_to(app))?;
    // In the table before anything can end it: the exit is what removes it.
    manager
        .sessions
        .lock()
        .map_err(poisoned)?
        .insert(id, session.clone());
    spawn_reader(session, reader);
    Ok(info)
}

/// Run `cmd` on a new pty. Nothing is read from it until `spawn_reader`.
fn open_session(
    info: &PtySession,
    owner: &str,
    cmd: CommandBuilder,
    emit: Emit,
) -> Result<(Arc<Session>, pty_io::Reader), HostError> {
    let PtySession { shell, rows, cols, .. } = info.clone();
    let pty_system = NativePtySystem::default();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| HostError::Internal {
            message: format!("openpty: {e}"),
        })?;

    let child = pair.slave.spawn_command(cmd).map_err(|e| {
        // Distinguish "no such shell" from a genuine internal failure so
        // the UI can say something actionable.
        let msg = e.to_string();
        if msg.contains("No such file") {
            HostError::NotFound {
                path: shell.clone(),
            }
        } else {
            HostError::Internal {
                message: format!("spawn {shell}: {msg}"),
            }
        }
    })?;
    // The slave handle must be dropped or the master never sees EOF when
    // the child exits, and the reader thread would hang forever.
    drop(pair.slave);

    let io_error = |e: std::io::Error| HostError::Internal {
        message: format!("pty: {e}"),
    };
    let wake = Arc::new(Wake::new().map_err(io_error)?);
    let reader = pty_io::Reader::open(&*pair.master, wake.clone()).map_err(io_error)?;
    let writer = pty_io::Writer::open(&*pair.master, wake.clone()).map_err(io_error)?;

    let session = Arc::new(Session {
        id: info.id.clone(),
        shell,
        cwd: info.cwd.clone(),
        privilege: info.privilege,
        owner: Mutex::new(owner.to_string()),
        parser: Arc::new(Mutex::new(vt100::Parser::new_with_callbacks(
            rows,
            cols,
            5000,
            TermSink::default(),
        ))),
        last_bell: Mutex::new(None),
        writer: Mutex::new(Some(spawn_writer(Box::new(writer)))),
        master: Mutex::new(Some(pair.master)),
        wake,
        pid: child.process_id(),
        used: AtomicBool::new(false),
        jobs: Mutex::new(None),
        child: Mutex::new(child),
        closed: Arc::new(AtomicBool::new(false)),
        dirty: Arc::new(Signal::default()),
        last_rows: Mutex::new(vec![String::new(); rows as usize]),
        told: Mutex::new((None, None)),
        visible: AtomicBool::new(true),
        seq: AtomicU64::new(0),
        size: Mutex::new((rows, cols)),
        emit_lock: Mutex::new(()),
        emit,
    });

    Ok((session, reader))
}

/// Feed the pty from its own thread, in arrival order.
///
/// Commands run on the UI thread, and a write to a pty blocks once the
/// line discipline's input queue is full — about 4 KB while the
/// foreground program is not reading. Pasting a screenful into a shell
/// that was busy running something froze the whole window until that
/// program got round to its stdin. A queue keeps the order keystrokes
/// arrived in, which a thread-per-write would not.
///
/// The thread ends when the sender is dropped (the session was killed or
/// its child exited) or the pty refuses a write, and dropping the writer
/// with it releases that side of the master. `Session::wake` ends a write
/// that is waiting for a program to read.
fn spawn_writer(mut writer: Box<dyn Write + Send>) -> std::sync::mpsc::Sender<Vec<u8>> {
    let (tx, rx) = std::sync::mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        for chunk in rx {
            if writer.write_all(&chunk).and_then(|_| writer.flush()).is_err() {
                break;
            }
        }
    });
    tx
}

/// Stop accepting input for a session that is over, so the writer
/// thread retires instead of waiting on a queue nobody feeds.
fn close_writer(session: &Session) {
    if let Ok(mut slot) = session.writer.lock() {
        slot.take();
    }
}

/// How long a burst of output is allowed to accumulate before it is
/// painted. Long enough to coalesce a `cat` of a large file into a few
/// frames, short enough that a keystroke echoes immediately.
const FRAME_INTERVAL: Duration = Duration::from_millis(8);

/// How far apart the frames of a hidden terminal are. Nobody is looking,
/// but a view of it that opens elsewhere should not start from nothing.
const HIDDEN_INTERVAL: Duration = Duration::from_secs(1);

/// How soon a hidden terminal passes on a new title or directory, which
/// its tab still shows. Some programs animate their title, so not at once.
const HIDDEN_STATUS: Duration = Duration::from_millis(250);

/// How often the reader looks whether the shell has exited. The end of
/// its output normally says so first; that never comes while a background
/// job still has the terminal open.
const EXIT_CHECK: Duration = Duration::from_millis(500);

/// After such an exit, output is read until it pauses this long, and in
/// any case no longer than `DRAIN_MAX`.
const DRAIN_PAUSE: Duration = Duration::from_millis(50);
const DRAIN_MAX: Duration = Duration::from_millis(250);

/// How long hung up shells and what runs in them get to leave before they
/// are killed, and how long the kill gets to show. Both are for all of them
/// together, because the app's exit waits this out. A root shell cannot be
/// killed, so there is no waiting until it is gone.
const HANGUP_GRACE: Duration = Duration::from_millis(500);
const KILL_GRACE: Duration = Duration::from_millis(200);

/// How long the shells have to pass the hangup on before the host does it
/// for the jobs that did not get one.
const PASS_ON_GRACE: Duration = Duration::from_millis(100);

/// Backstop for the pump's condvar wait. Nothing depends on it — the
/// reader notifies — but a wait that can never time out would hang the
/// thread forever if a notify were ever missed.
const PUMP_IDLE_TIMEOUT: Duration = Duration::from_millis(250);

/// How often a held-back frame re-checks whether its synchronized update ended.
const SYNC_POLL: Duration = Duration::from_millis(4);

/// Bells closer together than this are forwarded once.
const BELL_INTERVAL: Duration = Duration::from_millis(500);

/// What a chunk of output asked of the terminal besides painting.
struct Effects {
    replies: Vec<u8>,
    clipboard: Vec<String>,
    bell: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyClipboard {
    id: String,
    /// Base64, exactly as the program sent it.
    data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyBell {
    id: String,
}

/// Answer the program's queries and forward clipboard writes and bells.
///
/// Replies go through the writer queue like keystrokes do, so they reach
/// the program in order with whatever the user is typing and never block
/// the reader.
fn deliver_effects(session: &Session, fx: Effects) {
    if !fx.replies.is_empty() {
        if let Ok(slot) = session.writer.lock() {
            if let Some(tx) = slot.as_ref() {
                let _ = tx.send(fx.replies);
            }
        }
    }
    for data in fx.clipboard {
        (session.emit)(PtyEvent::Clipboard(PtyClipboard {
            id: session.id.clone(),
            data,
        }));
    }
    if fx.bell {
        let now = Instant::now();
        let due = session.last_bell.lock().is_ok_and(|mut last| {
            let due = last.is_none_or(|t| now.duration_since(t) >= BELL_INTERVAL);
            if due {
                *last = Some(now);
            }
            due
        });
        if due {
            (session.emit)(PtyEvent::Bell(PtyBell {
                id: session.id.clone(),
            }));
        }
    }
}

/// Read PTY output on a dedicated thread and feed the parser.
///
/// Painting is left to a companion thread. Rate limiting from inside the
/// read loop cannot work: the loop blocks in `read`, so the last chunk of
/// a burst — the one that arrives less than 8ms after the previous emit —
/// would sit unpainted until the program happened to write again. That is
/// a shell whose output stops halfway through and only completes when you
/// press a key.
fn spawn_reader(session: Arc<Session>, mut reader: pty_io::Reader) {
    {
        let session = session.clone();
        std::thread::spawn(move || pump(&session));
    }

    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut checked = Instant::now();
        let mut exited: Option<Instant> = None;

        while !session.closed.load(Ordering::SeqCst) {
            let patience = if exited.is_some() { DRAIN_PAUSE } else { EXIT_CHECK };
            match reader.read(&mut buf, patience) {
                Got::Output(n) => feed(&session, &buf[..n]),
                Got::Quiet if exited.is_some() => break,
                Got::Quiet => {}
                Got::Over => break,
            }
            // By the clock and not only when it is quiet: the job that has
            // the terminal may be printing without a pause.
            match exited {
                Some(at) if at.elapsed() >= DRAIN_MAX => break,
                None if checked.elapsed() >= EXIT_CHECK => {
                    checked = Instant::now();
                    exited = exit_code(&session).map(|_| checked);
                }
                _ => {}
            }
        }
        // The kernel hangs up the tty only when every descriptor of the
        // master is closed, and this is one.
        drop(reader);

        if !session.closed.swap(true, Ordering::SeqCst) {
            // What the last burst produced, however long a hidden terminal
            // would have kept it.
            emit_frame(&session, Paint::Changes);
        }
        // Wake the pump so it sees `closed` and stops, rather than
        // sitting out its timeout.
        session.dirty.raise();
        close_writer(&session);

        let code = wait_for_exit(&session);
        session.wake.fire();
        (session.emit)(PtyEvent::Exit(PtyExit {
            id: session.id.clone(),
            code,
            message: None,
        }));
    });
}

fn feed(session: &Session, output: &[u8]) {
    let effects = session.parser.lock().ok().map(|mut parser| {
        parser.process(output);
        let alternate = parser.screen().alternate_screen();
        let sink = parser.callbacks_mut();
        if contains_ris(output) {
            sink.hard_reset();
        }
        sink.after_process(alternate);
        Effects {
            replies: std::mem::take(&mut sink.replies),
            clipboard: std::mem::take(&mut sink.clipboard),
            bell: std::mem::take(&mut sink.bell),
        }
    });
    if let Some(fx) = effects {
        deliver_effects(session, fx);
    }
    session.dirty.raise();
}

/// Paint the session whenever the reader has moved its parser.
///
/// The pump BLOCKS on a condvar rather than polling. It used to wake
/// every 8ms for the life of the session, which is 125 wakeups a second
/// per open tab whether or not anything had happened — four idle
/// terminals kept the CPU out of its sleep states all day for nothing.
fn pump(session: &Session) {
    let mut painted = Instant::now();
    // A hidden terminal's rows, held back until its next frame is due.
    let mut owed = false;
    loop {
        // Sleep until the reader says the parser moved, a held back frame
        // is due, or the session ends. The timeout is only a safety net.
        let due = |owed: bool| {
            owed && (session.visible.load(Ordering::SeqCst) || painted.elapsed() >= HIDDEN_INTERVAL)
        };
        {
            let Ok(mut flag) = session.dirty.flag.lock() else { return };
            while !*flag && !due(owed) && !session.closed.load(Ordering::SeqCst) {
                let Ok((next, _)) = session.dirty.cv.wait_timeout(flag, PUMP_IDLE_TIMEOUT) else {
                    return;
                };
                flag = next;
            }
            *flag = false;
        }
        if session.closed.load(Ordering::SeqCst) {
            // The reader paints what is left itself.
            return;
        }

        if !session.visible.load(Ordering::SeqCst) && painted.elapsed() < HIDDEN_INTERVAL {
            owed = true;
            std::thread::sleep(HIDDEN_STATUS);
            if status_changed(session) {
                emit_frame(session, Paint::Status);
            }
            continue;
        }

        // Let the rest of the burst land in the parser, then take
        // everything that arrived during the wait in one frame.
        std::thread::sleep(FRAME_INTERVAL);

        /* A program inside a synchronized update (DEC 2026) is
           redrawing and has asked not to be painted half-way —
           painting now is the flicker it is trying to avoid.
           Hold back until it ends the update, or until the sink
           gives up on it. */
        while !session.closed.load(Ordering::SeqCst) {
            let wait = session
                .parser
                .lock()
                .ok()
                .and_then(|mut p| p.callbacks_mut().sync_remaining());
            match wait {
                Some(d) => std::thread::sleep(d.min(SYNC_POLL)),
                None => break,
            }
        }

        session.dirty.take();
        emit_frame(session, Paint::Changes);
        painted = Instant::now();
        owed = false;
    }
}

/// The code the shell left with, or `None` while it runs.
fn exit_code(session: &Session) -> Option<i32> {
    let mut child = session.child.lock().ok()?;
    match child.try_wait() {
        Ok(None) => None,
        Ok(Some(status)) => Some(status.exit_code() as i32),
        Err(_) => Some(-1),
    }
}

/// Wait for a shell whose terminal is closed. It may live on without one
/// for as long as it likes, but not hold up a session that was hung up.
fn wait_for_exit(session: &Session) -> i32 {
    let mut pause = Duration::from_millis(2);
    let mut give_up: Option<Instant> = None;
    loop {
        if let Some(code) = exit_code(session) {
            return code;
        }
        if session.wake.fired() {
            let at = *give_up.get_or_insert_with(|| Instant::now() + HANGUP_GRACE + KILL_GRACE);
            if Instant::now() >= at {
                return -1;
            }
        }
        std::thread::sleep(pause);
        pause = (pause * 2).min(Duration::from_millis(100));
    }
}

/// Whether `data` holds more than reports that the page makes by itself. To
/// a program that asked, it tells where the focus and the mouse are, and
/// nobody has to touch the keyboard for that. Several may come in one go.
fn typed(data: &str) -> bool {
    let mut rest = data;
    while let Some(report) = rest.strip_prefix("\x1b[") {
        let mut chars = report.chars();
        let whole = match chars.next() {
            Some('I' | 'O') => true,
            // The button, the column and the row, a character each.
            Some('M') => chars.nth(2).is_some(),
            Some('<') => {
                let end = chars.find(|c| !matches!(c, '0'..='9' | ';'));
                matches!(end, Some('M' | 'm'))
            }
            _ => false,
        };
        if !whole {
            return true;
        }
        rest = chars.as_str();
    }
    !rest.is_empty()
}

#[tauri::command]
pub fn pty_write(
    manager: tauri::State<'_, PtyManager>,
    id: String,
    data: String,
) -> Result<(), HostError> {
    let session = manager.get(&id)?;
    write(&session, data)
}

/// Everything the page sends. What the emulator answers does not come by here.
fn write(session: &Session, data: String) -> Result<(), HostError> {
    if session.closed.load(Ordering::SeqCst) {
        return Err(HostError::Internal {
            message: "session has exited".into(),
        });
    }
    if let Ok(mut parser) = session.parser.lock() {
        if parser.screen().scrollback() != 0 {
            parser.screen_mut().set_scrollback(0);
        }
    }
    if typed(&data) {
        session.used.store(true, Ordering::SeqCst);
    }
    let slot = session.writer.lock().map_err(poisoned)?;
    let sent = slot
        .as_ref()
        .map(|tx| tx.send(data.into_bytes()).is_ok())
        .unwrap_or(false);
    if !sent {
        return Err(HostError::Internal {
            message: "session has exited".into(),
        });
    }
    Ok(())
}

/// Resize the grid without losing what a shorter one has no room for.
///
/// vt100 cuts rows off the bottom, which on a shell's screen is the prompt
/// and its newest output. They are scrolled into the history first, as if
/// the program had printed that many more lines.
///
/// The screen is lent to a parser of its own for that. Output is read in
/// chunks, so the session's parser may be half way through a sequence, and
/// one of ours in the middle would break it.
fn resize_parser(parser: &mut SessionParser, rows: u16, cols: u16) {
    if rows < parser.screen().size().0 {
        let mut hands = vt100::Parser::new(1, 1, 0);
        std::mem::swap(parser.screen_mut(), hands.screen_mut());
        make_room(&mut hands, rows);
        std::mem::swap(parser.screen_mut(), hands.screen_mut());
    }
    parser.screen_mut().set_size(rows, cols);
}

/// Scroll the shell's screen so that everything down to its last line, or
/// as much of it as leaves the cursor on screen, is in the top `rows`.
fn make_room(p: &mut vt100::Parser, rows: u16) {
    // The shell's screen is also cut while a full-screen program covers
    // it. DEC 47 swaps the two and changes neither.
    let covered = p.screen().alternate_screen();
    if covered {
        p.process(b"\x1b[?47l");
    }
    // With the view scrolled back, cells would be read from the history.
    let view = p.screen().scrollback();
    p.screen_mut().set_scrollback(0);

    let (height, width) = p.screen().size();
    let (row, col) = p.screen().cursor_position();
    let last = (row..height)
        .rev()
        .find(|y| (0..width).any(|x| p.screen().cell(*y, x).is_some_and(vt100::Cell::has_contents)))
        .unwrap_or(row);
    let by = (last + 1).saturating_sub(rows).min(row);
    if by > 0 {
        // Rows only reach the history from a screen without a scroll
        // region. Where the cursor stops shows whether there is one.
        let stops = [&b"\x1b[65535B"[..], b"\x1b[65535A", b"\x1b[65535B"].map(|to_the_end| {
            p.process(to_the_end);
            p.screen().cursor_position().0
        });
        if stops == [height - 1, 0, height - 1] {
            p.process(format!("\x1b[{by}S\x1b[{}A", height - 1 - row + by).as_bytes());
        } else {
            p.process(format!("\x1b[r\x1b[{by}S\x1b[{};{}H", row - by + 1, col + 1).as_bytes());
        }
        if covered {
            // Leaving the program puts the cursor back where it was saved,
            // so that place moves along. The colours in force are the
            // program's and stay as they are.
            let colours = p.screen().attributes_formatted();
            p.process(format!("\x1b8\x1b[{by}A\x1b7\x1b[{};{}H", row - by + 1, col + 1).as_bytes());
            p.process(&colours);
        }
    }

    // Still on the same lines, which are that much further back now.
    p.screen_mut()
        .set_scrollback(if view == 0 { 0 } else { view + usize::from(by) });
    if covered {
        p.process(b"\x1b[?47h");
    }
}

#[tauri::command]
pub fn pty_resize(
    manager: tauri::State<'_, PtyManager>,
    id: String,
    rows: u16,
    cols: u16,
) -> Result<(), HostError> {
    let session = manager.get(&id)?;
    let rows = rows.max(1);
    let cols = cols.max(1);

    {
        let mut size = session.size.lock().map_err(poisoned)?;
        if *size == (rows, cols) {
            return Ok(());
        }
        *size = (rows, cols);
    }

    {
        // Held across both, so nothing the program draws for the new size
        // is put on a grid of the old one.
        let mut parser = session.parser.lock().map_err(poisoned)?;
        if let Some(master) = session.master.lock().map_err(poisoned)?.as_ref() {
            master
                .resize(PtySize {
                    rows,
                    cols,
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| HostError::Internal {
                    message: format!("resize: {e}"),
                })?;
        }
        resize_parser(&mut parser, rows, cols);
    }

    // The grid changed shape — the renderer needs a complete repaint.
    emit_frame(&session, Paint::Full);
    Ok(())
}

/// Tell the host whether any view shows this terminal. A hidden one paints
/// about once a second; its bell, title, directory and exit are reported
/// as before. Showing it again repaints all of it.
#[tauri::command]
pub fn pty_set_visible(
    manager: tauri::State<'_, PtyManager>,
    id: String,
    visible: bool,
) -> Result<(), HostError> {
    set_visible(&*manager.get(&id)?, visible);
    Ok(())
}

fn set_visible(session: &Session, visible: bool) {
    let was = session.visible.swap(visible, Ordering::SeqCst);
    if visible && !was {
        emit_frame(session, Paint::Full);
    }
}

/// Ask for a complete repaint. Used when a terminal view mounts against
/// an already-running session (reopening the panel, popping in/out).
#[tauri::command]
pub fn pty_refresh(
    manager: tauri::State<'_, PtyManager>,
    id: String,
) -> Result<(), HostError> {
    let session = manager.get(&id)?;
    emit_frame(&session, Paint::Full);
    Ok(())
}

/// Scroll the visible window back into vt100's scrollback buffer.
/// `delta` is in rows: positive scrolls towards older output.
#[tauri::command]
pub fn pty_scroll(
    manager: tauri::State<'_, PtyManager>,
    id: String,
    delta: i32,
    absolute: Option<usize>,
) -> Result<usize, HostError> {
    let session = manager.get(&id)?;
    let next = {
        let mut parser = session.parser.lock().map_err(poisoned)?;
        let screen = parser.screen_mut();
        let current = screen.scrollback() as i64;
        let target = match absolute {
            Some(n) => n as i64,
            None => current + delta as i64,
        };
        let clamped = target.max(0) as usize;
        screen.set_scrollback(clamped);
        // set_scrollback clamps internally against the buffer length, so
        // read it back rather than trusting our own arithmetic.
        screen.scrollback()
    };
    // The whole viewport moved — nothing about the previous diff applies.
    if let Ok(mut last) = session.last_rows.lock() {
        for row in last.iter_mut() {
            row.clear();
        }
    }
    emit_frame(&session, Paint::Full);
    Ok(next)
}

/// One search hit. `line` counts from the oldest line of history, so the
/// viewport offset that shows it is `scrollback_max - line + row`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyMatch {
    pub line: usize,
    pub col: u16,
    /// Width in cells.
    pub len: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySearch {
    pub matches: Vec<PtyMatch>,
    /// History length (the frame's `scrollback_max`) the lines count against.
    pub scrollback_max: usize,
    /// True when more matches existed than were returned.
    pub truncated: bool,
}

/// Most matches one search returns; enough to page through, bounded so a
/// one-letter query over 5000 lines cannot produce a megabyte of IPC.
const SEARCH_MAX: usize = 2000;

/// Each line of history as (cells, column of each cell), oldest first.
///
/// vt100 only exposes the rows under its viewport, so the viewport is
/// walked back through the whole buffer a screen at a time and put back
/// where it was. A wide glyph's continuation cell is skipped, so a match
/// maps back to the column the glyph starts on.
fn history_lines(parser: &mut SessionParser) -> (Vec<Vec<(char, u16)>>, usize) {
    let screen = parser.screen_mut();
    let saved = screen.scrollback();
    screen.set_scrollback(usize::MAX);
    let max = screen.scrollback();
    let (rows, cols) = screen.size();
    let rows_us = rows as usize;
    let mut lines: Vec<Vec<(char, u16)>> = vec![Vec::new(); max + rows_us];

    let mut offset = max;
    loop {
        screen.set_scrollback(offset);
        for y in 0..rows {
            let line = max - offset + y as usize;
            if !lines[line].is_empty() {
                continue;
            }
            let mut cells = Vec::with_capacity(cols as usize);
            for x in 0..cols {
                let Some(cell) = screen.cell(y, x) else { continue };
                if cell.is_wide_continuation() {
                    continue;
                }
                let ch = cell.contents().chars().next().unwrap_or(' ');
                cells.push((ch, x));
            }
            lines[line] = cells;
        }
        if offset == 0 {
            break;
        }
        offset = offset.saturating_sub(rows_us);
    }
    screen.set_scrollback(saved);
    (lines, max)
}

fn fold(c: char, case_sensitive: bool) -> char {
    if case_sensitive {
        c
    } else {
        c.to_lowercase().next().unwrap_or(c)
    }
}

/// Plain-text search over one line's cells.
fn search_line(
    cells: &[(char, u16)],
    needle: &[char],
    case_sensitive: bool,
    line: usize,
    out: &mut Vec<PtyMatch>,
) -> bool {
    if needle.is_empty() || cells.len() < needle.len() {
        return true;
    }
    let mut i = 0;
    while i + needle.len() <= cells.len() {
        let hit = needle
            .iter()
            .enumerate()
            .all(|(k, n)| fold(cells[i + k].0, case_sensitive) == *n);
        if hit {
            if out.len() >= SEARCH_MAX {
                return false;
            }
            let start = cells[i].1;
            let last = cells[i + needle.len() - 1].1;
            // A wide last glyph covers one more column than it starts on.
            let next = cells.get(i + needle.len()).map_or(last + 1, |c| c.1);
            out.push(PtyMatch {
                line,
                col: start,
                len: next.max(last + 1) - start,
            });
            i += needle.len();
        } else {
            i += 1;
        }
    }
    true
}

/// Find `query` in the whole buffer: scrollback and the live screen.
/// Lines are searched one at a time, so a match does not span a wrap.
#[tauri::command]
pub fn pty_search(
    manager: tauri::State<'_, PtyManager>,
    id: String,
    query: String,
    case_sensitive: Option<bool>,
) -> Result<PtySearch, HostError> {
    let session = manager.get(&id)?;
    let case_sensitive = case_sensitive.unwrap_or(false);
    let needle: Vec<char> = query.chars().map(|c| fold(c, case_sensitive)).collect();
    let (lines, max) = {
        let mut parser = session.parser.lock().map_err(poisoned)?;
        history_lines(&mut parser)
    };
    let mut matches = Vec::new();
    let mut truncated = false;
    for (n, cells) in lines.iter().enumerate() {
        if !search_line(cells, &needle, case_sensitive, n, &mut matches) {
            truncated = true;
            break;
        }
    }
    Ok(PtySearch {
        matches,
        scrollback_max: max,
        truncated,
    })
}

#[tauri::command]
pub fn pty_kill(manager: tauri::State<'_, PtyManager>, id: String) -> Result<(), HostError> {
    let session = {
        let mut sessions = manager.sessions.lock().map_err(poisoned)?;
        sessions.remove(&id)
    };
    if let Some(session) = session {
        close_sessions(&manager, vec![session]);
    }
    Ok(()) // already gone — killing twice is not an error
}

/// End sessions without making the caller wait. This runs on the UI
/// thread for every tab close, restart and root toggle, and whether the
/// shells take a moment to leave is nothing the caller can act on.
fn close_sessions(manager: &PtyManager, sessions: Vec<Arc<Session>>) {
    let now = Table::now();
    for session in &sessions {
        hang_up(session, &now);
    }
    let leaving = manager.leaving.clone();
    if let Ok(mut all) = leaving.lock() {
        all.extend(sessions.iter().cloned());
    }
    std::thread::spawn(move || {
        see_off(&sessions);
        if let Ok(mut all) = leaving.lock() {
            all.retain(|s| !sessions.iter().any(|gone| Arc::ptr_eq(s, gone)));
        }
    });
}

/// Close a session's terminal. Does not wait. `now` is what is running.
///
/// The kernel sends the shell a hangup once the last descriptor is closed,
/// also one that belongs to root, and that has to be the only one. bash
/// passes it on to its jobs, but drops everything when a second one comes
/// while it does, and the jobs live on.
fn hang_up(session: &Session, now: &Table) {
    session.closed.store(true, Ordering::SeqCst);
    // Wake the frame pump so it retires now instead of waiting out its
    // timeout on a session nobody is looking at any more.
    session.dirty.raise();
    // Closing a ConPTY can wait for its output to be read, so there the
    // master goes with the session.
    #[cfg(unix)]
    let master = session.master.lock().ok().and_then(|mut master| master.take());
    #[cfg(unix)]
    let foreground = master.as_ref().and_then(|m| m.process_group_leader());
    #[cfg(not(unix))]
    let foreground = None;
    if let (Ok(mut jobs), Ok(mut child), Some(pid)) =
        (session.jobs.lock(), session.child.lock(), session.pid)
    {
        // Not once it is reaped: its pid may be someone else's by now.
        if matches!(child.try_wait(), Ok(None)) {
            *jobs = Some(Jobs::of(pid, foreground, now));
            // There is no hangup on Windows.
            #[cfg(not(unix))]
            let _ = child.clone_killer().kill();
        }
    }
    close_writer(session);
    session.wake.fire();
}

/// Wait for what ran in hung up sessions to go, all against the same
/// deadline, and kill what did not.
fn see_off(sessions: &[Arc<Session>]) {
    let started = Instant::now();
    // The time a kill gets to show runs from the kill. On a busy machine
    // the round before it can take longer than all of that.
    let mut killed: Option<Instant> = None;
    loop {
        // Asking is what reaps. Before the look at the processes, where a
        // shell that is gone has to be missing.
        let gone: Vec<bool> = sessions.iter().map(|s| exit_code(s).is_some()).collect();
        let now = Table::now();
        let late = started.elapsed() >= HANGUP_GRACE;
        let ask = started.elapsed() >= PASS_ON_GRACE;
        let mut left = 0;
        for (session, gone) in sessions.iter().zip(gone) {
            left += usize::from(!gone);
            let Ok(mut jobs) = session.jobs.lock() else { continue };
            // Nobody else reaps it while this is held, so its pid stays its
            // own, and with it the number of the session.
            let Ok(mut child) = session.child.lock() else { continue };
            let running = matches!(child.try_wait(), Ok(None));
            if running && !late {
                continue; // It is the shell's to end its jobs.
            }
            if running {
                force_kill(&mut **child);
            }
            let Some(jobs) = jobs.as_mut() else { continue };
            jobs.shell_killed |= running;
            let others = jobs.left(&now, running, |words| shows(session, words));
            left += others.len();
            // A shell that went only since the look at the processes is in
            // it still, which hides the others for this round.
            if late || gone && ask && !jobs.asked {
                jobs.asked = true;
                for other in others {
                    Jobs::end(other, late);
                }
            }
        }
        if late {
            killed.get_or_insert_with(Instant::now);
        }
        if left == 0 || killed.is_some_and(|at| at.elapsed() >= KILL_GRACE) {
            return;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Whether one of the words is on the terminal or in its history.
fn shows(session: &Session, words: &[&str]) -> bool {
    let Ok(mut parser) = session.parser.lock() else { return true };
    let (lines, _) = history_lines(&mut parser);
    lines.iter().any(|line| {
        let text: String = line.iter().map(|cell| cell.0).collect();
        words.iter().any(|word| text.contains(word))
    })
}

/// SIGKILL, without the hangup and the grace period portable-pty's `kill`
/// starts with: both have been, and it would serve them one by one.
fn force_kill(child: &mut (dyn portable_pty::Child + Send + Sync)) {
    let child: &mut dyn portable_pty::Child = child;
    if let Some(process) = child.downcast_mut::<std::process::Child>() {
        let _ = process.kill();
    } else {
        let _ = child.kill();
    }
}

/// Hand a live session to the calling window. The pop-out adopts the
/// panel's shells instead of respawning them, so whatever was running
/// keeps running; from here on it is that window's close that ends them.
#[tauri::command]
pub fn pty_adopt(
    window: tauri::Window,
    manager: tauri::State<'_, PtyManager>,
    id: String,
) -> Result<PtySession, HostError> {
    let session = manager.get(&id)?;
    if session.closed.load(Ordering::SeqCst) {
        return Err(HostError::NotFound {
            path: format!("pty session {id}"),
        });
    }
    *session.owner.lock().map_err(poisoned)? = window.label().to_string();
    // It may have been hidden in the window it comes from.
    set_visible(&session, true);
    let (rows, cols) = *session.size.lock().map_err(poisoned)?;
    Ok(PtySession {
        id: session.id.clone(),
        shell: session.shell.clone(),
        cwd: session.cwd.clone(),
        privilege: session.privilege,
        rows,
        cols,
    })
}

/// The live sessions of the calling window.
#[tauri::command]
pub fn pty_list(
    window: tauri::Window,
    manager: tauri::State<'_, PtyManager>,
) -> Result<Vec<PtySession>, HostError> {
    let sessions = manager.sessions.lock().map_err(poisoned)?;
    let mut out = Vec::with_capacity(sessions.len());
    for s in sessions.values() {
        if *s.owner.lock().map_err(poisoned)? != window.label() {
            continue;
        }
        let (rows, cols) = *s.size.lock().map_err(poisoned)?;
        out.push(PtySession {
            id: s.id.clone(),
            shell: s.shell.clone(),
            cwd: s.cwd.clone(),
            privilege: s.privilege,
            rows,
            cols,
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

/// What a terminal is being used for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ShellUse {
    pub id: String,
    /// Something was typed or pasted into it since it started.
    pub used: bool,
    /// A program other than the shell has the keyboard.
    pub busy: bool,
    pub program: Option<String>,
}

/// How the calling window's terminals are used. Off the UI thread, since it
/// is asked every few seconds and goes through all processes.
#[tauri::command(async)]
pub fn pty_use(
    window: tauri::Window,
    manager: tauri::State<'_, PtyManager>,
) -> Result<Vec<ShellUse>, HostError> {
    uses(&manager, window.label())
}

/// The app starts another shell in place of one that is neither used nor
/// busy, so where it cannot be told, it is busy.
fn uses(manager: &PtyManager, owner: &str) -> Result<Vec<ShellUse>, HostError> {
    let mut sessions: Vec<Arc<Session>> = {
        let all = manager.sessions.lock().map_err(poisoned)?;
        let owned = all
            .values()
            .filter(|s| s.owner.lock().is_ok_and(|o| *o == owner));
        owned.cloned().collect()
    };
    sessions.sort_by(|a, b| a.id.cmp(&b.id));
    let mut now = None;
    let mut out = Vec::with_capacity(sessions.len());
    for session in &sessions {
        if session.closed.load(Ordering::SeqCst) || exit_code(session).is_some() {
            continue;
        }
        let front = match (session.privilege, session.pid, foreground(session)) {
            (PtyPrivilege::User, Some(pid), Some(group)) => {
                let name = session.shell.rsplit('/').next().unwrap_or_default();
                now.get_or_insert_with(Table::now).front(pid, name, group)
            }
            _ => Front::Program(None),
        };
        let (busy, program) = match front {
            Front::Shell => (false, None),
            Front::Program(name) => (true, name),
        };
        out.push(ShellUse {
            id: session.id.clone(),
            // Last, for what was typed while the processes were looked at.
            used: session.used.load(Ordering::SeqCst),
            busy,
            program,
        });
    }
    Ok(out)
}

/// The group that has the keyboard, where the system tells.
#[cfg(unix)]
fn foreground(session: &Session) -> Option<i32> {
    session.master.lock().ok()?.as_ref()?.process_group_leader()
}

#[cfg(not(unix))]
fn foreground(_: &Session) -> Option<i32> {
    None
}

/// Terminate every live session. Called on app exit so no orphan shells
/// survive the window closing.
pub fn shutdown_all(manager: &PtyManager) {
    let mut sessions: Vec<Arc<Session>> = match manager.sessions.lock() {
        Ok(mut s) => s.drain().map(|(_, v)| v).collect(),
        Err(_) => return,
    };
    let now = Table::now();
    for session in &sessions {
        hang_up(session, &now);
    }
    // A tab closed a moment ago is still being seen off by a thread that
    // ends with this process.
    if let Ok(mut leaving) = manager.leaving.lock() {
        sessions.append(&mut leaving);
    }
    see_off(&sessions);
}

/// Terminate the sessions a window held. A pop-out closed from its title
/// bar destroys the webview without unmounting anything, so nothing on
/// the renderer side gets to call `pty_kill`; its shells used to stay in
/// the table, running, until the app exited.
pub fn shutdown_window(manager: &PtyManager, label: &str) {
    let sessions = {
        let Ok(mut all) = manager.sessions.lock() else { return };
        let owned: Vec<String> = all
            .iter()
            .filter(|(_, s)| s.owner.lock().is_ok_and(|o| *o == label))
            .map(|(id, _)| id.clone())
            .collect();
        owned
            .iter()
            .filter_map(|id| all.remove(id))
            .collect::<Vec<_>>()
    };
    if !sessions.is_empty() {
        close_sessions(manager, sessions);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ansi_palette_covers_all_indices() {
        for i in 0u16..=255 {
            let hex = ansi_hex(i as u8);
            assert_eq!(hex.len(), 7, "index {i} produced {hex}");
            assert!(hex.starts_with('#'));
        }
    }

    #[test]
    fn cube_and_greyscale_endpoints() {
        assert_eq!(ansi_hex(16), "#000000");
        assert_eq!(ansi_hex(231), "#ffffff");
        assert_eq!(ansi_hex(232), "#080808");
    }

    #[test]
    fn default_color_is_none() {
        assert!(color_hex(vt100::Color::Default).is_none());
        assert_eq!(
            color_hex(vt100::Color::Rgb(1, 2, 3)).as_deref(),
            Some("#010203")
        );
    }

    #[test]
    fn search_walks_scrollback_and_screen() {
        let mut parser: SessionParser =
            vt100::Parser::new_with_callbacks(5, 20, 5000, TermSink::default());
        for i in 0..40 {
            parser.process(format!("line{i} Needle\r\n").as_bytes());
        }
        parser.screen_mut().set_scrollback(3);
        let (lines, max) = history_lines(&mut parser);
        assert_eq!(parser.screen().scrollback(), 3, "viewport restored");
        assert_eq!(lines.len(), max + 5);
        let first: String = lines[0].iter().map(|c| c.0).collect();
        assert_eq!(first.trim_end(), "line0 Needle");

        let mut out = Vec::new();
        let needle: Vec<char> = "needle".chars().collect();
        for (n, cells) in lines.iter().enumerate() {
            search_line(cells, &needle, false, n, &mut out);
        }
        assert_eq!(out.len(), 40);
        assert_eq!(out[0], PtyMatch { line: 0, col: 6, len: 6 });

        let mut exact = Vec::new();
        for (n, cells) in lines.iter().enumerate() {
            search_line(cells, &needle, true, n, &mut exact);
        }
        assert!(exact.is_empty(), "case-sensitive miss");
    }

    #[test]
    fn search_maps_wide_glyphs_to_their_columns() {
        let mut parser: SessionParser =
            vt100::Parser::new_with_callbacks(3, 20, 0, TermSink::default());
        parser.process("中文 abc".as_bytes());
        let (lines, _) = history_lines(&mut parser);
        let mut out = Vec::new();
        search_line(&lines[0], &['a', 'b', 'c'], false, 0, &mut out);
        assert_eq!(out, vec![PtyMatch { line: 0, col: 5, len: 3 }]);
        out.clear();
        search_line(&lines[0], &['文'], false, 0, &mut out);
        assert_eq!(out, vec![PtyMatch { line: 0, col: 2, len: 2 }]);
    }

    #[test]
    fn box_drawing_runs_are_capped_and_kept_apart_from_text() {
        let mut parser = vt100::Parser::new(3, 60, 0);
        let line = format!("ab{}cd", "─".repeat(40));
        parser.process(line.as_bytes());
        let (spans, _) = row_spans(parser.screen(), 0, 60);
        let texts: Vec<(u16, usize)> = spans.iter().map(|s| (s.col, s.text.chars().count())).collect();
        assert_eq!(
            texts,
            vec![(0, 2), (2, 16), (18, 16), (34, 8), (42, 2)],
            "{spans:?}"
        );
    }

    #[test]
    fn symbols_get_their_own_span_and_dim_is_not_bold() {
        let mut parser = vt100::Parser::new(3, 30, 0);
        parser.process("\x1b[2mhint\x1b[0m ⏺ done".as_bytes());
        let (spans, _) = row_spans(parser.screen(), 0, 30);
        assert!(spans[0].dim && !spans[0].bold, "{spans:?}");
        let glyph = spans.iter().find(|s| s.text == "⏺").expect("isolated glyph");
        assert_eq!(glyph.col, 5);
        let after = spans.iter().find(|s| s.text.contains("done")).expect("tail");
        assert_eq!(after.col, 6, "text after the glyph starts on its own column");
    }

    #[test]
    fn spans_merge_runs_and_drop_trailing_blanks() {
        let mut parser = vt100::Parser::new(3, 20, 0);
        parser.process(b"hello");
        let screen = parser.screen();
        let (spans, key) = row_spans(screen, 0, 20);
        assert_eq!(spans.len(), 1, "one unstyled run expected: {spans:?}");
        assert_eq!(spans[0].text, "hello");
        assert_eq!(spans[0].col, 0);
        assert!(!key.is_empty());
    }

    /// The whole scrollback path, against the same parser the host runs:
    /// enough output to overflow the screen, then a scroll back, then a
    /// read of what the renderer would paint.
    #[test]
    fn scrollback_moves_the_visible_window() {
        let mut parser = vt100::Parser::new(5, 20, 5000);
        for i in 0..40 {
            parser.process(format!("line{i}\r\n").as_bytes());
        }

        let screen = parser.screen();
        assert_eq!(screen.scrollback(), 0, "starts live");
        let (spans, _) = row_spans(screen, 0, 20);
        assert_eq!(spans[0].text, "line36", "bottom of the buffer: {spans:?}");

        // What build_frame's probe reports as the buffer length.
        let max = {
            let s = parser.screen_mut();
            let cur = s.scrollback();
            s.set_scrollback(usize::MAX);
            let m = s.scrollback();
            s.set_scrollback(cur);
            m
        };
        assert!(max >= 30, "scrollback should have filled up, got {max}");

        // What pty_scroll does with a wheel notch.
        parser.screen_mut().set_scrollback(3);
        assert_eq!(parser.screen().scrollback(), 3);
        let (spans, _) = row_spans(parser.screen(), 0, 20);
        assert_eq!(spans[0].text, "line33", "viewport moved up by 3: {spans:?}");

        // And the jump back to the bottom.
        parser.screen_mut().set_scrollback(0);
        let (spans, _) = row_spans(parser.screen(), 0, 20);
        assert_eq!(spans[0].text, "line36");
    }

    /// The alternate screen keeps no scrollback, which is why a wheel has
    /// to reach the program instead of moving a viewport. Asserting it
    /// here pins the behaviour the renderer's wheel routing depends on.
    #[test]
    fn the_alternate_screen_has_no_scrollback_to_move() {
        let mut parser = vt100::Parser::new(5, 20, 5000);
        for i in 0..40 {
            parser.process(format!("line{i}\r\n").as_bytes());
        }
        assert!(!parser.screen().alternate_screen());

        // DEC 1049: what a full-screen program sends on startup.
        parser.process(b"\x1b[?1049h");
        assert!(parser.screen().alternate_screen());
        for i in 0..40 {
            parser.process(format!("tui{i}\r\n").as_bytes());
        }

        let screen = parser.screen_mut();
        screen.set_scrollback(10);
        assert_eq!(screen.scrollback(), 0, "no history exists to scroll into");

        // Leaving it restores the shell's history untouched.
        parser.process(b"\x1b[?1049l");
        assert!(!parser.screen().alternate_screen());
        parser.screen_mut().set_scrollback(3);
        assert_eq!(parser.screen().scrollback(), 3);
    }

    #[test]
    fn mouse_reporting_reaches_the_frame() {
        let mut parser = vt100::Parser::new(5, 20, 100);
        assert_eq!(MouseMode::from(parser.screen().mouse_protocol_mode()), MouseMode::None);

        // DEC 1002 + 1006: button tracking with SGR encoding.
        parser.process(b"\x1b[?1002h\x1b[?1006h");
        assert_eq!(
            MouseMode::from(parser.screen().mouse_protocol_mode()),
            MouseMode::ButtonMotion
        );
        assert_eq!(
            MouseEncoding::from(parser.screen().mouse_protocol_encoding()),
            MouseEncoding::Sgr
        );
    }

    /// End-to-end: spawn a real shell through the same `build_command`
    /// path the app uses, run a command, and read the result back off the
    /// rendered grid. This is what proves the terminal runs actual
    /// programs rather than the simulated command table it replaced.
    #[test]
    fn spawned_shell_runs_a_real_command() {
        use portable_pty::{NativePtySystem, PtySize, PtySystem};
        use std::io::Read;

        let cwd = std::env::temp_dir().to_string_lossy().to_string();
        let shell = if std::path::Path::new("/bin/sh").exists() {
            "/bin/sh".to_string()
        } else {
            return; // no POSIX shell (Windows CI) — nothing to assert
        };

        let pty = NativePtySystem::default();
        let pair = pty
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("openpty");

        let cmd = build_command(&shell, &cwd, PtyPrivilege::User).expect("build_command");
        let mut child = pair.slave.spawn_command(cmd).expect("spawn");
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().expect("reader");
        let mut writer = pair.master.take_writer().expect("writer");

        // A marker the shell prompt cannot accidentally contain.
        writeln!(writer, "echo SPARKPTYOK; exit").expect("write");
        writer.flush().expect("flush");
        // Keep `writer` alive: dropping it closes the master write side and
        // the reader sees immediate EOF before the shell has produced
        // anything.

        let mut parser = vt100::Parser::new(24, 80, 0);
        let mut buf = [0u8; 4096];
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut saw_marker = false;

        while std::time::Instant::now() < deadline {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    parser.process(&buf[..n]);
                    // Read the marker off the RENDERED grid, not the raw
                    // byte stream, so this also covers span building.
                    let screen = parser.screen();
                    let (rows, cols) = screen.size();
                    for y in 0..rows {
                        let (spans, _) = row_spans(screen, y, cols);
                        let line: String = spans.iter().map(|s| s.text.as_str()).collect();
                        // The echoed command line also contains the marker,
                        // but it continues with "; exit". The output line
                        // ends at the marker (a shell prompt may precede it
                        // on the same rendered row).
                        if line.trim_end().ends_with("SPARKPTYOK") {
                            saw_marker = true;
                        }
                    }
                    if saw_marker {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }

        let _ = child.kill();
        let _ = child.wait();
        drop(writer);
        assert!(
            saw_marker,
            "shell output never reached the rendered grid; screen was:\n{}",
            parser.screen().contents()
        );
    }

    #[test]
    fn root_command_is_wrapped_in_a_privilege_helper() {
        // The elevated shell must go through pkexec/sudo — never through
        // sparkBook collecting a password itself.
        if is_root() || root_method() == "none" {
            return;
        }
        let cmd = build_command("/bin/sh", "/tmp", PtyPrivilege::Root).expect("build");
        let program = cmd.get_argv()[0].to_string_lossy().to_string();
        assert!(
            program.ends_with("pkexec") || program.ends_with("sudo"),
            "root sessions must be wrapped by a privilege helper, got {program}"
        );
    }

    #[test]
    fn user_command_runs_the_shell_directly() {
        let cmd = build_command("/bin/sh", "/tmp", PtyPrivilege::User).expect("build");
        let program = cmd.get_argv()[0].to_string_lossy().to_string();
        assert!(program.ends_with("sh"), "got {program}");
    }

    /// The writer thread is what keeps a blocked pty off the UI thread;
    /// what it must not cost is ordering, or keystrokes would arrive
    /// scrambled. It also has to let go of the writer when the session
    /// ends, or the master's write side stays open for the app's life.
    #[test]
    fn writer_thread_keeps_arrival_order_and_retires_when_closed() {
        struct Sink {
            bytes: Arc<Mutex<Vec<u8>>>,
            dropped: Arc<AtomicBool>,
        }
        impl Write for Sink {
            fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
                self.bytes.lock().unwrap().extend_from_slice(b);
                Ok(b.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        impl Drop for Sink {
            fn drop(&mut self) {
                self.dropped.store(true, Ordering::SeqCst);
            }
        }

        let bytes = Arc::new(Mutex::new(Vec::new()));
        let dropped = Arc::new(AtomicBool::new(false));
        let tx = spawn_writer(Box::new(Sink {
            bytes: bytes.clone(),
            dropped: dropped.clone(),
        }));

        let mut expected = String::new();
        for i in 0..2000 {
            let chunk = format!("{i},");
            expected.push_str(&chunk);
            tx.send(chunk.into_bytes()).expect("writer alive");
        }
        drop(tx);

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !dropped.load(Ordering::SeqCst) && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert!(dropped.load(Ordering::SeqCst), "writer thread never retired");
        assert_eq!(String::from_utf8(bytes.lock().unwrap().clone()).unwrap(), expected);
    }

    #[test]
    fn blank_row_yields_no_spans() {
        let parser = vt100::Parser::new(3, 20, 0);
        let (spans, _) = row_spans(parser.screen(), 1, 20);
        assert!(spans.is_empty());
    }
}

/// Whole sessions, driven the way the app drives them, with the events
/// collected instead of sent to a window.
#[cfg(all(test, target_os = "linux"))]
mod session_tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};
    use std::time::{Duration, Instant};

    struct Run {
        session: Arc<Session>,
        events: Receiver<PtyEvent>,
        /// The rows as a renderer that applied every frame would have them.
        grid: Vec<String>,
        title: Option<String>,
        frames: usize,
    }

    fn sh(script: &str) -> CommandBuilder {
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.arg("-c");
        cmd.arg(script);
        cmd
    }

    fn start(cmd: CommandBuilder) -> Run {
        start_as(PtyPrivilege::User, cmd)
    }

    fn start_as(privilege: PtyPrivilege, mut cmd: CommandBuilder) -> Run {
        cmd.cwd(std::env::temp_dir());
        cmd.env("TERM", "xterm-256color");
        let (tx, events) = channel();
        let tx = Mutex::new(tx);
        let info = PtySession {
            id: "pty-test".into(),
            shell: "sh".into(),
            cwd: "/tmp".into(),
            privilege,
            rows: 24,
            cols: 80,
        };
        let emit: Emit = Arc::new(move |e| {
            let _ = tx.lock().unwrap().send(e);
        });
        let (session, reader) = open_session(&info, "main", cmd, emit).expect("open");
        spawn_reader(session.clone(), reader);
        Run {
            session,
            events,
            grid: vec![String::new(); 24],
            title: None,
            frames: 0,
        }
    }

    impl Run {
        /// Apply events until `done` says so. False when `limit` passed first.
        fn until(&mut self, limit: Duration, mut done: impl FnMut(&Run, &PtyEvent) -> bool) -> bool {
            let deadline = Instant::now() + limit;
            loop {
                let left = deadline.saturating_duration_since(Instant::now());
                let Ok(event) = self.events.recv_timeout(left) else {
                    return false;
                };
                if let PtyEvent::Frame(f) = &event {
                    self.frames += 1;
                    self.title = f.title.clone();
                    for row in &f.lines {
                        let line = &mut self.grid[row.y as usize];
                        line.clear();
                        for span in &row.spans {
                            while line.chars().count() < span.col as usize {
                                line.push(' ');
                            }
                            line.push_str(&span.text);
                        }
                    }
                }
                if done(self, &event) {
                    return true;
                }
            }
        }

        fn shows(&self, text: &str) -> bool {
            self.grid.iter().any(|l| l.contains(text))
        }

        fn wait_for(&mut self, text: &str) {
            assert!(
                self.until(Duration::from_secs(10), |r, _| r.shows(text)),
                "never saw {text:?} in {:?}",
                self.grid
            );
        }

        fn send(&self, text: &str) {
            let slot = self.session.writer.lock().unwrap();
            slot.as_ref().expect("open").send(text.as_bytes().to_vec()).expect("writer alive");
        }

        fn pid(&self) -> u32 {
            self.session.pid.expect("pid")
        }

        /// Make the child refuse signals the way a uid-0 one does.
        fn refuse_signals(&self) {
            let mut slot = self.session.child.lock().unwrap();
            let real = std::mem::replace(&mut *slot, Box::new(Unsignallable(None)));
            *slot = Box::new(Unsignallable(Some(real)));
        }
    }

    #[derive(Debug)]
    struct Unsignallable(Option<Box<dyn portable_pty::Child + Send + Sync>>);

    impl portable_pty::ChildKiller for Unsignallable {
        fn kill(&mut self) -> std::io::Result<()> {
            Err(std::io::ErrorKind::PermissionDenied.into())
        }
        fn clone_killer(&self) -> Box<dyn portable_pty::ChildKiller + Send + Sync> {
            Box::new(Unsignallable(None))
        }
    }

    impl portable_pty::Child for Unsignallable {
        fn try_wait(&mut self) -> std::io::Result<Option<portable_pty::ExitStatus>> {
            self.0.as_mut().expect("child").try_wait()
        }
        fn wait(&mut self) -> std::io::Result<portable_pty::ExitStatus> {
            self.0.as_mut().expect("child").wait()
        }
        fn process_id(&self) -> Option<u32> {
            self.0.as_ref().and_then(|c| c.process_id())
        }
    }

    /// Running, as opposed to gone or waiting to be reaped.
    fn alive(pid: u32) -> bool {
        std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .ok()
            .and_then(|s| s.rsplit(')').next().map(|t| !t.trim_start().starts_with('Z')))
            .unwrap_or(false)
    }

    fn dies(pid: u32, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        while alive(pid) {
            if Instant::now() > deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        true
    }

    fn force_kill(pid: u32) {
        let _ = std::process::Command::new("kill").args(["-9", &pid.to_string()]).status();
    }

    /// Whether `work` finishes in time. It keeps running if it does not.
    fn finishes(limit: Duration, work: impl FnOnce() + Send + 'static) -> bool {
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            work();
            let _ = tx.send(());
        });
        rx.recv_timeout(limit).is_ok()
    }

    /// What the app's exit does to its sessions.
    fn end_sessions(sessions: Vec<Arc<Session>>) {
        let manager = PtyManager::default();
        let table = sessions.into_iter().enumerate();
        *manager.sessions.lock().unwrap() = table.map(|(i, s)| (i.to_string(), s)).collect();
        shutdown_all(&manager);
    }

    fn close_session(session: Arc<Session>) {
        close_sessions(&PtyManager::default(), vec![session]);
    }

    /// What src/bridge/pty.ts makes of the focus, the mouse and the keys.
    #[test]
    fn only_reports_of_the_focus_and_the_mouse_are_not_typing() {
        let click = "\x1b[<0;12;5M\x1b[<0;12;5m";
        let wheel = "\x1b[<65;3;4M".repeat(3);
        let old = "\x1b[M !!\x1b[M#\u{7ff}\u{100}";
        for report in [
            "\x1b[I",
            "\x1b[O",
            click,
            &wheel,
            old,
            "\x1b[O\x1b[M !!\x1b[I",
            "",
        ] {
            assert!(!typed(report), "{report:?}");
        }
        let keys = [
            "a", " ", "\r", "\t", "\x03", "\x1b", "\x1b[", "\x1b[A", "\x1bOA", "\x1b[Z", "\x1b[27u",
        ];
        let pasted = [
            "\x1b[200~\x1b[I\x1b[201~",
            "\x1b[Ils",
            "\x1b[<0;1;1Mx",
            "\x1b[M ",
            "\x1b[<0;1",
            "\x1b[<x",
        ];
        for text in keys.iter().chain(&pasted) {
            assert!(typed(text), "{text:?}");
        }
    }

    /// A root shell belongs to uid 0, so no signal of ours reaches it.
    /// What ends it is the hangup the kernel sends once the master closes.
    #[test]
    fn a_busy_shell_that_refuses_signals_does_not_hold_up_the_exit() {
        let mut run = start(sh("echo ready; exec sleep 1000"));
        run.wait_for("ready");
        run.refuse_signals();
        let pid = run.pid();
        let session = run.session.clone();
        let returned = finishes(Duration::from_secs(4), move || end_sessions(vec![session]));
        let died = dies(pid, Duration::from_secs(2));
        force_kill(pid);
        assert!(returned, "the exit waited on a child it cannot signal");
        assert!(died, "closing the master should have hung up its tty");
    }

    #[test]
    fn stubborn_shells_share_one_deadline() {
        let mut runs: Vec<Run> = (0..10)
            .map(|_| start(sh("trap '' HUP; echo ready; while :; do sleep 0.2; done")))
            .collect();
        for run in &mut runs {
            run.wait_for("ready");
        }
        let pids: Vec<u32> = runs.iter().map(Run::pid).collect();
        let sessions = runs.iter().map(|r| r.session.clone()).collect();
        let started = Instant::now();
        end_sessions(sessions);
        let took = started.elapsed();
        // Dead or about to be: no more signals are sent once it returned.
        let left: Vec<_> = pids.iter().filter(|p| !dies(**p, Duration::from_secs(3))).collect();
        assert!(left.is_empty(), "still running: {left:?}");
        assert!(took < Duration::from_millis(3000), "ten shells took {took:?}");
    }

    #[test]
    fn closing_a_tab_does_not_run_a_half_typed_command() {
        let marker = std::env::temp_dir().join(format!("spark-typed-{}", std::process::id()));
        let _ = std::fs::remove_file(&marker);
        let mut cmd = CommandBuilder::new("/bin/bash");
        cmd.args(["--norc", "--noprofile", "-i"]);
        cmd.env("PS1", "ready> ");
        let mut run = start(cmd);
        run.wait_for("ready>");
        run.send(&format!("touch {}", marker.display()));
        run.wait_for("spark-typed");
        run.refuse_signals();
        let pid = run.pid();
        close_session(run.session.clone());
        let died = dies(pid, Duration::from_secs(3));
        force_kill(pid);
        let ran = marker.exists();
        let _ = std::fs::remove_file(&marker);
        assert!(!ran, "the unfinished command ran when the tab closed");
        assert!(died, "the shell outlived its tab");
    }

    /// The shells this machine has. Each treats its jobs in its own way when
    /// the terminal goes.
    fn shells() -> impl Iterator<Item = &'static str> {
        let path = std::env::var("PATH").unwrap_or_default();
        ["bash", "dash", "zsh", "fish"]
            .into_iter()
            .filter(move |shell| path.split(':').any(|dir| std::path::Path::new(dir).join(shell).exists()))
    }

    fn interactive(shell: &str) -> Run {
        let mut cmd = CommandBuilder::new(shell);
        cmd.args(match shell {
            "bash" => &["--norc", "--noprofile", "-i"][..],
            "zsh" => &["-f", "-i"],
            "fish" => &["--no-config", "-i", "-C", "function fish_prompt; echo 'ready> '; end"],
            _ => &["-i"],
        });
        cmd.env("PS1", "ready> ");
        let mut run = start(cmd);
        run.wait_for("ready>");
        run
    }

    /// Type each line, where `F` is a file the job leaves its pid in, and
    /// give back the names and the pids.
    fn run_jobs(run: &mut Run, tag: &str, jobs: &[(&'static str, &str)]) -> Vec<(&'static str, u32)> {
        let dir = std::env::temp_dir().join(format!("spark-jobs-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let mut pids = Vec::new();
        for (i, (name, line)) in jobs.iter().enumerate() {
            let file = dir.join(i.to_string());
            run.send(&format!("{}\r", line.replace('F', &file.to_string_lossy())));
            let deadline = Instant::now() + Duration::from_secs(10);
            let pid = loop {
                let text = std::fs::read_to_string(&file).unwrap_or_default();
                if let Ok(pid) = text.trim().parse() {
                    break pid;
                }
                assert!(Instant::now() < deadline, "{tag}: {name} never started");
                run.until(Duration::from_millis(20), |_, _| false);
            };
            if *name == "stopped" {
                run.send("\x1a");
            }
            // Until the shell reads the next line.
            run.until(Duration::from_millis(400), |_, _| false);
            assert!(alive(pid), "{tag}: {name} was over before the terminal closed: {:?}", run.grid);
            pids.push((*name, pid));
        }
        let _ = std::fs::remove_dir_all(dir);
        pids
    }

    /// How the terminal is used once `done` agrees. Shells take their time.
    fn use_when(manager: &PtyManager, what: &str, done: impl Fn(&ShellUse) -> bool) -> ShellUse {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let mut all = uses(manager, "main").unwrap();
            assert_eq!(all.len(), 1, "{what}");
            let now = all.remove(0);
            if done(&now) {
                return now;
            }
            assert!(Instant::now() < deadline, "{what}: {now:?}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn managed(run: &Run) -> PtyManager {
        let manager = PtyManager::default();
        manager
            .sessions
            .lock()
            .unwrap()
            .insert(run.session.id.clone(), run.session.clone());
        manager
    }

    #[test]
    fn a_terminal_is_unused_until_something_is_typed_and_busy_while_it_runs() {
        for shell in shells() {
            let run = interactive(shell);
            let manager = managed(&run);
            let type_in = |text: &str| write(&run.session, text.into()).unwrap();

            assert!(
                !use_when(&manager, shell, |u| !u.busy).used,
                "{shell}: fresh"
            );
            assert!(uses(&manager, "another window").unwrap().is_empty());
            type_in("\x1b[I\x1b[O");
            assert!(
                !use_when(&manager, shell, |u| !u.busy).used,
                "{shell}: only looked at"
            );
            type_in("s");
            assert!(
                use_when(&manager, shell, |u| !u.busy).used,
                "{shell}: a letter"
            );
            // The reports are on the line of a shell that did not ask for them.
            type_in("\x15sleep 1000\r");
            let asleep = use_when(&manager, shell, |u| u.program.as_deref() == Some("sleep"));
            assert!(asleep.busy && asleep.used, "{shell}: {asleep:?}");
            type_in("\x03");
            let after = use_when(&manager, shell, |u| !u.busy);
            assert!(after.used && after.program.is_none(), "{shell}: {after:?}");

            assert_eq!(manager.shells(), [("pty-test".to_string(), run.pid())]);
            end_sessions(vec![run.session.clone()]);
            assert!(
                uses(&manager, "main").unwrap().is_empty(),
                "{shell}: closed"
            );
            assert!(manager.shells().is_empty());
        }
    }

    /// Nobody typed any of it, and it is not to be ended all the same.
    #[test]
    fn what_a_startup_file_runs_makes_a_terminal_busy() {
        let rc = std::env::temp_dir().join(format!("spark-rc-{}", std::process::id()));
        for line in ["sleep 1000", "exec sleep 1000", "sleep 1000 &"] {
            std::fs::write(&rc, format!("{line}\n")).unwrap();
            let mut cmd = CommandBuilder::new("/bin/bash");
            cmd.args(["--rcfile", &rc.to_string_lossy(), "-i"]);
            let run = start(cmd);
            let manager = managed(&run);
            let now = use_when(&manager, line, |u| u.program.as_deref() == Some("sleep"));
            end_sessions(vec![run.session.clone()]);
            assert!(now.busy && !now.used, "{line}: {now:?}");
        }
        let _ = std::fs::remove_file(rc);
    }

    #[test]
    fn a_root_shell_is_always_busy() {
        let run = start_as(PtyPrivilege::Root, sh("echo ready; read line"));
        let manager = managed(&run);
        let now = uses(&manager, "main").unwrap();
        end_sessions(vec![run.session.clone()]);
        assert!(
            now[0].busy && !now[0].used && now[0].program.is_none(),
            "{now:?}"
        );
    }

    fn in_session(shell: u32) -> Vec<u32> {
        let out = std::process::Command::new("ps").args(["-o", "pid=", "-s", &shell.to_string()]).output();
        String::from_utf8_lossy(&out.unwrap().stdout).split_whitespace().map(|p| p.parse().unwrap()).collect()
    }

    fn last_pid(shell: &str) -> &'static str {
        if shell == "fish" { "$last_pid" } else { "$!" }
    }

    #[test]
    fn closing_a_terminal_ends_everything_that_runs_in_it() {
        let mut left = Vec::new();
        for shell in shells() {
            for quit in [false, true] {
                let mut run = interactive(shell);
                let tag = format!("{shell}-{}", if quit { "quit" } else { "close" });
                let background = format!("sleep 999 & echo {} > F", last_pid(shell));
                let mut pids = run_jobs(&mut run, &tag, &[
                    ("background", &background),
                    ("catches the hangup", "sh -c 'trap : HUP; echo $$ > F; while :; do sleep 0.3; done' &"),
                    ("ignores the hangup", "sh -c 'trap \"\" HUP; echo $$ > F; while :; do sleep 0.3; done' &"),
                    ("orphan", "sh -c 'sleep 999 & echo $! > F'"),
                    ("stopped", "sh -c 'echo $$ > F; exec sleep 999'"),
                    ("foreground, ignores the hangup", "sh -c 'trap \"\" HUP; sleep 999 & echo $$ > F; wait'"),
                ]);
                pids.push(("shell", run.pid()));
                let named: Vec<u32> = pids.iter().map(|p| p.1).collect();
                let others = in_session(run.pid()).into_iter().filter(|p| !named.contains(p));
                pids.extend(others.map(|pid| ("a child of these", pid)));
                if quit {
                    // No more signals are sent once this returns.
                    end_sessions(vec![run.session.clone()]);
                } else {
                    close_session(run.session.clone());
                }
                for (name, pid) in pids {
                    if !dies(pid, Duration::from_secs(3)) {
                        left.push(format!("{tag}: {name}"));
                        force_kill(pid);
                    }
                }
            }
        }
        assert!(left.is_empty(), "still running: {left:#?}");
    }

    /// The inner shell is a job of the outer one, and has jobs of its own.
    #[test]
    fn a_shell_inside_the_shell_counts_too() {
        for (line, stays) in [("sleep 999 & echo $! > F", false), ("sleep 999 & echo $! > F; disown", true)] {
            let mut run = interactive("bash");
            run.send("PS1='inner> ' bash --norc --noprofile -i\r");
            run.wait_for("inner>");
            let pid = run_jobs(&mut run, "inner", &[("background", line)])[0].1;
            end_sessions(vec![run.session.clone()]);
            std::thread::sleep(Duration::from_millis(50));
            let stayed = alive(pid);
            force_kill(pid);
            assert_eq!(stayed, stays, "{line}");
        }
    }

    /// A dev server in the background and something in front of it. Whether
    /// the shell passes the hangup on used to hang on a few microseconds.
    #[test]
    fn a_background_job_ends_every_time() {
        let mut runs: Vec<(Run, u32)> = (0..10)
            .map(|i| {
                let mut run = interactive("bash");
                let pids = run_jobs(&mut run, &format!("race{i}"), &[
                    ("background", "sleep 999 & echo $! > F"),
                    ("foreground", "sh -c 'echo $$ > F; exec sleep 998'"),
                ]);
                (run, pids[0].1)
            })
            .collect();
        for (run, _) in &mut runs {
            close_session(run.session.clone());
        }
        let left = runs.iter().filter(|(_, job)| !dies(*job, Duration::from_secs(1))).count();
        for (_, job) in &runs {
            force_kill(*job);
        }
        assert_eq!(left, 0, "of ten background jobs");
    }

    #[test]
    fn what_was_detached_on_purpose_stays() {
        let mut ended = Vec::new();
        for shell in shells() {
            let mut run = interactive(shell);
            let background = format!("sleep 999 & echo {} > F", last_pid(shell));
            let mut jobs = vec![
                ("setsid", "setsid sh -c 'echo $$ > F; exec sleep 999' &"),
                ("nohup", "nohup sh -c 'echo $$ > F; exec sleep 999' >/dev/null 2>&1 &"),
                ("nohup, to its own file", "nohup sh -c 'echo $$ > F; exec sleep 999' &"),
            ];
            if shell != "dash" {
                let disowned = format!("{background}; disown");
                let catches = "sh -c 'trap : HUP; echo $$ > F; while :; do sleep 0.3; done' & disown";
                jobs.push(("disown", Box::leak(disowned.into_boxed_str())));
                jobs.push(("disown, catches the hangup", catches));
            }
            jobs.push(("nohup in the foreground", "nohup sh -c 'echo $$ > F; exec sleep 999'"));
            let pids = run_jobs(&mut run, &format!("{shell}-detached"), &jobs);
            let pid = run.pid();
            end_sessions(vec![run.session.clone()]);
            std::thread::sleep(Duration::from_millis(300));
            assert!(!alive(pid), "{shell} itself goes");
            for (name, pid) in pids {
                if !alive(pid) {
                    ended.push(format!("{shell}: {name}"));
                }
                force_kill(pid);
            }
        }
        let _ = std::fs::remove_file(std::env::temp_dir().join("nohup.out"));
        assert!(ended.is_empty(), "ended with the terminal: {ended:#?}");
    }

    /// `sleep` keeps the slave side open, so the master never sees EOF.
    #[test]
    fn a_shell_that_exits_with_a_job_still_on_the_tty_is_reported() {
        let mut run = start(sh("trap '' HUP; sleep 6 & echo bye; exit 3"));
        let mut code = None;
        let reported = run.until(Duration::from_secs(5), |_, e| {
            if let PtyEvent::Exit(e) = e {
                code = Some(e.code);
            }
            code.is_some()
        });
        assert!(reported, "the exit was never reported");
        assert_eq!(code, Some(3));
        assert!(run.shows("bye"), "its last output is painted first");
    }

    /// The same, while the job floods the tty: there is no quiet moment
    /// to notice the exit in.
    #[test]
    fn a_job_that_keeps_printing_does_not_hide_the_exit() {
        let mut run = start(sh("trap '' HUP; (while echo noise; do :; done) & sleep 0.2; exit 4"));
        let reported = run.until(Duration::from_secs(5), |_, e| {
            matches!(e, PtyEvent::Exit(e) if e.code == 4)
        });
        end_sessions(vec![run.session.clone()]);
        assert!(reported, "the exit was never reported");
    }

    #[test]
    fn a_hidden_session_paints_about_once_a_second() {
        let mut run = start(sh(
            "i=0; echo ready; while [ $i -lt 4000 ]; do echo line$i; i=$((i+1)); sleep 0.005; done",
        ));
        run.wait_for("ready");
        set_visible(&run.session, false);
        // Whatever was already on its way.
        run.until(Duration::from_millis(100), |_, _| false);
        run.frames = 0;
        run.until(Duration::from_millis(2500), |_, _| false);
        let hidden = run.frames;

        set_visible(&run.session, true);
        let full = run.until(Duration::from_millis(500), |_, e| {
            matches!(e, PtyEvent::Frame(f) if f.full && f.lines.len() == 24)
        });
        run.frames = 0;
        run.until(Duration::from_millis(500), |_, _| false);
        let shown = run.frames;
        end_sessions(vec![run.session.clone()]);
        assert!((1..=4).contains(&hidden), "{hidden} frames in 2.5 s while hidden");
        assert!(full, "showing it again repaints everything");
        assert!(shown > 5, "{shown} frames in 0.5 s once visible");
    }

    #[test]
    fn a_hidden_session_still_reports_title_bell_and_exit_at_once() {
        let mut run = start(sh(
            "stty -echo; echo ready; read a; echo one; read a; printf '\\033]0;busy\\007\\007two\\n'; read a; echo three; exit 7",
        ));
        run.wait_for("ready");
        set_visible(&run.session, false);
        let soon = Duration::from_millis(700);
        // Spends this second's frame, so what follows cannot ride on it.
        run.send("\n");
        run.wait_for("one");

        run.send("\n");
        let mut rang = false;
        let told = run.until(soon, |r, e| {
            rang |= matches!(e, PtyEvent::Bell(_));
            rang && r.title.as_deref() == Some("busy")
        });
        assert!(told, "title {:?}, bell {rang}", run.title);

        run.send("\n");
        let ended = run.until(soon, |_, e| matches!(e, PtyEvent::Exit(e) if e.code == 7));
        assert!(ended, "the exit waited for the next frame");
        // Nothing the title frame skipped may be missing from the screen.
        for text in ["one", "two", "three"] {
            assert!(run.shows(text), "{text} was never painted: {:?}", run.grid);
        }
    }

    fn screen_text(parser: &SessionParser) -> String {
        let text = parser.screen().contents();
        text.lines().map(str::trim_end).collect::<Vec<_>>().join("\n")
    }

    fn filled(lines: usize) -> SessionParser {
        let mut parser = vt100::Parser::new_with_callbacks(24, 80, 5000, TermSink::default());
        for i in 0..lines {
            parser.process(format!("line{i}\r\n").as_bytes());
        }
        parser.process(b"prompt> ");
        parser
    }

    fn history(parser: &mut SessionParser) -> String {
        let (lines, _) = history_lines(parser);
        lines
            .iter()
            .map(|l| l.iter().map(|c| c.0).collect::<String>().trim_end().to_string())
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn a_shorter_terminal_keeps_the_newest_rows() {
        let mut parser = filled(20);
        resize_parser(&mut parser, 8, 80);
        let text = screen_text(&parser);
        assert!(text.ends_with("line19\nprompt>"), "{text}");
        assert_eq!(parser.screen().cursor_position(), (7, 8), "the cursor stays on the prompt");
        let all = history(&mut parser);
        for i in 0..20 {
            assert!(all.contains(&format!("line{i}\n")), "line{i} was lost:\n{all}");
        }
        // Typing goes on where the prompt is.
        parser.process(b"ls");
        assert!(screen_text(&parser).ends_with("prompt> ls"));
    }

    #[test]
    fn a_shorter_terminal_with_room_to_spare_scrolls_nothing() {
        let mut parser = filled(3);
        resize_parser(&mut parser, 8, 80);
        assert!(screen_text(&parser).starts_with("line0\n"));
        assert_eq!(parser.screen().cursor_position(), (3, 8));
    }

    /// Below the cursor is still content: a completion menu, a progress list.
    #[test]
    fn rows_below_the_cursor_survive_too() {
        let mut parser = filled(12);
        parser.process(b"\r\nmenu1\r\nmenu2\x1b[2A\x1b[9G");
        assert_eq!(parser.screen().cursor_position(), (12, 8));
        resize_parser(&mut parser, 8, 80);
        assert!(screen_text(&parser).ends_with("prompt>\nmenu1\nmenu2"));
        assert_eq!(parser.screen().cursor_position(), (5, 8));
    }

    /// The shell's screen is hidden behind an editor, and shrinks with it.
    #[test]
    fn the_shells_rows_survive_a_resize_made_inside_a_full_screen_program() {
        let mut parser = filled(20);
        parser.process(b"\x1b[31m\x1b[?1049h\x1b[H\x1b[32mtui");
        resize_parser(&mut parser, 8, 80);
        assert!(parser.screen().alternate_screen());
        assert!(screen_text(&parser).starts_with("tui"));
        parser.process(b"x");
        assert_eq!(parser.screen().cell(0, 3).unwrap().fgcolor(), vt100::Color::Idx(2));
        parser.process(b"\x1b[?1049l");
        assert!(screen_text(&parser).ends_with("line19\nprompt>"), "{}", screen_text(&parser));
        assert_eq!(parser.screen().cursor_position(), (7, 8));
        parser.process(b"y");
        assert_eq!(parser.screen().cell(7, 8).unwrap().fgcolor(), vt100::Color::Idx(1));
        assert!(history(&mut parser).contains("line0\n"));
    }

    /// The reader stops wherever a read ended, often inside a sequence.
    #[test]
    fn a_resize_between_two_halves_of_a_sequence_leaves_it_whole() {
        let mut parser = filled(20);
        parser.process(b"\x1b[3");
        resize_parser(&mut parser, 8, 80);
        parser.process(b"1mred");
        let text = screen_text(&parser);
        assert!(text.ends_with("prompt> red"), "{text}");
        assert_eq!(parser.screen().cell(7, 8).unwrap().fgcolor(), vt100::Color::Idx(1));
    }
}
