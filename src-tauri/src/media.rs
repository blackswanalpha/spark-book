//! Streams the films and sounds the user opened to the webview, over HTTP on
//! 127.0.0.1.
//!
//! WebKitGTK plays media through GStreamer, which reads http addresses and
//! none of a custom scheme, so the asset protocol that serves the other
//! platforms never plays on Linux.
//!
//! An address holds a random token for its one file. Whoever does not have
//! it gets a 404, and there is no header that would let a web page read an
//! answer. One request per connection and one thread per connection, which
//! keeps a seek simple: the player hangs up and asks again from elsewhere.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

/// Answered at the same time. Further ones wait for their turn.
const MAX_CONNECTIONS: usize = 64;
/// Longest request read. A player sends a few hundred bytes.
const MAX_HEAD: usize = 16 << 10;
/// For the request to arrive. The answer has no limit, because a paused
/// player may leave it lying for as long as it likes.
const HEAD_WAIT: Duration = Duration::from_secs(10);

/// Starts with the first address asked for.
#[derive(Default)]
pub struct MediaServer(Mutex<Option<Arc<Shared>>>);

struct Shared {
    port: u16,
    /// What each token stands for.
    files: Mutex<HashMap<String, PathBuf>>,
    busy: Mutex<usize>,
    freed: Condvar,
}

/// A panic ends the app in a release build, so a lock is never lost to one.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl MediaServer {
    /// Where the webview plays `path` from. The same file keeps its address,
    /// also after it was written again.
    pub fn address(&self, path: &Path) -> io::Result<String> {
        let mut running = lock(&self.0);
        let shared = match &*running {
            Some(shared) => shared,
            None => running.insert(start()?),
        };
        let mut files = lock(&shared.files);
        let known = files.iter().find(|(_, p)| *p == path).map(|(token, _)| token.clone());
        let token = match known {
            Some(token) => token,
            None => {
                let token = new_token()?;
                files.insert(token.clone(), path.to_path_buf());
                token
            }
        };
        Ok(format!("http://127.0.0.1:{}/{token}", shared.port))
    }
}

/// 128 bits nobody can guess, in hex.
fn new_token() -> io::Result<String> {
    let mut bytes = [0u8; 16];
    File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn start() -> io::Result<Arc<Shared>> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let shared = Arc::new(Shared {
        port: listener.local_addr()?.port(),
        files: Mutex::default(),
        busy: Mutex::default(),
        freed: Condvar::new(),
    });
    let ours = shared.clone();
    thread::Builder::new()
        .name("media".into())
        .spawn(move || accept(&listener, &ours))?;
    Ok(shared)
}

/// One of the places for a connection. Free again when dropped.
struct Place(Arc<Shared>);

impl Place {
    fn wait(shared: &Arc<Shared>) -> Self {
        let mut busy = lock(&shared.busy);
        while *busy >= MAX_CONNECTIONS {
            busy = shared.freed.wait(busy).unwrap_or_else(PoisonError::into_inner);
        }
        *busy += 1;
        Place(shared.clone())
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        *lock(&self.0.busy) -= 1;
        self.0.freed.notify_one();
    }
}

fn accept(listener: &TcpListener, shared: &Arc<Shared>) {
    loop {
        let Ok((stream, _)) = listener.accept() else {
            // Out of file handles, most likely. They come back.
            thread::sleep(Duration::from_millis(50));
            continue;
        };
        let place = Place::wait(shared);
        // When no thread can be had, this hangs up and frees the place.
        let _ = thread::Builder::new()
            .name("media-file".into())
            .spawn(move || serve(stream, &place.0));
    }
}

/// Answers one request. An error is a player that hung up, which it does
/// with every seek.
fn serve(mut stream: TcpStream, shared: &Shared) -> io::Result<()> {
    let answer = match read_head(&mut stream)? {
        Some(head) => answer(&head, shared),
        None => Answer::empty("431 Request Header Fields Too Large"),
    };
    let Answer { status, headers, body } = answer;
    let mut head = format!("HTTP/1.1 {status}\r\nConnection: close\r\nCache-Control: no-store\r\n");
    for (name, value) in headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    if let Some((mut file, start, length)) = body {
        file.seek(SeekFrom::Start(start))?;
        // The kernel copies this, without the file passing through here. A
        // file cut short in the meantime ends the answer early.
        io::copy(&mut file.take(length), &mut stream)?;
    }
    Ok(())
}

/// Everything up to the empty line, or nothing when it is too long.
fn read_head(stream: &mut TcpStream) -> io::Result<Option<Vec<u8>>> {
    let until = Instant::now() + HEAD_WAIT;
    let mut head = Vec::new();
    let mut part = [0; 2048];
    loop {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        stream.set_read_timeout(Some(left))?;
        let n = stream.read(&mut part)?;
        if n == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        head.extend_from_slice(&part[..n]);
        if head.len() > MAX_HEAD {
            return Ok(None);
        }
        if let Some(end) = head.windows(4).position(|w| w == b"\r\n\r\n") {
            head.truncate(end);
            return Ok(Some(head));
        }
    }
}

struct Answer {
    status: &'static str,
    headers: Vec<(&'static str, String)>,
    /// The file, where to start in it and how much to send.
    body: Option<(File, u64, u64)>,
}

impl Answer {
    fn empty(status: &'static str) -> Self {
        Answer { status, headers: vec![("Content-Length", "0".into())], body: None }
    }

    fn with(mut self, name: &'static str, value: impl Into<String>) -> Self {
        self.headers.push((name, value.into()));
        self
    }
}

fn answer(head: &[u8], shared: &Shared) -> Answer {
    let head = String::from_utf8_lossy(head);
    let mut lines = head.split("\r\n");
    let words: Vec<&str> = lines.next().unwrap_or_default().split(' ').collect();
    let &[method, target, "HTTP/1.1" | "HTTP/1.0"] = words.as_slice() else {
        return Answer::empty("400 Bad Request");
    };
    if !matches!(method, "GET" | "HEAD") {
        return Answer::empty("405 Method Not Allowed").with("Allow", "GET, HEAD");
    }
    let (mut host, mut range) = (None, None);
    for (name, value) in lines.filter_map(|l| l.split_once(':')) {
        if name.eq_ignore_ascii_case("host") {
            host = Some(value.trim());
        } else if name.eq_ignore_ascii_case("range") {
            range = Some(value.trim());
        }
    }
    // Under another name, the request comes from a page that had its own
    // name point to this machine.
    if host != Some(format!("127.0.0.1:{}", shared.port).as_str()) {
        return Answer::empty("404 Not Found");
    }
    // The query only tells one version of a file from the next.
    let token = target.split('?').next().unwrap_or_default().strip_prefix('/');
    let Some(path) = token.and_then(|t| lock(&shared.files).get(t).cloned()) else {
        return Answer::empty("404 Not Found");
    };
    let Some((file, size)) = open(&path) else {
        return Answer::empty("404 Not Found");
    };

    let get = method == "GET";
    let (status, start, length) = match span(range.filter(|_| get), size) {
        Span::Whole => ("200 OK", 0, size),
        Span::Part(first, last) => ("206 Partial Content", first, last - first + 1),
        Span::Outside => {
            return Answer::empty("416 Range Not Satisfiable").with("Content-Range", format!("bytes */{size}"));
        }
    };
    let mut answer = Answer {
        status,
        headers: vec![("Content-Length", length.to_string())],
        body: get.then_some((file, start, length)),
    }
    .with("Accept-Ranges", "bytes")
    .with("Content-Type", mime(&path))
    .with("X-Content-Type-Options", "nosniff");
    if status.starts_with("206") {
        answer = answer.with("Content-Range", format!("bytes {start}-{}/{size}", start + length - 1));
    }
    answer
}

/// The file and its size, when `path` still is one. Asked before it is
/// opened, because opening a pipe waits for someone to write to it.
fn open(path: &Path) -> Option<(File, u64)> {
    if !path.is_file() {
        return None;
    }
    let file = File::open(path).ok()?;
    let size = file.metadata().ok()?.len();
    Some((file, size))
}

/// The part of a file that a Range header asks for.
#[derive(Debug, PartialEq)]
enum Span {
    Whole,
    /// Both ends included.
    Part(u64, u64),
    /// None of it is in the file.
    Outside,
}

/// A range that cannot be read is ignored and the file sent whole, as the
/// standard has it. So are several at once, which players do not ask for.
fn span(range: Option<&str>, size: u64) -> Span {
    let Some((unit, wanted)) = range.and_then(|r| r.split_once('=')) else {
        return Span::Whole;
    };
    let Some((first, last)) = wanted.split_once('-').filter(|_| unit.trim().eq_ignore_ascii_case("bytes")) else {
        return Span::Whole;
    };
    let (first, last) = (first.trim(), last.trim());
    let number = |s: &str| {
        let digits = !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
        // Too long for 64 bits is past the end of any file.
        digits.then(|| s.parse::<u64>().unwrap_or(u64::MAX))
    };
    match (number(first), number(last)) {
        (Some(a), Some(b)) if a > b => Span::Whole,
        (Some(a), Some(_)) if a >= size => Span::Outside,
        (Some(a), Some(b)) => Span::Part(a, b.min(size - 1)),
        (Some(a), None) if last.is_empty() && a >= size => Span::Outside,
        (Some(a), None) if last.is_empty() => Span::Part(a, size - 1),
        (None, Some(n)) if first.is_empty() && (n == 0 || size == 0) => Span::Outside,
        (None, Some(n)) if first.is_empty() => Span::Part(size.saturating_sub(n), size - 1),
        _ => Span::Whole,
    }
}

/// As `mediaMime` in src/bridge/commands.ts.
fn mime(path: &Path) -> &'static str {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "wmv" => "video/x-ms-wmv",
        "flv" => "video/x-flv",
        "3gp" => "video/3gpp",
        "mpg" | "mpeg" | "vob" => "video/mpeg",
        "m2ts" => "video/mp2t",
        "mxf" => "application/mxf",
        "mp3" | "mp2" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "flac" => "audio/flac",
        "m4a" | "m4b" => "audio/mp4",
        "aac" => "audio/aac",
        "weba" => "audio/webm",
        "aiff" | "aif" => "audio/aiff",
        "wma" => "audio/x-ms-wma",
        "mka" => "audio/x-matroska",
        "ac3" => "audio/ac3",
        "au" => "audio/basic",
        "wv" => "audio/x-wavpack",
        "mid" | "midi" => "audio/midi",
        "caf" => "audio/x-caf",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const G: u64 = 1 << 30;

    #[test]
    fn a_range_is_read_as_the_standard_says() {
        use Span::*;
        for (range, size, want) in [
            (None, 100, Whole),
            (Some("bytes=0-"), 100, Part(0, 99)),
            (Some("bytes=40-"), 100, Part(40, 99)),
            (Some("bytes=0-0"), 100, Part(0, 0)),
            (Some("bytes=10-19"), 100, Part(10, 19)),
            (Some("bytes=90-500"), 100, Part(90, 99)),
            (Some("Bytes = 10 - 19 "), 100, Part(10, 19)),
            // The last so many bytes.
            (Some("bytes=-10"), 100, Part(90, 99)),
            (Some("bytes=-500"), 100, Part(0, 99)),
            (Some("bytes=-0"), 100, Outside),
            // Past the end.
            (Some("bytes=100-"), 100, Outside),
            (Some("bytes=100-200"), 100, Outside),
            (Some("bytes=0-"), 0, Outside),
            (Some("bytes=-5"), 0, Outside),
            // Numbers no file reaches, and none that fit in 64 bits.
            (Some("bytes=5-99999999999999999999999"), 100, Part(5, 99)),
            (Some("bytes=99999999999999999999999-"), 100, Outside),
            (Some("bytes=-99999999999999999999999"), 100, Part(0, 99)),
            // Beyond what 32 bits count.
            (Some("bytes=5368709120-"), 6 * G, Part(5 * G, 6 * G - 1)),
            // Not understood, or several at once: the whole file is a valid answer.
            (Some("bytes=20-10"), 100, Whole),
            (Some("bytes=0-1,5-6"), 100, Whole),
            (Some("bytes=-"), 100, Whole),
            (Some("bytes=a-b"), 100, Whole),
            (Some("bytes=+1-5"), 100, Whole),
            (Some("bytes=1-2-3"), 100, Whole),
            (Some("bytes"), 100, Whole),
            (Some("lines=0-5"), 100, Whole),
            (Some(""), 100, Whole),
        ] {
            assert_eq!(span(range, size), want, "{range:?} of {size}");
        }
    }

    /* ---------- Over a socket ---------- */

    struct Scratch(PathBuf);
    impl Scratch {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("spark-media-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Scratch(dir)
        }
        fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let p = self.0.join(name);
            std::fs::write(&p, bytes).unwrap();
            p
        }
    }
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    struct Got {
        status: u16,
        head: String,
        body: Vec<u8>,
    }
    impl Got {
        fn header(&self, name: &str) -> Option<&str> {
            self.head.lines().skip(1).find_map(|l| {
                let (k, v) = l.split_once(':')?;
                k.eq_ignore_ascii_case(name).then(|| v.trim())
            })
        }
    }

    /// "127.0.0.1:port" and "/token" of an address.
    fn parts(url: &str) -> (&str, &str) {
        let rest = url.strip_prefix("http://").unwrap();
        rest.split_at(rest.find('/').unwrap())
    }

    fn connect(url: &str) -> TcpStream {
        let s = TcpStream::connect(parts(url).0).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
        s
    }

    fn send(url: &str, request: &str) -> Got {
        let mut s = connect(url);
        s.write_all(request.as_bytes()).unwrap();
        let mut all = Vec::new();
        s.read_to_end(&mut all).unwrap();
        let at = all.windows(4).position(|w| w == b"\r\n\r\n").expect("an answer with a head");
        let head = String::from_utf8(all[..at].to_vec()).unwrap();
        Got { status: head[9..12].parse().unwrap(), head, body: all[at + 4..].to_vec() }
    }

    fn ask(url: &str, method: &str, extra: &str) -> Got {
        let (host, target) = parts(url);
        send(url, &format!("{method} {target} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n"))
    }

    fn wait_for(what: &str, f: impl Fn() -> bool) {
        let t = Instant::now();
        while !f() {
            assert!(t.elapsed() < Duration::from_secs(20), "{what}");
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn busy(server: &MediaServer) -> usize {
        *lock(&lock(&server.0).as_ref().unwrap().busy)
    }

    #[test]
    fn a_file_is_sent_whole_or_in_part() {
        let dir = Scratch::new("whole");
        let bytes: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let server = MediaServer::default();
        let url = server.address(&dir.file("Teaser 1.MP4", &bytes)).unwrap();
        assert!(url.starts_with("http://127.0.0.1:"), "{url}");

        let all = ask(&url, "GET", "");
        assert_eq!((all.status, all.header("content-length")), (200, Some("200000")));
        assert_eq!(all.header("accept-ranges"), Some("bytes"));
        assert_eq!(all.header("content-type"), Some("video/mp4"));
        assert_eq!(all.header("cache-control"), Some("no-store"));
        assert_eq!(all.header("access-control-allow-origin"), None);
        assert!(all.body == bytes);

        let part = ask(&url, "GET", "Range: bytes=199990-\r\n");
        assert_eq!((part.status, part.header("content-range")), (206, Some("bytes 199990-199999/200000")));
        assert_eq!(part.header("content-length"), Some("10"));
        assert_eq!(part.body, &bytes[199_990..]);
        assert_eq!(ask(&url, "GET", "range: bytes=-3\r\n").body, &bytes[199_997..]);
        assert_eq!(ask(&url, "GET", "Range: bytes=5-7\r\n").body, &bytes[5..8]);

        let outside = ask(&url, "GET", "Range: bytes=200000-\r\n");
        assert_eq!((outside.status, outside.header("content-range")), (416, Some("bytes */200000")));
        assert!(outside.body.is_empty());

        // A range is for GET alone.
        let head = ask(&url, "HEAD", "Range: bytes=5-7\r\n");
        assert_eq!((head.status, head.header("content-length")), (200, Some("200000")));
        assert!(head.body.is_empty());
    }

    #[test]
    fn a_reload_asks_with_a_query_and_gets_the_same_file() {
        let dir = Scratch::new("query");
        let server = MediaServer::default();
        let path = dir.file("a.webm", b"one");
        let url = server.address(&path).unwrap();
        assert_eq!(server.address(&path).unwrap(), url);
        assert_eq!(ask(&format!("{url}?v=3"), "GET", "").body, b"one");
    }

    #[test]
    fn nothing_but_an_opened_file_is_reachable() {
        let dir = Scratch::new("refused");
        let secret = dir.file("secret.txt", b"secret");
        let server = MediaServer::default();
        let url = server.address(&dir.file("a.mp4", b"film")).unwrap();
        let other = server.address(&dir.file("b.mp4", b"other")).unwrap();
        assert_ne!(url, other);
        let (host, token) = parts(&url);
        assert_eq!(token.len(), 33, "128 bits in hex and a slash");

        for target in [
            "/".into(),
            "/a.mp4".into(),
            secret.to_string_lossy().into_owned(),
            format!("{token}/../secret.txt"),
            format!("{token}/"),
            format!("{token}0"),
            token[..32].to_string(),
            token[1..].to_string(),
            format!("/{}", "0".repeat(32)),
            format!("http://{host}{token}"),
            "*".into(),
        ] {
            let a = send(&url, &format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n"));
            assert_eq!(a.status, 404, "{target}");
            assert!(a.body.is_empty(), "{target}");
        }
        // A page elsewhere that had its own name point here.
        assert_eq!(send(&url, &format!("GET {token} HTTP/1.1\r\nHost: evil.example\r\n\r\n")).status, 404);
        assert_eq!(send(&url, &format!("GET {token} HTTP/1.1\r\n\r\n")).status, 404);

        for method in ["POST", "PUT", "DELETE", "OPTIONS", "get"] {
            let a = ask(&url, method, "");
            assert_eq!((a.status, a.header("allow")), (405, Some("GET, HEAD")), "{method}");
        }
        for junk in ["\r\n\r\n", "GET\r\n\r\n", "GET / HTTP/1.1 more\r\n\r\n", "\u{0}\u{1}\r\n\r\n"] {
            assert_eq!(send(&url, junk).status, 400, "{junk:?}");
        }
        assert_eq!(ask(&url, "GET", &format!("X: {}\r\n", "a".repeat(MAX_HEAD))).status, 431);
    }

    #[test]
    fn a_file_that_went_away_or_became_something_else_is_not_there() {
        let dir = Scratch::new("gone");
        let server = MediaServer::default();
        let path = dir.file("a.mp4", b"film");
        let url = server.address(&path).unwrap();
        std::fs::remove_file(&path).unwrap();
        assert_eq!(ask(&url, "GET", "").status, 404);
        std::fs::create_dir(&path).unwrap();
        assert_eq!(ask(&url, "GET", "").status, 404);
        std::fs::remove_dir(&path).unwrap();
        // Opening a pipe that nobody writes to would never return.
        assert!(std::process::Command::new("mkfifo").arg(&path).status().unwrap().success());
        assert_eq!(ask(&url, "GET", "").status, 404);
    }

    #[test]
    fn a_file_past_four_gigabytes_is_read_at_any_place() {
        let dir = Scratch::new("large");
        let path = dir.0.join("long.mov");
        let mut f = File::create(&path).unwrap();
        f.set_len(5 * G).unwrap();
        f.seek(SeekFrom::Start(5 * G - 4)).unwrap();
        f.write_all(b"last").unwrap();
        let server = MediaServer::default();
        let url = server.address(&path).unwrap();
        let end = ask(&url, "GET", "Range: bytes=5368709116-\r\n");
        assert_eq!(end.header("content-range"), Some("bytes 5368709116-5368709119/5368709120"));
        assert_eq!(end.body, b"last");
        assert_eq!(ask(&url, "HEAD", "").header("content-length"), Some("5368709120"));
        // More than 4 GB in one answer, and more than one sendfile call takes.
        let mut s = connect(&url);
        let (host, target) = parts(&url);
        s.write_all(format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes()).unwrap();
        let mut buf = vec![0; 1 << 20];
        let (mut total, mut tail) = (0u64, Vec::new());
        loop {
            let n = s.read(&mut buf).unwrap();
            if n == 0 { break; }
            total += n as u64;
            tail.extend_from_slice(&buf[n.saturating_sub(4)..n]);
            tail.drain(..tail.len().saturating_sub(4));
        }
        assert!(total > 5 * G, "{total}");
        assert_eq!(tail, b"last");
    }

    #[test]
    fn a_file_replaced_while_it_is_sent_ends_as_it_began() {
        let dir = Scratch::new("replaced");
        let path = dir.file("a.mp4", &vec![b'o'; 30 << 20]);
        let server = MediaServer::default();
        let url = server.address(&path).unwrap();
        let (host, target) = parts(&url);
        let mut s = connect(&url);
        s.write_all(format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes()).unwrap();
        let mut first = [0; 4096];
        s.read_exact(&mut first).unwrap();
        // What an export does: a new file moved over the old one.
        std::fs::rename(dir.file("a.tmp", b"new"), &path).unwrap();
        let mut rest = Vec::new();
        s.read_to_end(&mut rest).unwrap();
        assert!(rest.len() > (30 << 20) - 4096 && rest.iter().all(|b| *b == b'o'));
        assert_eq!(ask(&url, "GET", "").body, b"new");
    }

    #[test]
    fn a_file_cut_short_while_it_is_sent_ends_the_answer() {
        let dir = Scratch::new("cut");
        let path = dir.file("a.mp4", &vec![b'o'; 30 << 20]);
        let server = MediaServer::default();
        let url = server.address(&path).unwrap();
        let (host, target) = parts(&url);
        let mut s = connect(&url);
        s.write_all(format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes()).unwrap();
        let mut first = [0; 4096];
        s.read_exact(&mut first).unwrap();
        File::create(&path).unwrap();
        let mut rest = Vec::new();
        s.read_to_end(&mut rest).unwrap();
        assert!(rest.len() < 30 << 20);
        wait_for("the connection to end", || busy(&server) == 0);
    }

    #[test]
    fn players_that_hang_up_leave_no_thread_behind() {
        let dir = Scratch::new("hangup");
        let path = dir.0.join("a.mp4");
        File::create(&path).unwrap().set_len(G).unwrap();
        let server = MediaServer::default();
        let url = server.address(&path).unwrap();
        let (host, target) = parts(&url);
        for _ in 0..300 {
            let mut s = connect(&url);
            s.write_all(format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes()).unwrap();
            s.read_exact(&mut [0; 64]).unwrap();
        }
        // Someone who connects and says nothing, or hangs up at once.
        for _ in 0..50 { drop(connect(&url)); }
        wait_for("every connection to end", || busy(&server) == 0);
        assert_eq!(ask(&url, "GET", "Range: bytes=0-3\r\n").body, [0; 4]);
    }

    #[test]
    fn more_players_than_places_wait_for_their_turn() {
        let dir = Scratch::new("many");
        let path = dir.0.join("a.mp4");
        File::create(&path).unwrap().set_len(G).unwrap();
        let server = MediaServer::default();
        let url = server.address(&path).unwrap();
        let (host, target) = parts(&url);
        // Every place taken by a player that has stopped reading.
        let held: Vec<TcpStream> = (0..MAX_CONNECTIONS).map(|_| {
            let mut s = connect(&url);
            s.write_all(format!("GET {target} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes()).unwrap();
            s.read_exact(&mut [0; 64]).unwrap();
            s
        }).collect();
        assert_eq!(busy(&server), MAX_CONNECTIONS);
        let late: Vec<_> = (0..20).map(|_| {
            let url = url.clone();
            thread::spawn(move || ask(&url, "GET", "Range: bytes=0-9\r\n").body.len())
        }).collect();
        thread::sleep(Duration::from_millis(200));
        assert_eq!(busy(&server), MAX_CONNECTIONS);
        assert!(late.iter().all(|t| !t.is_finished()));
        drop(held);
        assert!(late.into_iter().all(|t| t.join().unwrap() == 10));
        wait_for("every connection to end", || busy(&server) == 0);
    }

    #[test]
    fn a_request_that_never_ends_is_given_up() {
        let dir = Scratch::new("slow");
        let server = MediaServer::default();
        let url = server.address(&dir.file("a.mp4", b"film")).unwrap();
        let mut s = connect(&url);
        s.write_all(b"GET / HTTP/1.1\r\n").unwrap();
        wait_for("the connection to be taken", || busy(&server) == 1);
        let t = Instant::now();
        // A byte now and then does not buy more time.
        while busy(&server) > 0 && t.elapsed() < HEAD_WAIT * 2 {
            let _ = s.write_all(b"X");
            thread::sleep(Duration::from_millis(100));
        }
        assert!(t.elapsed() < HEAD_WAIT + Duration::from_secs(3), "{:?}", t.elapsed());
    }
}
