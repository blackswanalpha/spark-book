<p align="center">
  <img src="screenshots/logo.png" alt="sparkBook" width="820">
</p>

<p align="center">
  <a href="https://github.com/blackswanalpha/spark-book/releases"><img alt="Release" src="https://img.shields.io/badge/release-v0.15.0-5b8def"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-ready-1f2937">
  <img alt="Offline" src="https://img.shields.io/badge/works%20offline-always-2ea043">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-f2a33c">
</p>

<h3 align="center">One window for everything you write.</h3>

<p align="center">
  Notes, code, posts, storyboards and video live in the same place, and every one of them<br>
  stays an ordinary file on your own computer.
</p>

---

## The problem, in one sentence

You start a note. Halfway through, it needs a heading, then a list, then a snippet of code, then a
quote from a colleague — and suddenly you have three apps open, one document split across all of
them, and no idea which copy is the real one.

sparkBook is the fix. One window. One document. However you need to look at it.

<p align="center">
  <img src="screenshots/01-markdown-live-preview.png" alt="Writing markdown with the finished page beside it" width="900">
  <br><em>Write on the left. Watch the finished page take shape on the right.</em>
</p>

---

## What it feels like to use

### You type, and the page appears next to you

No preview button. No switching back and forth to check your work. The formatted page updates
beside you as you write, so the thing you are making and the thing you are looking at are never
out of step.

<p align="center">
  <img src="screenshots/02-workspace-side-by-side.png" alt="A web page beside its code" width="900">
  <br><em>A web page does the same beside its code.</em>
</p>

### The same file, however you prefer to work

Some days you want to see the raw text. Some days you want clean prose with a toolbar. Some days
it is code and you want line numbers and colour. The ways to look at a file sit side by side above
it, and you can change your mind at any moment:

| | |
|---|---|
| **Markdown** | Plain text with the page rendered beside it |
| **Rich text** | A familiar word-processor surface — bold, headings, lists, links |
| **Code** | Syntax colour and line numbers for a dozen languages |
| **HTML preview** | See a web page as a browser would, without leaving the editor |
| **SVG** | Open a vector image and work on it directly |
| **Image viewer** | Pan, zoom, rotate and inspect a photo without opening another app |
| **Image editor** | Layers, brushes, shapes, selections and adjustments — the useful half of Photoshop |
| **Animation** | A keyframe timeline over a plain-JSON scene, with a standalone HTML export |
| **PDF** | Read, search and select text in a PDF, with thumbnails and bookmarks |
| **Social post** | Write once, see it as each platform shows it, and plan it on a board or a calendar |
| **Storyboard** | Shots with pictures, timing and voiceover, played as an animatic or read from a teleprompter |
| **Video and audio** | Play a clip, mark it, take notes with their time, and export a cut or a crop with ffmpeg |

### Pictures, motion and PDFs, in the same window

Drop a PNG in and it opens in the viewer; one click hands the same pixels to the editor, where
layers, a brush, a paint bucket, shapes, text and live adjustments are waiting. Save and the file
on disk changes — no export step, no second application.

The animation builder is the same idea for motion: put shapes, text or images on a stage, set
keyframes on the timeline, scrub, and export a single self-contained HTML file that plays
anywhere. The scene itself is readable JSON you can keep in version control.

PDFs open as PDFs — pages render as you scroll, the text stays selectable, and search tells you
which pages hold what you are looking for.

<p align="center">
  <img src="screenshots/07-rich-text.png" alt="The rich text surface" width="900">
  <br><em>Rich text, for the moments when structure matters more than syntax.</em>
</p>

### Posts, storyboards and footage

Write a post once and see it as X, LinkedIn, Instagram and the others show it, with the length each
one allows. Tune the text for one platform without touching the rest, then copy it and open the
page to post it. sparkBook asks for no account and never posts by itself.

<p align="center">
  <img src="screenshots/12-social-post.png" alt="A post and its preview for X" width="900">
</p>

A storyboard is a list of shots with a picture, a length and the words spoken over it. Play it as an
animatic, or read it from the teleprompter.

<p align="center">
  <img src="screenshots/13-storyboard.png" alt="A storyboard with four shots" width="900">
</p>

A clip opens with the keys of an editing program: <kbd>J</kbd> <kbd>K</kbd> <kbd>L</kbd> to play,
<kbd>I</kbd> and <kbd>O</kbd> to mark. Notes carry their time, and an export runs ffmpeg in a terminal
you can see. It never writes over a file.

<p align="center">
  <img src="screenshots/14-video-desk.png" alt="A clip with marks and notes" width="900">
</p>

Posts, storyboards and the notes on a clip are Markdown files, so any other editor can open them.

### A studio for work that agents make

Switch from **Terminal** to **Studio** at the top of the sidebar, and say what you want: a film, a
picture, a 3D model, a document. Claude Code or Codex makes it on your machine, with the tools you
have there, such as Blender and ffmpeg. You look at the result on the stage and say what should
change. Several agents can work at once, and the list says which one needs you.

<p align="center">
  <img src="screenshots/15-studio.png" alt="A clip on the stage, and a message to the agent about a moment and an area marked in it" width="900">
</p>

Press **Point** and mark a moment, an area, a page or a part of a model. The agent gets the file and
the place in words. Before each request sparkBook keeps a copy of what is on the stage, what you mark
or name, and the newest media of the project, so you can hold the two against each other and go back.

<p align="center">
  <img src="screenshots/16-studio-compare.png" alt="A picture before and after a request, with a line to drag between them" width="900">
</p>

The stage also shows Photoshop and TIFF files, and HDR pictures such as EXR. Music plays on while you
look at something else. What sparkBook cannot draw, such as HEIC or slides, is in the list all the
same, with a button that writes the request for a copy it can show.

<p align="center">
  <img src="screenshots/17-studio-music.png" alt="A poster on the stage while a song plays on in the small player at the top" width="900">
</p>

### Everything is one keystroke away

Press <kbd>Ctrl</kbd>+<kbd>K</kbd> and start typing what you want. A file, a project, a command, or
something new: `post Launch day` writes the post into your project and opens it. You never have to
hunt through menus for something you already know the name of.

<p align="center">
  <img src="screenshots/06-command-palette.png" alt="The command palette" width="900">
</p>

### Every project, on the left, exactly where you left it

Open as many projects as you like in the same window. Each keeps its own tabs, files and terminals,
and its shells keep running while you work in another one. Close the app and reopen it tomorrow, and
they are all back where you left them.

<p align="center">
  <img src="screenshots/05-tabs-and-explorer.png" alt="Three projects in the sidebar, code in front and its terminal below" width="900">
</p>

A project also has a page of its own: its recent files, its tasks, its posts on a board or a
calendar, its storyboards and its clips. New work starts there with one click.

<p align="center">
  <img src="screenshots/11-project-home.png" alt="The page of a project" width="900">
</p>

### Find anything. Change everything.

Search across the file you are in, with match highlighting, whole-word and regular-expression
options, and replace-all when you mean it.

<p align="center">
  <img src="screenshots/10-find-and-replace.png" alt="Find and replace" width="900">
</p>

---

## Make it look like yours

Five hand-built themes — Light, Dark, Navy, Amber and Red — plus whatever your operating system
is doing right now. Change the density, change the interface size, and the editor follows.

<p align="center">
  <img src="screenshots/09-themes.png" alt="Theme picker with the amber theme applied" width="900">
</p>

<p align="center">
  <img src="screenshots/08-settings.png" alt="Settings" width="900">
  <br><em>Settings save as you change them. There is no OK button to forget to press.</em>
</p>

<p align="center">
  <img src="screenshots/03-markdown-dark.png" alt="The dark theme" width="440">
  <img src="screenshots/04-code-editor.png" alt="The code surface in dark" width="440">
</p>

---

## What makes it different

**Your files are just files.** A document you write here is a `.md` or a `.txt` or a `.ts` sitting
in a folder you chose. Open it with anything else — another editor, a script, an app that does not
exist yet. There is no project database, no proprietary container, nothing to export from and
nothing to be locked into.

**It works with the internet off.** There is no account, no sync service and no telemetry. On a
plane, in a basement, on a train through a tunnel — it behaves identically, because none of it was
ever talking to a server.

**It is small and it starts fast.** The interface is a web front end, but the program underneath is
compiled Rust rather than a bundled browser, so the download is measured in megabytes and the
window is open before you have let go of the mouse.

**It is one window, not four.** That is the whole idea, and every decision in the product defends it.

---

## Get it

Download the installer for your platform from the
[**Releases page**](https://github.com/blackswanalpha/spark-book/releases/latest).

| Platform | File |
|---|---|
| macOS | `.dmg` |
| Windows | `.exe` (installer) or `.msi` |
| Linux | `.AppImage`, `.deb` or `.rpm` |

Updates arrive on their own. When a new version is published the app notices it shortly after
launch, downloads and installs it in the background, and waits for you to restart. You can also
check whenever you like from **Help → Check for Updates**.

---

## Handy keys

| | |
|---|---|
| Search or create | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>K</kbd> |
| Go to project 1 to 9 | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>1</kbd> to <kbd>9</kbd> |
| Project home | <kbd>Alt</kbd> + <kbd>Home</kbd> |
| New document | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>N</kbd> |
| Open | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>O</kbd> |
| Save | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>S</kbd> |
| Find / replace | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>F</kbd> / <kbd>H</kbd> |
| Show or hide the sidebar | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>B</kbd> |
| Terminal or Studio | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> |
| Show or hide the terminal | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>`</kbd> |
| Show or hide the console | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>.</kbd> |
| Close tab / bring it back | <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>W</kbd> / <kbd>Shift</kbd> + <kbd>T</kbd> |

---

## Building it yourself

sparkBook is a [Tauri 2](https://tauri.app) application: a React and TypeScript front end over a
small Rust host. If you want to run it from source you need Node 20+, a stable Rust toolchain, and
Tauri's [system prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev     # the real desktop app, with hot reload
npm run tauri build   # an installer for your platform
```

The front end also runs on its own in a browser, backed by an in-memory filesystem, which is handy
for working on the interface without a Rust toolchain:

```bash
npm run dev           # http://localhost:1420
```

Before opening a pull request, run `npm run ci` — version check, types, lint, tests and a
production build.

## Reading further

| | |
|---|---|
| [`explanation.md`](explanation.md) | Why the editor is built the way it is |
| [`changelog/`](changelog/) | Every release, and what changed in it |
| [`worklog.md`](worklog.md) | The build log, in order |
| [`gitflow.md`](gitflow.md) | How branches and releases are cut |

## License

MIT. Type Inter and JetBrains Mono are used under the SIL Open Font License 1.1.
