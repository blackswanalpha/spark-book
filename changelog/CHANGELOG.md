# Changelog

All notable changes to **sparkBook** are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Dates are `YYYY-MM-DD` (EAT). See `../worklog.md` for the day-to-day build log and `../explanation.md` for design rationale.

---

## [Unreleased]

---

## [0.16.1] — 2027-01-01

### Fixed

- **The app for macOS and Windows.** 0.16.0 came out for Linux only. Two files had names that differ only in capitals, which macOS and Windows do not tell apart, so the app was not built there. 0.16.1 brings everything in 0.16.0 to all three.

---

## [0.16.0] — 2027-01-01

The Console shows a project's agents, sessions and results in one pane, and goes on with a session in one press.

### Added

- **The Console, on the right of the editor.** It holds what there is to know about the project in front, and does things from there. Open it with `Ctrl+.`, also from inside a terminal, with the button in the title bar or from the View menu. A dot on the button says that something needs you.
  - **Now** shows what needs you, what is at work, the sessions to pick up again, the terminals and which of them are unused, the project's tasks, how the repositories stand, and how much was asked on each day. Write a prompt on top to start Claude Code or Codex on it. Claude Code can get a worktree of its own.
  - **History** has every conversation with Claude Code and Codex in this project, also those from other terminals. Search titles, prompts and what was said inside, and filter by agent, branch or pull request. A press goes on with one. Mark several to go on with up to six at once.
  - **A session from close by** shows where it stands, each prompt, the files, the pages and pull requests that came of it, how long it worked and what it cost where the agent wrote that down. Fork it, hand it to the other agent, ask a prompt again or copy the command.
  - **Artifacts** lists changed files, media, published pages and pull requests by day, with the session each came from. Agents that write files with shell commands do not note them, so those are missing from the changed files.
  - **Changes** shows the changed files, worktrees, pull requests and commits of each repository in the folder. GitHub is asked only when you press the button, with your own `gh`.
- **Going on with a session takes an unused terminal.** That is one where nothing was typed and nothing runs. If there is none, a new tab opens. The agent starts in the folder the session belongs to. A session that is open already is shown, or forked if it runs outside sparkBook, so it does not run twice. On Windows, and for Codex on macOS, sparkBook only knows of the ones it started itself.
- **Sessions in `Ctrl+K`**, and the command **Resume the Last Session**.
- **Environments, in Settings below Appearance.** It lists the places where your shells and coding agents run. This computer shows which agents it has and where. Add a machine you reach over SSH, with the hosts of your `~/.ssh/config` as suggestions, and open a terminal or start an agent on it with one click. A check, when you add a machine or ask for one, says what runs there or why it cannot connect. Machines can be renamed, pinned and removed.

### Changed

- **The app starts with less to read.** It ships only the icons it draws, and the rich text editor is read after the start.
- **A key in the editor no longer redraws the window around it.**

### Fixed

- **The app answers again after Settings is closed.** If you had looked at a second section, the closed sheet stayed over the window, unseen, and took every click, so the app seemed to have crashed.
- **The window no longer freezes while you change the text size.** Every bullet, arrow and box line in a terminal made the engine search all installed fonts, again for each size, and with a few coding agents open the window stood still for seconds. Those signs now come with the app. A shell is told the size a drag stops at, so an agent does not print its conversation again for each one in between.

---

## [0.15.0] — 2026-12-30

Studio mode takes the place of Desktop mode.

### Added

- **Studio mode, for directing agents that make films, pictures, 3D, sound and documents.** You say what should change, Claude Code or Codex changes it, and you look at the result without leaving the app. Switch with the control at the top of the sidebar, `Ctrl+Shift+D` or Settings.
- **The stage shows what the agent works on.** Video, sound, pictures, drawings, PDF, Word documents, 3D models (GLB, glTF, OBJ, STL, FBX and PLY), storyboards, web pages and text. It shows the new file when an agent changes it.
- **Point at what you mean.** Mark a moment or a part of a film, an area of a picture or a page, a part of a 3D model, or some text. The file and the place go with your message in words the agent can use, such as "at 0:02.4, the area 512 x 430 px whose top left corner is at 460, 20".
- **What an agent made shows in its answer.** Each film, picture, model or document is there to click, and **Compare** holds it against what was there before.
- **Versions.** Before each request the app keeps a copy of the file on the stage, the files you mark or name, and the newest media of the project (up to 40 files and 256 MB). What the agent made is kept after its answer. Look at an old version next to the new one, and go back to it. There is room for 20 versions of a file and 6 GB in all, and a file over 2 GB is not kept.
- **Media of the project in the sidebar**, with pictures of films, models, documents and sound, and a filter for each kind.
- **Posters and pictures from other programs show**: Photoshop (PSD and PSB), TIFF, Targa, OpenEXR, HDR, and AVIF where the system does not show it. sparkBook never writes over the ones it only shows. The colours of a CMYK file come close to print, without its own profile.
- **Whole posters in the media list**, from small copies, so a folder of print files stays light.
- **Music plays on while you look at other files.** A small player at the top of Studio has its title and cover, pause, stop and the way back to it. It gives way to a film that you play with sound.
- **More sound and film opens**, where the system can play it: M4B, MKA, MP2, AC-3, AU, WavPack, MIDI, VOB, M2TS and MXF. Titles and covers now come from M4A, Ogg, Opus, WAV and AIFF as well.
- **More 3D opens on the stage**: USD (USDZ, USDA and USDC), 3MF and Collada.
- **A file that cannot be shown says so, and an agent can make one that can.** HEIC, JPEG XL, JPEG 2000, camera raw, EPS, CAF, Blender projects, slides, sheets, books and older documents are in the list, with a button that writes the request for you.
- **Word documents, 3D models and the pictures above open in Terminal mode too**, to look at.

### Changed

- **Threads are part of Studio mode.** The list of threads says what each agent does at the moment. Your threads and drafts are kept.

### Removed

- **Desktop mode.** If you had it on, the app opens in Studio mode. Terminal mode is as it was.

---

## [0.14.1] — 2026-12-29

The opening screen slides away.

### Changed

- **The opening screen slides off to the right when your session is ready**, and the app shows from the left. It faded out.

---

## [0.14.0] — 2026-12-29

Desktop mode for agents, faster clicks, and a Maximize button that works.

### Added

- **Desktop mode, next to Terminal mode.** Talk to Claude Code or Codex in threads instead of a terminal, with one list over all your projects that says which thread works and which one needs you. Edits, commands, plans and questions are answered in the thread, and each answer lists the files it changed with their diffs. A thread comes back after a restart and goes on with your next message, or moves to a terminal with **Open in terminal**. Switch with the control at the top of the sidebar, `Ctrl+Shift+D` or Settings. Your choice is kept, and open shells run on. `Ctrl+Shift+A` goes to the next thread that needs you. Gemini CLI and OpenCode open in a terminal.

### Changed

- **A click on an icon draws only what it changes.** It drew the whole window again, every open shell and file row included, which made the app feel slow with several projects open.

### Fixed

- **The Maximize button works again.** The app lacked the permission to maximize its own window, and nothing said so.

---

## [0.13.0] — 2026-12-29

A new logo, and an opening screen that moves.

### Changed

- **The logo is a capital B with a spark cut into it**, on the desktop, in the taskbar, in the sidebar and on the opening screen. The app icon and the mark inside the app were two different stars. In the app it takes the colour of the theme.
- **The opening screen moves while your session loads.** The B lands, the spark spins into it and turns, then grows over the window as your tabs appear. Loading does not wait for it: the app takes keys and clicks from the moment it is ready. With reduced motion nothing moves.

### Fixed

- **The window opens in the colour of your theme.** It was white until the page had drawn, which flashed in the dark themes.

---

## [0.12.0] — 2026-12-29

One window with every open project beside the others, three new surfaces: social posts, storyboards and a video desk, and a window that comes back when its page crashes. Every editor was gone through for lost edits, wrong files and controls that did nothing.

### Added

- **Projects open side by side in one window.** The sidebar lists every open project with its terminals and open files. Switching keeps tabs, undo, terminals and the file tree of the others as they are. `Ctrl+1` to `Ctrl+9` pick a project.
- **Search or create (Ctrl+K).** One box finds files, projects and commands, and makes new work: `post Launch day` writes the post into the project and opens it.
- **Project home (Alt+Home).** Recent files, tasks, posts, storyboards and clips of the project, and buttons to start each kind of work.
- **Social posts.** A post is one `.post.md` file. The composer counts characters the way each platform does, marks what is over, splits threads, previews X, LinkedIn, Instagram, Threads, Bluesky, TikTok, YouTube and Facebook, and copies the text or opens the platform's own page. It holds no accounts or passwords.
- **Posts board and calendar.** Dragging a card changes the status or the date in its file.
- **Storyboards.** A `.shots.md` file as a board or a list, with a timing strip, framing guides, pictures by paste or drop, an animatic, a teleprompter, and exports to CSV, subtitles and a voiceover script.
- **Video desk.** Marks, notes with their time, crop guides and exports beside the player. Exports run ffmpeg in a terminal and never overwrite a file. Notes are kept in a Markdown file next to the clip.
- **Reopen closed tab (Ctrl+Shift+T)**, tabs that can be dragged and middle-clicked, and Next and Previous Tab with Ctrl+Tab.
- **The terminal sits under the editor** and can fill the window. A shell can move to a window of its own and keeps running.
- **Unsaved text comes back after a crash or a power cut**, named or not, in the tab it was in. It is kept in the app's own folder, readable by you only, and removed when you save or let it go.
- **Files changed on disk are noticed.** An open file without edits is loaded again. One with edits asks.
- **Pictures can be pasted or dropped into Markdown.** They are written beside the file.
- **Find and replace in Rich text**, with the same panel as the other text editors.
- **Colours in fenced code**, in Markdown and its preview.
- **The window comes back when its page crashes or freezes**, on Linux. Tabs, unsaved text and running terminals are as they were. After a second crash in a row no file is in front, and after a third the app asks whether to quit or try again. The cause is written to the log.
- **An editor that fails takes down only itself.** The rest of the window goes on, and the file can be opened as source.
- **Movement throughout the app.** Tabs, menus, dialogs, panels, cards and controls answer to what is done with them. Closing is instant, and nothing moves with the system's reduced motion setting.
- **Every match in Find can be selected and typed over at once**, and Ctrl+D adds the next one.

### Changed

- **The Projects window and one window per project are gone.** The sidebar replaces them.
- **The ways to show a file sit side by side in the top bar**, and only those that suit the file.
- **The menu greys out what would do nothing**, and Ctrl+K leaves it out. Both go by the file and the view in front.
- **Ctrl+K puts a file or project of the name you typed before making a new one.**
- **Closing a tab, a project or the window goes through one check for unsaved changes** that covers every open project. It waits for notes and cards still being written.
- **No welcome steps before the first file.** The start page offers the same choices.
- **The opening screen lasts as long as loading does**, not a fixed second.
- **An update waits for you before it restarts the app.**

### Fixed

- **Print colours in a PDF are right.** Magenta showed as pink and black as slate: CMYK was guessed at and colour profiles were ignored. Fonts and character maps that a file leaves out now come with the app.
- **Selected and found text in a PDF stays readable.** Selecting printed the text a second time over the page, and search marks turned black ink brown.
- **The session is saved while a terminal keeps changing its title.** Each change put the save off again, so a crash could bring back an old one.
- **Typing in a wrapped paragraph of Rich text no longer puts a `\` at the end of its lines**, and neither does joining it or making it a heading. A file with mixed line endings keeps them.
- **A text tab comes back to its line and its caret.** It came back at the top, and the next key was typed there.
- **Typing beside the preview of a long Markdown file is fast.** At 1 MB one key could hold the window for nearly two seconds.
- **Find takes `\n` and `\t` as typed** unless Regex is on. Replacing with `C:\temp\new` wrote a tab and a line break.
- **The Markdown buttons take back what they did**, work on every selected line, and a divider no longer makes a heading of the line above.
- **Undoing every edit of an image gives back the very file.** It was encoded again. A stroke on a large photo no longer waits ten seconds, and the Adjust sliders work on Linux.
- **One Undo takes back a whole typed number, colour or nudge** in drawings and animations. Every key was a step.
- **A new shape lands inside a small SVG**, and Delete, the arrow keys and Escape act on the chosen one.
- **The selection frame of an animation turns and scales with its layer.**
- **The HTML preview finds deferred scripts, imported styles and `srcset` pictures**, and stays where it was scrolled to while you type.
- **Frame steps in a video show every frame**, and Save this frame saves the one on screen.
- **A video plays on after a drag along the bar**, stops when told to after fast forward, and stays at its end.
- **The picture over the seek bar shows the film.** It was a black box on Linux.
- **An Ogg or Opus file shows its whole length.**
- **Copying one post of a thread ticks that one only.**
- **Scrolling while a card or a shot is dragged keeps the drop under the pointer.**
- **A storyboard with many shots no longer lags while you type.**
- **Empty checkboxes are no longer white in the dark themes.**
- **Dragging over tabs and labels does not select their text**, on Linux and macOS.
- **A failed save is never reported as saved**, and a save cannot be cut short: the new file is written in full before it takes the old one's place.
- **Saving never replaces a file the app can no longer read as text.** It asks, as with any other change on disk.
- **Saving, renaming and closing at the same moment keep the edit in one file.** A rename during a save left it under the old name.
- **Save As changes the file in the project you are in.** Another project that showed the same file was moved along.
- **An answer to "Save changes?" counts for the file it named only**, and shortcuts wait while a dialog is open.
- **A project comes back with all its tabs.** Those past the twentieth were dropped, and files opened without a folder were forgotten.
- **Rich text keeps everything it opens.** Bold or a link on inline code was lost, and bold across a line break could delete text. A file that Rich cannot hold opens read-only.
- **The Markdown preview no longer hangs on common code fences**, and a link in it no longer takes the window away from the app.
- **Editing a file with Windows line endings keeps them.** Every line was rewritten.
- **Ctrl+Z also takes back a version loaded from disk**, in every editor. The text you had is one step away.
- **Undo survives a tab switch, and Edit > Undo undoes the last edit.** It used to bring back what Ctrl+Z had removed.
- **Code is shown in the code font.** It was drawn in the interface font.
- **A 5 MB text file opens in under a second.** It took 14.
- **Opening an SVG or an image no longer rewrites it.** SVG edits change only the text they concern, and nothing in the file runs or is fetched.
- **An edited image is written in the type its name says.** A type that cannot hold the edits says so.
- **An animation keeps what the builder does not know.** One edit removed titles, audio, notes, shadows and unknown layers from the file. A file that cannot be read at all is left alone.
- **The last key on the animation timeline can be reached.**
- **Films of any size play on Linux.** One over 256 MB did not play at all, and a smaller one was read into memory first. They are streamed from disk, also in posts.
- **A film exported again while it is open is loaded again**, at the same place.
- **A film that loops goes on after its last frame.** On Linux it stopped there.
- **A film that does not play says why:** still being written, incomplete, too large, or a codec that is missing.
- **PDF pages respect their own rotation.**
- **A failed save into a linked or protected file puts the old text back.** The file was emptied before the new text was written.
- **A save keeps a file's access list and extended attributes** on Linux and macOS.
- **Closing a terminal ends the dev server in it.** Background jobs often lived on and kept their port. What was started with `nohup`, `setsid` or `disown` stays.
- **Closing a shell no longer runs a half typed command**, and closing ten takes as long as closing one.
- **Keys typed while a shell starts reach it.** They were dropped.
- **Copying or deleting a link leaves its target alone.**
- **A file or folder that moves keeps its open tabs.**
- **The keyboard stays in the text** after a menu, a dialog, a date or a switch of view. Save As followed by Escape also lost the selection.
- **Renaming a project from its menu works.** The name field closed as soon as it opened.
- **Menus, the search box and Settings stay inside the window** when it is narrow or zoomed in.
- **A new project's terminal opens at 300 pixels, not 440**, so the file above it stays readable.
- **Task lists have boxes you can tick**, in the Markdown preview and in rich text. A tick changes one character of the file and is one step to undo. Rich text used to turn some of them into `\[ \]` at the first edit.
- **The Markdown preview reads what GitHub reads:** tables, bare addresses, `_italic_` and `__bold__`, reference links, underlined headings, hard line breaks, code by indentation and lists inside lists. Comments are hidden, front matter is shown as code.
- **Ctrl+H starts in the Find field when there is nothing to find yet.**
- **The Word wrap button shows whether it is on**, and only the marks of a Markdown list are coloured, not its text.
- **A picture larger than the window opens in the middle of it.** Half of it was outside the view. Made smaller to fit, a photo is smooth.
- **After a click on a tab, a view or a file in the sidebar, the next key goes into the file.** It went to the tab, where an arrow key switched files and Delete closed one. PDF, image, SVG and animation keys work without a click inside first.
- **Coming back to a tab finds it as it was left:** the shot, the platform and the caret of a post, the page and zoom of a PDF, the view of a web page, the playhead of an animation, the month of the calendar.
- **The file in front and unsaved files are never behind "Show more"** in the sidebar.
- **The notice that unsaved changes are back stays for eight seconds** after a crash. It was gone in three.
- **The stage of an animation stays still when it starts to play.**
- **Going to a page of a PDF shows the top of that page.** Its first lines were cut off.
- **Today in the calendar leads to today**, also when its month is already on show.
- **Menus and dialogs are there at once**, and what still moves follows the system's reduced motion setting.
- **A project whose folder is gone says so.** Starting a file in it made the whole folder anew, for example in place of a drive that was not connected.
- **Post cards on the board are as tall as what is in them.** On Linux the platform icons could hang out below the card.
- **A storyboard reads `image:` and `picture:` as the frame of a shot**, and shows the whole word in the size field.
- **Layouts fit at every text size on Linux.** With larger desktop text a narrow window got the wide layout and cut controls off.

---

## [0.11.2] — 2026-09-30

Pasting a copied folder into itself is refused instead of copying forever.

### Fixed

- **Copy → Paste of a folder into itself or one of its subfolders shows "Cannot copy … into itself."** The copy was created inside the folder being copied, so it was copied again, level after level, until the path was too long. Only moves were refused before. The host refuses it too, including a destination reached through a symlink into the source.

---

## [0.11.1] — 2026-09-30

Browsing outside the project no longer freezes or crashes a window.

### Fixed

- **A window stays usable when the explorer is rooted at `~` or `/`.** A busy folder such as a home directory changes several times a second, and each change re-rendered the whole tree up to three times. A large listing could not keep up, so the window's CPU and memory climbed until it crashed. Changes are now gathered per folder and re-read in one pass, and a folder whose listing did not change is not redrawn.
- **Folder reads that answer out of order no longer show an older listing** or clear the spinner of a read still in progress.
- **Clicking Up several times starts one folder watch, not one per click.** Each watch walks up to 4,096 folders.
- **Opening a device, FIFO or socket shows an error.** `/dev/zero` read until memory ran out, and a FIFO hung the app. Files over 64 MiB (text) or 256 MiB (images, PDFs) are refused, measured by bytes read, because `/proc` reports every file as empty.
- **A stalled network or FUSE mount no longer freezes every window.** Listing, stat, read, create, rename, delete, copy and watch now run off the main thread.
- **The watcher and Find in Files stay on the root folder's disk**, so a root of `/` no longer walks `/proc` or `/sys`.

---

## [0.11.0] — 2026-09-30

A Projects window for opening, creating and cloning projects, one window per project. Switching or closing a project no longer throws away unsaved changes.

### Added

- **Projects window.** The Projects button under Terminal on the rail (also File → Manage Projects…) opens a window listing every project with its Git branch, path and tab count, and whether it is open or its folder has gone. Search matches name, path or branch.
- **One window per project.** Opening a project that is already open brings its window forward. Otherwise it opens in a new window, or in the window you came from when that window has no folder. Shift+Enter always opens a new window. Ctrl+Enter opens it in the window you came from. A footer switch makes that the default.
- **New Project.** A name, a location and an optional Git repository. The new folder opens as a project.
- **Clone Repository.** Clones with the Git on this machine, shows progress and reports Git's own error. Cancel stops Git and its helper processes and removes the partial folder. A repository that asks for a password fails with a message instead of waiting on a prompt nobody can see.
- **Project actions.** Pin, rename (F2), copy path, reveal in the file manager, and remove from the list. A missing folder is greyed out with a Remove button. An open project cannot be removed until its window is closed. Renames, pins and removals reach every open window.
- Host commands `project_create`, `project_clone`, `project_clone_cancel`, `project_git_branches`, `projects_window_open`, `window_labels` and `window_focus`.

### Fixed

- **Switching or closing a project no longer discards unsaved changes.** Open Folder, Switch Project, Close Project and the Projects window now ask first: Save (Save All for several files), Don't Save, or Cancel. Cancel keeps the project and the edits.
- **Dialogs are centred.** Their opening animation replaced the transform that centred them, so every dialog sat offset right and down, and was cut off in small windows.
- **A window that cannot open says so.** Opening a window past the eight-window limit reported success and did nothing.
- **A closed window no longer comes back.** Closing the last editor window while the Projects window stayed open left its record behind, and the next launch reopened it.

---

## [0.10.0] — 2026-09-30

Terminals keep running when hidden and reopen where you left them; projects gain search, tasks and pinning; and rich text stops overwriting Markdown and JSON with HTML.

### Added

- **Go to File** (Ctrl+P). Fuzzy file names across the whole project, with open tabs first. `name:42` opens the file on line 42.
- **Find in Files** (Ctrl+Shift+F). Literal text across the project, with a match-case toggle (Alt+C). Enter opens the file on the matching line. `.git`, `node_modules`, `target`, `dist`, `build` and hidden folders are skipped.
- **Run Task** (Ctrl+Shift+B) and **Rerun Last Task**. Offers the project's package.json scripts (npm, pnpm, yarn or bun, from the lockfile), Makefile and justfile targets, and the usual Cargo and Go commands. Each task runs in its own terminal tab, named after the task, at the project root.
- **Terminal tabs follow the shell.** A tab is named after the directory its shell is in now, not the one it started in, and a relaunch reopens it there.
- **Rename a terminal tab** by double-clicking it, pressing F2 on it, or running *Terminal: Rename Tab*. The name is kept across relaunches.
- **Switch terminal tabs** with Ctrl+PageUp / Ctrl+PageDown, or *Terminal: Next Tab* / *Previous Tab*. **New Terminal** is Ctrl+Shift+`.
- **A Terminal menu** with New Terminal, Run Task, Rerun Last Task, tab navigation, rename, close and the root toggle.
- **Pin projects.** Pinned projects stay at the top of the switcher and the welcome screen, and are never dropped from the list for age.
- **The project switcher works from the keyboard.** ↑/↓ choose, Enter opens. A project whose folder has gone is marked *Folder not found*.
- **Format Code works.** Ctrl+Shift+I (or Shift+Alt+F) formats JavaScript, TypeScript, JSON, CSS/SCSS/Less, HTML, Vue, YAML, Markdown and GraphQL with Prettier, keeping the caret in place. One undo restores the original. For other languages it says there is no formatter instead of doing nothing.
- **The mode chip in the status bar opens a menu** of the views the document can switch to.
- **Rich text edits Markdown files.** A `.md` file switched to rich text shows its content and saves every edit back as Markdown. A file with images, tables, raw HTML, front matter, task lists or footnotes opens read-only there, with the reason and a button back to Markdown, because rich text cannot keep those.
- Host commands `list_project_files` and `search_project`. Both walk the folder off the main thread and stop at a bounded number of entries, results and seconds, so a search rooted at a home directory still answers.

### Changed

- **Closing the terminal panel hides it.** The shells keep running and are there, output and all, when it opens again.
- **Opening a file that is already open switches to its tab** instead of opening a second copy.
- Ctrl+`, Ctrl+Shift+`, Ctrl+Shift+P and Ctrl+Shift+E reach the app while a terminal has the keyboard. Ctrl+P and Ctrl+E still go to the shell.
- New Terminal and Toggle Root Shell moved from the View menu to the Terminal menu.

### Fixed

- **Hiding the terminal killed every program running in it.** A build, a dev server or an agent ended each time the panel was toggled away, and reopening it started fresh shells.
- **Restored terminals opened where they had started, not where you left them.**
- **Two tabs of one file could hold different text,** and saving one overwrote what had been typed into the other. Workspaces saved with duplicate tabs open with one tab per file.
- **Opening a project whose folder had been deleted** closed the current project and left the file tree spinning. It now says *Folder not found* and stays where you are.
- **The file tree spun forever on a folder it could not read.** The reason, such as *Permission denied*, is now shown.
- **A crash, logout or killed process could restore an older workspace** than the one last saved. On launch the newer of the two saved copies wins.
- A focused terminal swallowed the command palette, project switcher and terminal toggle shortcuts.
- **The code editor's language label covered the start of line 1.** It sat over the text, wider than the line-number gutter. It now sits in the editor's toolbar beside the cursor position.
- **Every menu click popped a "Command dispatched" notification.** Menus now just run the command.
- **Ctrl+Shift+S saved instead of opening Save As.**
- **Ctrl+B in the markdown and rich editors also hid or showed the sidebar.** It now only bolds there, and still toggles the sidebar everywhere else.
- **JSON files opened in rich text, and the first keystroke replaced the file with HTML.** They open as code.
- **Switching a Markdown file to rich text showed an empty page, and the first edit replaced the Markdown with HTML.**
- **Rich text on any other file (code, SVG, plain text) could overwrite it with HTML.** It now shows a notice with a button to switch to Code, and no editor.
- **Cycling modes on a PDF switched it into the image viewer.**
- **Ctrl+[ and Ctrl+] indented the line in Markdown** instead of promoting or demoting the heading, as the Format menu says. They now do that in Markdown and rich text.
- **Format Code did nothing**, from the menu or its shortcut.
- **A new document switched to rich text started with the words "Start writing…"** as real text.

---

## [0.9.0] — 2026-09-30

The terminal becomes one that agents and full-screen programs can rely on, and the explorer and menus finally do what they say.

### Added

- **Image paste into Claude Code.** Ctrl+V with a picture on the clipboard reaches the program, which reads the image itself. It used to be taken as a text paste, find no text, and send nothing.
- **The terminal answers.** Device attributes, cursor position, XTVERSION, mode queries (DECRQM) and colour queries (OSC 10/11/12/4) get replies. fish, prompt_toolkit and crossterm programs that waited on them no longer stall.
- **Kitty keyboard protocol** (disambiguate flag) for programs that ask. Shift+Enter inserts a newline in Claude Code. Flags are kept per screen, and `reset` clears them.
- **Synchronized output** (DEC 2026), **focus reporting** (DEC 1004), and **OSC 52 copy**. Clipboard reads are refused.
- **Find in the terminal** (Ctrl+Shift+F) over the whole scrollback, with match case and next/previous.
- **Links.** Ctrl+click opens a URL; right-click offers Open link and Copy link. Only http(s) links are opened.
- **File drop** types the dropped paths, shell-quoted.
- **Bell badges.** A bell or notification from a background tab marks it until it is looked at.
- **Explorer.** Inline create and rename (nested paths), delete to the OS trash, navigation with a breadcrumb, filter, drag and drop, auto-reveal, Duplicate and Copy Path.
- **Media player** for audio and video, streamed through the asset protocol with a per-file scope.

### Changed

- New terminals start in the home folder when no folder is open, not `/`.
- Shells run with `TERM_PROGRAM=sparkBook`. They no longer inherit the launching terminal's identity or the markers of a Claude Code session the app was started from.
- The first-run wizard describes the nine surfaces and the terminal.

### Fixed

- **"Jump to latest" and the terminal scrollbar could not be clicked** while the terminal had focus. The global focus ring's z-index lifted the grid over them.
- **The terminal's right-click menu opened beneath the panel.** Menus now render above modal-layer surfaces.
- **Faint (SGR 2) text was drawn bold.**
- **Symbols and emoji pushed the rest of the line off its columns.** Each glyph from a fallback font now starts on its own column.
- **23 menu and palette commands did nothing.** All are wired.

---

## [0.8.0] — 2026-09-04

sparkEditor is now **sparkBook**, and the window opens four more kinds of document.

### Added

- **Image viewer.** A PNG, JPEG, GIF, WebP, BMP, ICO or AVIF opens as a picture — pan, zoom, rotate, flip, and a choice of three backdrops for judging transparency — rather than as a wall of replacement characters, which is what reading bytes as UTF-8 text produced. View transforms never touch the file.
- **Image editor.** A layered raster surface over the same bytes: move, rectangular select, brush, eraser, paint bucket, rectangle, ellipse, line, text, eyedropper and crop. Layers carry opacity, one of sixteen blend modes, visibility and a lock, and reorder, duplicate or merge down. Eight adjustments — brightness, contrast, saturation, hue, blur, grayscale, sepia, invert — preview live on the selected layer and bake into the pixels on apply. The canvas resizes, rotates, flips and crops. Saves PNG, JPEG or WebP over the file that was opened.
- **A brush that behaves.** A stroke paints to a scratch surface and composites once on release, so a stroke crossing itself does not darken at the crossing. Soft edges are one blur over the finished path rather than a gradient stamped at every step, which is what keeps the edge even along the whole stroke.
- **Animation builder.** Rectangles, ellipses, text and images on a stage, with a keyframe timeline. Keyframes drag to retime, take one of seven easings, and appear as you edit a property that is already animated. The scene is ordinary JSON in a `.sparkanim` file — diffable, hand-editable, version-controllable — so undo, dirty state and save are the same ones every other document gets. **Export HTML** writes one self-contained file that plays anywhere with no runtime.
- **PDF reader.** Pages render as they are scrolled to and the text stays selectable, so copying out of a PDF gives text rather than a picture of it. Thumbnails, bookmarks, page navigation, fit-width and fit-page, rotate, and a search that reports which pages hold the term and highlights it where it sits.
- **Binary documents.** A document now knows whether it holds text or bytes. Byte documents keep base64 in `raw` and save through a new `write_file_base64` host command. Switching one to a text surface is refused: reinterpreting base64 as source code is never what was meant.
- **`New Image` and `New Animation`** in the command palette and the File menu — a blank 1280×800 canvas, and a starter scene.
- **Session checkpoint.** The projects the app knows about, and the windows on screen at quit, are recorded by the Rust host rather than by whichever renderer happened to be last. One mutex covers the tables, the label counter and the restore plan, so four windows can autosave at the same moment without a lost update and "reopen the session" happens exactly once no matter how many windows ask.

### Changed

- **Renamed to sparkBook** — product name, window title, npm package, crate, bundle identifier and every file header. The GitHub repository moved with it, `spark-editor` → `spark-book`; GitHub redirects the old path, so clients on 0.7.2 keep updating.
- **The four new surfaces are code-split.** pdf.js is larger than the rest of the renderer; a markdown session no longer downloads or parses it.
- **One place decides how to read a file.** `src/shell/openDocument.ts` chooses between the text and byte host commands, and every open path — sidebar, recents, command palette, workspace restore — goes through it. The three call sites that each decided for themselves are gone.
- **Undo in the image editor is its own stack.** A layer stack cannot be expressed as a diff over a string, so that surface keeps a 24-step document snapshot history and the Undo command routes to it by event. Every other surface is unchanged.
- **The README banner** was rebuilt with the sparkBook wordmark, using the repository's own Inter rather than a lookalike. The app icons and `spark-mark.svg` carry no wordmark and are unchanged.

### Fixed

- **Restoring a session no longer corrupts an image tab.** Workspace restore read every remembered tab as UTF-8 text, so a reopened PNG or PDF came back as replacement characters — and saving over it would have destroyed the file.
- **Flood fill's "already this colour" check never fired.** The packed target colour was signed while the pixel read back from the canvas was unsigned, so clicking the paint bucket on a region that already held the fill colour did the whole fill again and pushed a pointless undo step.
- **A new blank canvas saved zero bytes.** The editor only encoded its pixels after the first edit, so `Ctrl+S` before the first brush stroke wrote an empty file.
- **Nineteen dead documentation links.** The rename swept the GitHub URLs in the README, the gitflow guide and the changelogs along with it, pointing them at a repository that did not exist.

### Known limitations

- The ten UI screenshots in the README still show the old title bar text; they need recapturing from a running build.
- The image editor's canvas painting and the PDF rasteriser are covered by their pure logic, the type checker and the production build, but have not been exercised in an automated browser — jsdom provides neither a 2D context nor a worker.

---

## [0.7.2] — 2026-09-01

### Fixed
- **`Shift+Tab` was never an app shortcut — it was an unhandled key.** WebKitGTK's keyval table names `GDK_KEY_Tab` and `KP_Tab` but not `ISO_Left_Tab`, which is the keysym `Shift+Tab` produces, so the press arrived with `key: "Unidentified"` and only `code`/`keyCode` saying Tab. `encodeKey` dropped it as IME noise, so nothing was sent to the shell **and** nothing was cancelled — and the webview ran its own default for the key, moving focus to the previous tab stop. 0.7.1 read that as WebKitGTK ignoring `preventDefault`; the diagnosis was wrong. `keyOf` (`src/bridge/pty.ts`) maps the press back to `Tab`, `CSI Z` reaches the shell, and cancelling the keydown keeps the keyboard on the surface.
- **Focus is no longer yanked back after a key.** 0.7.1's recovery took the keyboard back on any blur within 150 ms of a handled keystroke, so typing a command and clicking straight into the editor left focus on the terminal. Gone with the tab-order suppression, whose `MutationObserver` also re-scanned the whole panel on every frame paint.
- **Popping the terminal out moves the shells.** The panel kept its sessions and respawned them the next time it opened, so every running program died in transit and both windows held shells. Running sessions are handed over live (`pty_adopt`) and keep running; an exited one is respawned in the new window.
- **A pop-out window closed from its title bar leaked its shells.** Destroying the webview unmounts nothing, so `pty_kill` was never called and each session held a pty, a writer thread and 5000 lines of scrollback until app exit. Sessions record their owning window and `shutdown_window` ends them on `Destroyed`.
- **Terminal sessions leaked across projects.** Switching or closing a project closed the document tabs but left the outgoing project's shells running, and the next autosave wrote them into the incoming project's snapshot.
- **`pty_write` no longer blocks the UI thread.** Sync Tauri commands run on the UI thread and a pty write blocks once the line discipline's input queue (~4 KB) is full, so pasting into a shell whose foreground program was not reading froze the window. Writes go through a per-session writer thread that preserves arrival order. `pty_kill`'s SIGHUP → grace → SIGKILL → `wait` moved off the UI thread too; it ran on every tab close, restart and root toggle.
- **A resize or scroll could blank the screen.** Frame sequence numbers were taken under the parser lock but emitted after releasing it, so a full repaint could be delivered behind a delta built after it. The renderer drops the lower `seq`, then applied the delta to a grid of the wrong shape. Build and emit now share one per-session lock.
- **"Open in Terminal" landed on dead tabs.** Session status moved from the panel's local state into the store, so `openAt` can tell a live shell from one that has exited.
- **A new terminal for a collapsed folder opened in its parent.** The cwd derivation only counted directories the tree had already listed; `directoryOf` (`src/store/explorer.ts`) also reads the parent listing's `isDir`, and the sidebar's terminal bubble shares it.
- **A restored-open terminal panel took the keyboard at startup**, off whatever the workspace restore had put in the editor.

### Added
- **Keyboard navigation in the terminal tab strip** — `←`/`→` between tabs, `Home`/`End` to the ends, `Delete` to close. With a roving `tabindex` and no arrow handling the inactive tabs were unreachable. Focus follows the tab that takes over when the focused one closes.

### Removed
- **The pop-out window's `terminal:cwd` / `spark:terminal:cwd` listeners.** Nothing emitted either event, and changing `cwd` never affected a running session.

---

## [0.7.1] — 2026-09-01

### Fixed
- **`Shift+Tab` took the keyboard out of the terminal.** Tab and Shift+Tab are focus-navigation keys to the engine before they are anything else, and WebKitGTK traverses on them even when the key press's default is cancelled: the bytes reached the shell, but focus landed on the panel's Restart button and the next keystroke went nowhere. While a shell holds the keyboard, nothing else inside the terminal panel or the pop-out window is a tab stop; a `MutationObserver` covers controls that appear while it is focused, and everything is restored on blur so the panel's controls stay keyboard-reachable when you are not typing into a shell.

---

## [0.7.0] — 2026-09-01

### Added
- **Terminal selection, in grid coordinates.** Drag to select with a highlight that follows the cell grid, double-click a word (paths and URLs count as one), triple-click a line, or **Select all** from a new right-click menu carrying Copy / Paste / Select all / Clear selection (`src/shell/Terminal/selection.ts`).
- **Mouse reports for full-screen programs.** Presses, drags and releases are encoded as xterm mouse reports (`encodeMouseButton`) and handed to any program that asked for them, in SGR or either legacy encoding. Holding Shift overrides the program and selects instead, as in every other terminal.
- **Clipboard bridge** (`src/bridge/clipboard.ts`) that prefers the Tauri clipboard plugin over `navigator.clipboard`, because WebKitGTK ships `writeText` but not `readText`, and falls back to `document.execCommand` where neither exists.

### Changed
- **Copy is `Ctrl+Shift+C` / `Ctrl+Insert` / the context menu; paste is `Ctrl+V`, `Ctrl+Shift+V`, `Shift+Insert`, middle-click or the menu.** `Ctrl+C` remains SIGINT.
- **The explorer resize drag no longer goes through React state.** The width is written onto the pane element while the pointer is down and committed once on release — it used to set state every frame, re-rendering the whole shell including the file tree, and write `localStorage` synchronously each time.
- **Terminal frames are listened to once per window** and fanned out by session id, rather than decoded once per open tab and discarded by an id check.
- **The frame pump blocks on a condition variable** instead of polling every 8ms for the life of each session.

### Fixed
- **Copy returned every line run together.** Rows and spans are absolutely positioned, so `window.getSelection().toString()` concatenated them with no separator and dropped the trailing blanks the host trims — three selected lines pasted as one. Text is rebuilt from the painted grid.
- **Paste was impossible from the keyboard.** `Ctrl+V` encoded `^V` (readline's quoted-insert) *and* called `preventDefault()`, suppressing the webview's own paste; `Ctrl+Shift+V` returned early into nothing.
- **The clipboard plugin had no permissions.** `clipboard-manager:default` grants none in Tauri v2, so the plugin was installed and unusable. `allow-read-text` and `allow-write-text` are now granted in `src-tauri/capabilities/default.json`.
- **A click inside a TUI did nothing.** With mouse reporting on the surface declined to select and sent the program nothing, so menus and buttons were unreachable and there was no way to copy out of a full-screen program.
- **AltGr characters were ESC-prefixed.** X11 and Windows both report AltGr as ctrl+alt, so the `@` on a German layout arrived as `ESC @`. Also: IME composition was forwarded as well as composed (typing every candidate twice), modified function keys sent the unmodified sequence so `Shift+F3` silently did `F3`, and modified `Home`/`End`/`Delete`, `Alt+Enter`, `Alt+Backspace` and astral characters were mis-encoded.
- **A paste could escape bracketed paste.** An embedded `ESC[201~` ended paste mode early, so the remainder of the clipboard ran as typed input.
- **Exited sessions leaked.** A shell that ended stayed in the host's table for the life of the window, holding its pty file descriptor, its writer and a vt100 parser with 5000 lines of scrollback; `pty_list` reported shells that no longer ran. Killed children are now reaped on shutdown rather than left as zombies.
- **The explorer pane resized its boundary but not its contents.** `.sidebar` was pinned to `width: 260px` — the cross axis of a column flex container — so the contents stayed 260px wide wherever the handle was dragged.
- **"Show explorer" did nothing.** The reveal button sits inside the resize handle, whose pointerdown starts a drag and captures the pointer, retargeting everything after it away from the button.
- **Long file names ran past the explorer.** Tree rows lacked `min-width: 0`, so as flex items they refused to shrink below their text and pushed out of the pane instead of ellipsising. Indent is now capped against the row's own width, and the header wraps instead of crushing the folder name.
- **The pane could be dragged over the editor.** The clamp knew only `SIDEBAR_MAX`, not the window; `maxWidthFor` now reserves the plugin rail and 320px of editor.
- **The terminal took focus back** when the engine traverses away on `Tab`/`Shift+Tab` despite the key press's default being cancelled.

---

## [0.6.0] — 2026-08-31

### Added
- **Projects.** A project is an opened folder — no naming step, and nothing written into your directories. Opening a folder creates or touches its record, and each project remembers its own tabs, tree and terminals. **File → Switch Project…** lists them, most-recent-first, with in-place rename and remove. The **Close Project** command clears the front project without losing its record.
- **Continue where you stopped.** On launch the most recently opened project is restored silently: its open tabs in order with their editor mode, caret and scroll offset; the active tab; the explorer root, expanded directories, hidden-file toggle and selection; terminal tabs at their previous working directory and privilege; and the terminal panel, sidebar and status-bar layout. Files deleted since last quit are dropped with one summary notification.
- **The empty state is about projects now.** "New document" is gone; the cards are **New project…**, **Switch project…** (with a count of remembered folders) and **Open file…**, over a **Recent projects** list showing each folder's path and how many tabs come back with it. With a project open the heading reads "No files open in <project>" rather than greeting you as a first-time user.
- **`projects.json`** in the app-data directory, holding all of the above (`src/store/projects.ts`). Documented in `docs/reference/projects-json.md`; up to 20 projects, 20 tabs each. Only paths are stored, never document contents.

### Changed
- **`Open Recent` is now `Open Recent File`** and actually opens the sidebar's Recents tab. It previously opened the *command* palette, which contains no files.
- **The splash screen stops naming a file that never existed** — its stages now read "reading projects.json…" and "restoring workspace…", over work that really happens. The splash also holds until restore has finished rather than dismissing on a timer alone.
- **The welcome wizard stands down for anyone who already has a project.** A returning user is not on a first run.
- **Terminal panel position and size moved into the terminal store**, so they can be restored per project — and so they survive a remount, which the old component-local ref could not.

### Fixed
- **sparkBook did not run in a browser at all.** `TitleBar`'s title-sync effect called `getCurrentWindow()` unguarded; outside Tauri that throws on `window.__TAURI_INTERNALS__.metadata`, and the optional-call syntax could not catch it, so the whole shell crashed on mount under `npm run dev`. All four window calls are now gated on `isTauri`.
- **The titlebar close button skipped the unsaved-changes guard.** It called `window.close()` directly, so quitting that way — the ordinary way — bypassed the dirty-buffer prompt entirely. It now routes through the shell like every other close path, which is also what lets the final workspace snapshot be written.
- **Removed three dead bridge stubs** (`getAppState`, `setAppState`, `windowSetTitle`) that invoked Rust commands which were never implemented. They had no callers; any future one would have failed at runtime.

---

## [0.5.0] — 2026-08-30

### Added
- **A terminal scrollbar** (`src/shell/Terminal/scroll.ts`, `TerminalView.tsx`) — draggable, sized from a new `scrollback_max` on the frame. vt100 exposes the scrollback *offset* but not the buffer's length, so `build_frame` probes it by asking for more than could exist and reading the clamp back. Rendered as an overlay in the host's 8px padding so it steals no column, and only when there is history to reach.
- **Keyboard viewport scrolling** — `Shift+PageUp`/`Shift+PageDown` page, `Shift+Home`/`Shift+End` jump to the ends. Bare `PageUp` still reaches the tty, because pagers and editors bind it themselves.
- **Frames carry terminal mode** — `alternate_screen`, `mouse_mode` and `mouse_encoding` (`src-tauri/src/pty.rs`), so the renderer can tell a shell from a full-screen program and route a wheel accordingly.

### Changed
- **The terminal takes focus when its tab comes to the front, or when it is clicked.** There was no `focus()` call anywhere in `TerminalView` or `TerminalPanel`, so keystrokes went nowhere until you clicked precisely on rendered text. Visibility is detected from the host box going from zero to sized, since inactive tabs are `hidden`.
- **Frame emission moved off the read loop** (`spawn_reader`) to a companion thread that flushes on an ~8ms interval.
- **Theme resolution uses an explicit `isDarkTheme` set** (`src/theme/ThemeProvider.tsx`) instead of `resolved !== "light"`, which called amber dark. A pre-paint script in `index.html` stamps `data-theme` from localStorage so the first frame is correct.
- **Scroll failures log once per session** instead of being swallowed by `.catch(() => {})`.

### Fixed
- **Scrolling did nothing inside a full-screen program.** A TUI runs in vt100's alternate screen, whose grid is constructed with zero scrollback, so `pty_scroll` was a guaranteed no-op — there was no history to move through. Real terminals hand the wheel to the program instead; Spark did neither. A wheel notch now becomes an xterm mouse report when the program turned mouse reporting on, arrow keys when the alternate screen is up without it (xterm's `alternateScroll`), or a viewport move otherwise.
- **The wheel ignored `deltaMode`.** Every event mapped to a fixed `±scrollRows`, so a trackpad's pixel deltas each moved three rows: one flick travelled hundreds of rows and fired a full-grid repaint per event. Pixel deltas now convert through the measured cell height, sub-row remainders accumulate, and one request is in flight at a time.
- **The host dropped the last frame of every output burst.** `spawn_reader` set `dirty` and emitted only when 8ms had elapsed, then blocked in `read()` — so the final chunk sat unpainted until the program wrote again. Output that stops halfway and completes on the next keypress.
- **The first prompt could be lost.** Frames arriving before `ptySpawn` resolved carried an id the renderer did not know yet and were discarded; everything after is a delta against rows the host already considers painted. `ptyRefresh` after spawn closes the window.
- **The theme provider could persist "system" over a real preference.** A window with empty localStorage — a fresh profile, cleared site data, or the pop-out terminal — wrote the store before the Tauri read of `settings.json` had resolved. Storage access is now wrapped throughout, since private mode makes it throw.

---

## [0.4.0] — 2026-08-30

### Added
- **Tabbed terminal sessions** — one tab per shell, a `+` to open another, close buttons and middle-click close (`src/shell/TerminalPanel.tsx`, `src/shell/Terminal/sessions.ts`, `src/store/terminal.ts`). Sessions stay mounted while hidden because `TerminalView` kills its pty on unmount. The list transitions are pure functions shared by the docked panel (zustand) and the pop-out window (local state). `New Terminal` joins the command palette.
- **Settings** — gear at the foot of the plugin rail, `Ctrl+,`, and the palette (`src/shell/Settings/SettingsDialog.tsx`, `src/store/settings.ts`). Appearance (theme, density, interface text scale), Editor (font size, tab size, word wrap, line numbers), Terminal (font size, line height, cursor style and blink, scroll step, default privilege, mobile preset). Persisted to `settings.json` through the Tauri store with a localStorage mirror and broadcast over the event bus so the pop-out window follows. Persisted values are validated on read, not trusted. `src/theme/density.css` carries the compact layout.
- **Mobile view** — a toggle in the docked panel and the pop-out that pins the terminal surface to a phone viewport, dimensions only. The pop-out resizes its OS window to match; needed `core:window:allow-set-size`, since `core:window:default` grants only the read side.

### Changed
- **A terminal session keeps the cwd and privilege it spawned with.** The panel used to follow the explorer selection and respawn the shell when it moved; with several tabs there is no single directory to follow, and a shell being typed in must not relocate. The explorer now decides where the *next* terminal starts. Privilege is per session.
- **Terminal tab names come from the cwd's last segment.** Shells title themselves `user@host: dir`, so truncation cut off the only part that distinguishes two tabs. Full path and shell title moved to the tooltip.
- **The pop-out terminal is parented to the main window** — transient-for on Linux, owner window on Windows, child window on macOS — so it stays above the editor instead of sinking behind it. Not `alwaysOnTop`.
- **Log levels** — Info in release, Debug in dev, with `notify`, `tao`, `wry`, `hyper` and `polling` pinned to Warn. `tauri_plugin_log::Builder::default()` was logging everything at TRACE to stdout and a 40 KB rotating file.
- **Removed** the "System terminal" button from the terminal panel footer.

### Fixed
- **Explorer file watcher took the app down on large projects** (`src-tauri/src/watch.rs`) — `watch_path` called `RecursiveMode::Recursive` with no filter and `notify` followed symlinks, so opening a Flutter project walked `.plugin_symlinks` into the pub cache: 35,400 directories watched where 248 are useful, each logged at TRACE. The host now walks the tree itself, skipping build/dependency/VCS directories, never descending a symlink (`DirEntry::file_type` does not resolve them), capping at 4096 directories and depth 12, and registering one non-recursive watch per surviving directory. New directories are picked up from their own create events. Flushes cap at 64 changes, past which a single `bulk` marker replaces thousands of IPC messages.
- **The settings sheet could not be moved, and laid out wrong.** It was centred with `transform: translate(-50%, -50%)`, which the entrance animation overwrites when it writes `transform` for its scale and slide; position and size are now real coordinates. Its title and description were two of three children in a grid declared for two rows, so the description absorbed the `1fr` and pushed the section list to the bottom of an empty sheet — they now share one header, which is also the drag handle.
- **Mobile panel width depended on how many tabs were open.** `width: auto` on a fixed-position box is shrink-to-fit, so the header and tab strip set the panel's width and a few tabs stretched it back to desktop width with the phone-sized grid stranded at the left edge. The width is stated; the chrome shrinks or scrolls inside it. Default mobile width is 450.
- **The pop-out's mobile toggle only did half its job** — its window resize was denied for want of `core:window:allow-set-size`, leaving the CSS constraint alone.
- **Editor preference changes discarded undo history** — `CodeEditor` now reconfigures font size, tab size and the line-number gutter through CodeMirror compartments instead of rebuilding the view.

---

## [0.3.3] — 2026-08-30

### Added
- **Real PTY terminal** — `src-tauri/src/pty.rs` spawns the actual login shell with `portable-pty` and runs terminal emulation host-side with the `vt100` crate; the renderer receives resolved cell grids over `pty://frame` and paints styled spans (`src/shell/Terminal/TerminalView.tsx`, `src/shell/Terminal/grid.ts`, `src/shell/Terminal/useCellMetrics.ts`, `src/bridge/pty.ts`). Real scrollback, SIGWINCH resize, bracketed paste, DECCKM arrows, control codes, 256-colour + truecolour, OSC window titles.
- **Root shell access** — a header toggle respawns the session through `pkexec`, falling back to `sudo -i`, so the OS collects the password and no credential passes through the app. Root sessions carry a red border and badge. New commands `view.toggleTerminal` (`Ctrl+``) and `view.terminalRoot`.
- **Explorer resize + collapse** — `src/shell/useSidebarLayout.ts` — drag handle between the pane and editor (180–640px, persisted), double-click to reset, snap-closed under 120px, keyboard control (arrows resize, Enter toggles, Home resets), `Ctrl+B` toggle, reveal button when collapsed.
- **Filesystem watching** — `src-tauri/src/watch.rs` implements `watch_path`/`unwatch_path` with `notify`, coalescing bursts over 120ms. The client half (`watchPath`, the `file:changed` subscription) had been wired up with no host command behind it, so the tree never noticed changes made outside the app.
- **Version-sync gate** — `scripts/check-version-sync.mjs` fails the build when `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and (on a tag) the git tag disagree. Wired into `ci.yml` and `release.yml`.

### Changed
- **xterm.js removed** — `@xterm/xterm` and `@xterm/addon-fit` are gone. The previous terminal was a simulated shell with seven hardcoded commands; there is no terminal emulator in the renderer any more.
- `src/version.ts` — `useAppVersion()` reads the version from the running binary via `getVersion()`; `APP_VERSION` (build-time `package.json`) is now a fallback only, so a stale `dist/` cannot misreport the version.
- `src/shell/TerminalPanel.tsx` — pop-out is a plain Tauri `WebviewWindow`; the Picture-in-Picture and `window.open` fallbacks (and their cwd-sync machinery) are gone, since the session lives host-side and needs no state handed across.

### Fixed
- **Updater: a phantom update is now impossible.** `tauri-action` writes `latest.json` from `tauri.conf.json`, not from the tag, so tagging `v0.3.3` without bumping that file ships a release *named* 0.3.3 that advertises 0.3.2 — clients update "successfully" and stay on the version they had. The version-sync gate stops that at build time; the client additionally refuses any manifest not strictly newer than the running binary; `src-tauri/src/update_env.rs` reports the install medium using `bundle_type()` (the same value `tauri-plugin-updater` keys off, so the two cannot disagree) and refuses to download when no installer can apply; and every install writes a receipt that `verifyPendingUpdate()` checks on the next boot, so a silent failure is reported instead of hidden.
- **Ghost documents after closing a tab** — `src/store/documents.ts` — every mutator spread `s.docs[id]` unguarded, so a debounced editor callback landing after a tab close resurrected a half-built document or crashed on `s.history[id].past`. `saveDocument` also marked clean from a pre-write snapshot, dropping edits made while the write was in flight. Closing a middle tab now focuses its neighbour rather than the last tab.
- **Explorer re-rendered on every store write** — `src/shell/SideBar.tsx` — the zustand selector returned a fresh object literal on every read, so the default `Object.is` comparison never matched.
- **`loadChildren` was called during render** — `src/shell/SideBar.tsx` — re-firing on every re-render while the request was in flight; moved to an effect.
- **Cross-directory folder copies rendered as files** — `src/store/explorer.ts` — `copyTo` looked the source entry up in the *destination's* listing.
- **`file:changed` refreshed the wrong directory** — `src/store/explorer.ts` — the ancestor walk computed its separator index once outside the loop and reused it as a slice length against a shrinking string, skipping levels.
- **Rows could spin forever** — `src/store/explorer.ts` — a stale-generation load returned early without clearing `loading`.
- **Terminal window remounted continuously** — `src/App.tsx` — `React.lazy()` inside the component body built a new lazy type on every render.
- **Whole document re-parsed on every keystroke** — `src/editor/CodeEditor/index.tsx` — the language compartment was keyed on `doc.raw`. Store-side changes (undo/redo, Revert File) also never reached the view; both CodeEditor and MarkdownEditor now adopt them.
- **Toast timers leaked past unmount** — `src/ui/Toast.tsx`.
- **`pasteInto` suffixed `" copy"` with no collision** — `src/store/explorer.ts` — the original name is kept when the destination is free.
- **Navigation discarded still-valid selections** — `src/store/explorer.ts` — `goUp`/`goBack`/`goForward` keep a selection that remains under the new root.
- **`develop.yml` never parsed** — `.github/workflows/develop.yml:98` had an unquoted `${{ }}` inside a YAML flow mapping, so every run of that workflow died at startup with "workflow file issue" and 0s duration, on `main` and release branches too.

---

## [0.3.2] — 2026-08-29

### Added
- **Red theme** — `src/theme/tokens.css:294` new `:root[data-theme="red"]` dark crimson theme (bg #1c0a0e, surfaces #260f13→#57202b, accent #ef5350) with WCAG-checked text/contrast pairs and per-theme syntax tokens; `src/theme/ThemeProvider.tsx:12` adds `red` to `ThemeId`/`resolved`/`ORDER`/`resolveTheme` (now 5 themes + system); `src/shell/TitleBar.tsx:25` adds `red` to the theme menu + 6th swatch (3×2 mini-grid now fills exactly); `src/shell/TitleBar.css:95` `.titlebar__swatch--red` #ef5350; `src/shell/WelcomeWizard.tsx:25` adds Red ("Crimson night") to the wizard's theme pick; `src/shell/WelcomeWizard.css:117` swatch preview; `src/lib/themeTokens.ts:43` registers `spark-red` (and the previously missing `spark-amber`) Shiki themes, `src/lib/shiki.ts:20` loads them and `highlight()` accepts `amber`/`red` (`HighlightThemeId`).
- **Splash screen rework** — `src/shell/SplashScreen.tsx` — stages now mirror the real boot sequence (assets → theme → IPC bridge → `state.json` → session restore → ready) with a `v{version}` meta line (`src/version.ts`, sourced from `package.json`); dismissal is gated on actual boot completion (`ready` prop from `App.tsx` boot effect), not a fake timer. Splash moved to the app root (covers the full window; `App.css` `.app` gains `position: relative`).
- **First-time setup** — `src/shell/Onboarding.tsx` + `Onboarding.css` — first-run empty state (welcome cards: New document / Open file… / Open folder…, recents list, palette hint) replacing the old `EmptyState`; `src/shell/WelcomeWizard.tsx` + `WelcomeWizard.css` — 3-step first-run wizard (intro → theme pick (applies live, all 5 themes) → ready), Esc skips, focus moves per step and is restored on close (A11Y-002); `src/shell/firstRun.ts` — `spark.onboarded` localStorage flag + `shouldShowWelcome()` gate (first run only when there are no recents and no docs open); new Help → "Show Welcome Screen" command (`help.welcome` → `spark:help:welcome`).
- **Loader** — `src/ui/Loader.tsx` — `LoaderOverlay` full-surface waiting state (spinner + message, blocking variant) for long-running host work; `prefers-reduced-motion` support in `Loader.css`.

### Changed
- `src/App.tsx` — boot effect sets `bootReady` (gates the splash) and opens the welcome wizard on first run instead of force-loading the sample document; `@version` alias added to `tsconfig.json` + `vite.config.ts`.

### Fixed
- **Updater: missing-platform errors no longer surface as "Update check failed"** — `src/bridge/updater.ts` — error classification extracted to `classifyUpdaterError()` (`no-release` / `no-platform` / `error`); the Tauri error `None of the fallback platforms ["linux-x86_64"] were found in the response 'platforms' object` (published `latest.json` had no Linux entry) is now treated as "No updates — No update available for this platform yet" in both silent and manual checks. Root cause on the release side: `.github/workflows/release.yml` ubuntu leg lacked `libfuse2` and used bundle target `all`, which can silently drop the AppImage updater artifact; now installs `libfuse2`, pins `--bundles appimage,deb` on Linux, and the `verify-ota` job fails the release if `latest.json` lacks `linux-x86_64`.

---

## [0.3.0] - 2026-08-28

### Added
- **Terminal panel** — `src/shell/TerminalPanel.tsx:1` xterm.js (`@xterm/xterm@^6.0.0` + `@xterm/addon-fit@^0.11.0`) with `TerminalPanel.css:1`, cwd derived from explorer selection via `useTerminalCwd()` (selected → `targetCwd` → active doc → root → `/`), floating draggable panel + Document Picture-in-Picture / Tauri `WebviewWindow` / `window.open` pop-out (all OS-level windows, main stays interactive), `src/store/terminal.ts:1` Zustand `useTerminal` (`isOpen/targetCwd/openAt/toggle/setTargetCwd`) + `openTerminalAt(cwd)` / `closeTerminal()` imperative helpers (sync explorer selection + `spark:terminal:open` event), `src/shell/PluginRail.tsx:1` 44px hairline plugin rail left-of-explorer (`PluginRail.css:1`, `border-right: 1px solid var(--border)`) with extensible `PLUGINS` registry (first entry `terminal`), `src/App.tsx:278` `app__rail` layout + `isTerminalWindow()` / `TerminalStandalone` (lazy `TerminalStandaloneInner`, `terminal:?cwd=` query, `postMessage`/`storage`/`terminal:cwd` event sync) for true out-of-window hosting.
- **Explorer context menu** — `src/shell/ExplorerContextMenu.tsx:1` right-click / bubble menu (new file…, new folder…, open in terminal, reveal in OS, cut, copy, paste, rename…, refactor…, delete) filtered by `isDir` + `clipboard` state, rename + delete confirm dialogs (`Dialog`/`Input`/`Button`), `src/ui/ContextMenu.tsx:1` + `ContextMenu.css:1` Radix `ContextMenu` primitive (`ContextMenuEntry` type), `src/shell/SideBar.tsx:1` wires `ExplorerContextMenu` per-row + empty-area + bubble-menu `Open in Terminal` → `openTerminalAt(cwd)` (routes to in-app panel, no external spawn), `src/ui/Icon.tsx:68` new icon entries, `src/ui/Dropdown.tsx`/`Popover.tsx` polish, `src/shell/SideBar.css:1` + `src/App.css:1` rail refinements, `src/editor/SvgEditor/index.tsx:1` minor fixes.
- **Explorer store — clipboard & file ops** — `src/store/explorer.ts:45` adds `clipboard: ClipboardEntry|null` + `ClipboardOp = "copy"|"cut"` + actions `renamePath(path,newName)/moveTo(from,to)/deletePath(path)/copyTo(from,to)/setClipboard(entry)/pasteInto(targetDir)/openInTerminal(cwd)/revealInOS(path)/refactor(path,newName)` (refactor = rename for now, seam for future language-aware moves), eager cache remap for rename/move (parent listing rewrite, `children` key remap `path→to`, `expanded` set remap, `selectedPath` follow), `nextAvailableDest()` probes `stat()` for `name copy` / `name copy (N)` collision avoidance (1000 probes → timestamp fallback), `src/store/explorer.test.ts:1` 5 new tests: `createFile+renamePath updates cache+selection`, `createFolder+deletePath removes entry`, `setClipboard copy → pasteInto produces 'name copy'`, `cut → paste moves+clears clipboard`, `renamePath rejects path separators` (19 total green).
- **Host commands** — `src-tauri/src/lib.rs:191` new `#[tauri::command]`s: `rename(from,to)` (refuse if dest exists, `create_dir_all(parent)`), `delete(path)` (dir → `remove_dir_all`, else `remove_file`), `copy(from,to)` + `copy_dir_recursive(src,dst)` (refuse if dest exists, recursive dir copy), `open_in_terminal(cwd)` (macOS `open -a Terminal <cwd>`, Windows `cmd /C start cmd /K cd /d <cwd>`, Linux probe `x-terminal-emulator|gnome-terminal|konsole|alacritty|xterm` with `--working-directory` variants), `reveal_in_folder(path)` (`open -R` / `explorer /select,` / `xdg-open parent`), `open_with_os(path)` (`open` / `cmd /C start` / `xdg-open`), all registered in `invoke_handler` at `lib.rs:443`; `src-tauri/capabilities/default.json:5` adds `windows: ["main","terminal"]` + `core:window:allow-create|allow-set-focus|allow-show|allow-hide|core:webview:allow-create-webview*` permissions for pop-out windows.
- **Bridge** — `src/bridge/commands.ts:12` wraps `tInvoke` in `Load failed/custom protocol/callback id` fallback (`console.warn` + `mock()` so Vite dev without Tauri stays usable), new typed wrappers `copyPath/openInTerminal/revealInOS/openWithOS`, memory mocks for `rename` (prefix-rename `MEMORY_FS`/`MEMORY_DIRS` keys), `delete` (recursive prefix delete), `copy` (prefix copy), and no-ops for `open_in_terminal/reveal_in_folder/open_with_os`; `src/store/terminal.ts:1` re-exports `openTerminalAt`/`closeTerminal` for non-React callers.

### Changed
- **Deps** — `package.json:73` adds `@xterm/xterm@^6.0.0` + `@xterm/addon-fit@^0.11.0` (2308 insertions, 24 files). `src-tauri/tauri.conf.json:28` `security.csp` → `null` (was `default-src 'self'…` — loosened for xterm `blob:`/inline styles in terminal panel; re-tighten before hardening).
- **CSP** — noted above; OTA `latest.json` endpoint unchanged (`https://github.com/blackswanalpha/spark-book/releases/latest/download/latest.json`).

## [0.2.2] - 2026-08-28

### Added
- **Amber theme** — `src/theme/ThemeProvider.tsx:12` adds `amber` to `ThemeId`/`ORDER`/`resolveTheme` (now `light|dark|navy|amber|system`, 5-way cycle), `src/theme/tokens.css:244` new `:root[data-theme="amber"]` warm light theme (bg #fffbeb, surfaces #fef3c7→#fcd34d, accent #d97706 amber, shadows warm, syntax warm), `src/shell/TitleBar.tsx:23` adds `amber` to `THEME_OPTIONS` + 5-swatch grid, `src/shell/TitleBar.css:70` `grid-template-columns: repeat(3,1fr)` 20×14 + `.titlebar__swatch--amber` #f59e0b. Selectable via TitleBar theme menu, persisted via `LazyStore`/`localStorage`, cycles via `cycle()` — test OTA via `Help → Check for Updates` after `0.2.2` release.

### Fixed
- **Merge PR #6 / develop workflow** — `src-tauri/tauri.conf.json:71` pubkey corrected to single-line minisign format `dW50…` (was raw 32-byte `RWRa…` which failed `invalid utf-8 at index 5` on `cargo tauri build` with `createUpdaterArtifacts:true`); `src-tauri/Cargo.lock` synced (0.2.1→0.2.2). `.github/workflows/develop.yml:27` `ci` now `if: github.ref == 'refs/heads/develop' || pull_request || workflow_dispatch` (was triggering on `main` push and failing). `.github/workflows/release.yml:85` `verify-ota` now `uses: actions/checkout@v4` (was `not a git repository` + `latest.json not found`).

## [0.2.1] - 2026-08-28

### Fixed
- **OTA signing key** — previous `v0.2.0` key was generated without password and fails at build (`Missing comment in secret key`). Regenerated with password `spark-ota-2025`, `src-tauri/tauri.conf.json:71` pubkey now `RWRaUWew/hvfdKkydjS7CiAtKLfGko9J9MNWe67IUqgn8RobeXHGPW0n` (id `74DF1BFEB067515A`, corrected to single-line `dW50…` in 0.2.2). `TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets updated. Verified `cargo tauri signer sign` now succeeds.

### Added
- **Develop workflow** — `.github/workflows/develop.yml:1` — `develop` CI gate, `build-develop-artifact` (deb/AppImage for QA, `createUpdaterArtifacts:false`), and `cut-release` (`workflow_dispatch` → bumps `package.json`/`Cargo.toml`/`tauri.conf.json`, creates `release/*` branch + PR to `main`). `auto-bump` helper for patch/minor/major. See `gitflow.md`.

## [0.2.0] - 2026-08-28

### Added
- **Launch & setup icons** — regenerated `src-tauri/icons/` via `cargo tauri icon` from `_master.png` (1024). Proper desktop assets: `32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png` (256), `icon.png` (512), `icon.icns` (macOS, 64 KB), `icon.ico` (Windows). `src-tauri/tauri.conf.json:32` — `bundle.icon` updated, `publisher/category/shortDescription/longDescription` set, `createUpdaterArtifacts: true`, and `linux`/`windows`/`macOS` bundle targets wired so installers create correct desktop shortcuts / Start-Menu entries / `.desktop` files.
- **OTA updates** — `tauri-plugin-updater` (Rust `src-tauri/src/lib.rs:275` + `@tauri-apps/plugin-updater` JS) + `capabilities/{default,desktop}.json` (`updater:default`, `updater:allow-check`, `updater:allow-download-and-install`, `process:allow-restart`). New `src/bridge/updater.ts:1` (`checkForUpdates()`, `checkForUpdatesOnBoot()`) — silent boot check (4 s delay) and manual **Help → Check for Updates…** (`src/commands/registry.ts:336` + `src/App.tsx:229`). `tauri.conf.json:plugins.updater` pubkey `RWQ8g3GffHCTjah…krV` (now superseded in 0.2.1) and endpoint `https://github.com/blackswanalpha/spark-book/releases/latest/download/latest.json`. CSP extended to GitHub.
- **File explorer** — `src/shell/SideBar.tsx` ports the designlab (`designlabs/labs/explorer.html`) to React. Lazy `read_dir` per directory, keyboard navigation (↑↓→← Enter Home End), toolbar (new file / refresh / collapse / show hidden), recents tab preserved, A11Y-004 tree-view contract.
- **Explorer store** — `src/store/explorer.ts` — zustand + immer, lazy `children` cache, `setRoot` / `toggleDir` / `refresh` / `collapseAll` / `setSelected` / `createFile` actions, `subscribeToFileChanges` wires host `file:changed` events to tree refresh.
- **Host commands** — `create_file(path, contents?)` (refuses to overwrite, returns `FileStat`) and `mkdir(path)` (`mkdir -p`, idempotent) added to `src-tauri/src/lib.rs`. Wrappers in `src/bridge/commands.ts`. Browser mocks in `MEMORY_FS` / `MEMORY_DIRS`. Docs: `docs/reference/host-commands.md`.
- **File-watcher bridge** — `watchPath` / `unwatchPath` typed wrappers and `onFileChanged` event subscriber in `src/bridge/{commands,events}.ts`. Browser mock returns a fake `WatchId` and a no-op unlisten.
- **New editor surfaces** — `src/editor/HtmlPreview/` (live HTML preview, `bundle.ts`) and `src/editor/SvgEditor/` (SVG canvas, `model.ts`).
- **Save flows** — `src/shell/SaveAsModal.tsx` + `src/shell/UnsavedChangesModal.tsx` (with `UnsavedChangesModal.test.tsx`, `documents.test.ts`), `src/store/documents.ts` `saveDocument`/`saveDocumentAs` + dirty guard, wired in `src/App.tsx` and `src/shell/SideBar`.
- **CodeEditor language map** — `src/editor/CodeEditor/languages.ts` expanded to cover JS/TS/Python/Markdown/CSS/Go/Rust/SQL/YAML/JSON/HTML with Shiki bridge (`highlightBridge.ts`), `CodeEditor.css` refinements.
- **UX polish** — `src/App.tsx` MenuBar integration + explorer root sync, `src/ui/Icon.tsx` / `DartIcon.tsx` / `LangLogo.tsx`, `src/shell/SideBar.css` refinements, `src/commands/registry.ts` help/docs/about/devtools.

### Changed
- **CodeEditor** — `src/editor/CodeEditor/index.tsx` lint fixes, language compartment wiring.
- **StatusBar** — `src/ui/StatusBar.tsx` minor alignment.
- **Tauri host** — `src-tauri/src/lib.rs` `read_file_base64` + `WriteReceipt`/`FileStat` handling updates.

### Fixed
- `src-tauri/icons/icon.icns` was a misnamed PNG (11 KB) — regenerated as proper ICNS (64 KB). `icon.ico` regenerated correctly.

---

## [0.1.0] - 2026-08-27

Initial public scaffolding. Usable in Vite (browser mock FS) and via Tauri when the Rust toolchain is present.

### Added
- **App shell** — `src/App.tsx:40` — `ThemeProvider` (light/dark/system) + `ToastProvider` + `SplashScreen` + custom `TitleBar` (`decorations: false`, `titleBarStyle: Overlay` on macOS) + `Tabs` + `SideBar` (recents) + `StatusBar` + `CommandPalette` with Framer Motion transitions.
- **Document store** — `src/store/documents.ts:50` — Zustand + Immer, `docs/order/active/history`, per-doc undo/redo (cap 100), `setRaw`/`setIr`/`setMode`/`setCursor`/`markClean`, cursor tracking.
- **Command registry** — `src/commands/registry.ts:26` — `buildCommands()` table consumed by palette, title-bar menu mirror, and global keybindings (`⌘/Ctrl+Shift+P`, `⌘/Ctrl+N/O/S/W/B/Z`).
- **Bridge** — `src/bridge/commands.ts:13` — typed `invoke()` wrappers (`read_file`, `write_file`, `read_dir`, `stat`, `recents_*`, `app_state_*`) with browser-only `MEMORY_FS` fallback (`welcome.md`, `notes.md`, `hello.ts`, `README.md`).
- **IR** — `src/ir/types.ts:14` — `Document { version: 1, blocks: Block[] }`, `Block` (paragraph/heading/blockquote/list/code/thematic/html), `Inline` marks, `ListItem`; stable `id` per node (`src/ir/ids.ts`).
- **Markdown surface** — `src/editor/MarkdownEditor/index.tsx:24` — CodeMirror 6 + `lang-markdown`, toolbar, `Compartment` theme, live preview via `renderMd.ts`.
- **Code surface** — `src/editor/CodeEditor/index.tsx:32` — CodeMirror 6 + gutter, `bracketMatching`, `foldGutter`, `highlightSelectionMatches`, language compartment (`js/ts/py/md`), Shiki-bridged `HighlightStyle` (`highlightBridge.ts`).
- **Rich surface** — `src/editor/RichEditor/index.tsx` — Tiptap StarterKit + lowlight code blocks, link extension.
- **Theming & motion** — `src/theme/` (`tokens.css`, `base.css`, `ThemeProvider.tsx`) + `src/motion/index.ts` (Framer Motion re-export).
- **UI primitives** — `src/ui/` — `Button`, `Dialog`, `Dropdown`, `Icon` (Phosphor), `Input`, `Kbd`, `Loader`, `Popover`, `StatusBar`, `Tabs`, `Toast` (Radix primitives).
- **Tauri host** — `src-tauri/src/lib.rs:38` — `HostError` (`NotFound`, `PermissionDenied`, `NotUtf8`, `IsADirectory`, `AlreadyExists`, `InvalidPath`, `Internal`) + commands `read_file`, `write_file` (returns `WriteReceipt`), `read_dir`, `stat`; plugins `dialog`, `fs`, `store`, `os`, `window-state`, `clipboard-manager`, `process`, `log`.
- **Config** — `vite.config.ts:7` (aliases `@ui/@shell/@ir/...`, port 1420/1421), `tsconfig.json` (strict), `tauri.conf.json:13` (1280×800, CSP `default-src 'self'`), `Cargo.toml:32` (release `lto`, `opt-level s`).
- **Documentation** — `README.md`, `explanation.md`, `description.md` (300 chars), `worklog.md`, `changelog/` (this file); `../docs/` (Diátaxis: tutorials/how-to/reference/explanation) + `../designlabs/` (static HTML prototypes + `verify_assets.py`).
- **Packaging** — `package.json:2` `spark-book@0.1.0`, scripts `dev/build/preview/typecheck/lint/test/tauri`.

### Known limitations
- File watcher (`notify` → `file:changed`) not yet wired; self-write suppression planned.
- Rich slash/floating menus staged in `designlabs` but not fully wired in `RichEditor`.
- Session restore (`app_data_dir/recents.json`, window geometry) — host commands exist, renderer boot wiring is best-effort.
- Single window, single user, local files only — no sync, no LSP/DAP, no collaboration (by design — see `explanation.md:7`).

[Unreleased]: https://github.com/blackswanalpha/spark-book/compare/v0.16.1...HEAD
[0.16.1]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.16.1
[0.16.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.16.0
[0.15.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.15.0
[0.14.1]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.14.1
[0.14.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.14.0
[0.13.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.13.0
[0.12.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.12.0
[0.11.2]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.11.2
[0.11.1]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.11.1
[0.11.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.11.0
[0.10.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.10.0
[0.9.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.9.0
[0.8.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.8.0
[0.7.2]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.7.2
[0.5.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.5.0
[0.4.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.4.0
[0.3.3]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.3.3
[0.3.2]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.3.2
[0.3.1]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.3.1
[0.3.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.3.0
[0.2.2]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.2.2
[0.2.1]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.2.1
[0.2.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.2.0
[0.1.0]: https://github.com/blackswanalpha/spark-book/releases/tag/v0.1.0
