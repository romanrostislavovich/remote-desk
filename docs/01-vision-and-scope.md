# 01. Vision and scope

## Why

**RemoteDesk** is a tool for a **programming teacher**. It lets them connect to a student's laptop or PC, see its screen
(one or several monitors), control the mouse and keyboard, transfer files and folders and share the clipboard. Sound and
camera are **out of scope** (Zoom, Meet, Discord and the like are used for them).

The user is **one teacher** (the author of the project). There are 5 to 100 students, all over the world.
The connection is always **to one student at a time**.

Reference points: TeamViewer, AnyDesk, RustDesk. Ideas may be taken from RustDesk, but not its code and not as a base:
it is AGPL, and our project is **MIT with a public repository**.

## Roles

| Role | Who | What they do |
|------|-----|-----------|
| **Teacher** | The teacher (Windows, sometimes macOS) | Connects with an ID + OTP, sees the screen, controls, exchanges files and the clipboard |
| **Student** | A student (Windows ~90%, macOS ~10%) | Starts the app, tells the ID + OTP, allows the connection, can cut it at any moment |
| **Server** | Our VPS | Signaling, device registry, TURN |

## MVP (required)

1. **Viewing the screen** in real time: delay < 200 ms on a good network, 15–30 FPS, sharp text in an IDE.
2. **Several monitors**: a list and switching between them (an "all at once" mode is not needed).
3. **Mouse**: movement, L/R/M clicks, double click, drag, wheel.
4. **Keyboard**: all keys, modifiers, shortcuts, system shortcuts in full screen, Cmd ↔ Ctrl mapping.
5. **Files and folders** in both directions, with no size limit, with progress and cancelling.
6. **Clipboard**: text, in both directions.
7. **Connecting with an ID + one-time password** (like AnyDesk).
8. **Address book** for the teacher: remembers the ID and the name, connects by name or ID.
9. **Consent of the student**: every connection is confirmed, there is no unattended access.
   The student can always cut the session (button + hotkey), and the session is always visible (frame + banner).
10. **Administrator windows on Windows** (installers of an IDE, Node.js and so on): stage 1 in the MVP is an agent with
    administrator rights. Stage 2 is a service for UAC/Secure Desktop (see [ADR-0002](adr/0002-windows-elevation.md)).
11. **UI localization**: EN (default), RU, UK.

## After the MVP

- Windows service: UAC prompt, lock screen, Ctrl+Alt+Del (stage 2 of elevation).
- Resuming files after a lost connection.
- Clipboard: images and files.
- Adaptive quality, a panel with connection statistics.
- A pointer and drawing over the screen (not needed for now).

## Explicitly out of scope

- Sound, camera, chat, session recording.
- A "class" mode (several students at once).
- Unattended access.
- Student accounts and a multi-user mode for teachers.
- Linux (as a student and as a teacher), mobile platforms.

## Success criteria of the MVP

- From getting the ID + OTP to seeing the student's screen takes **< 30 seconds**.
- It works when both are behind home NATs, also through TURN and between different countries.
- The teacher can install a program that needs administrator rights on the student's machine
  (in stage 1 the student presses "Yes" in the UAC prompt).
- The student cuts the session with one action, after which input is guaranteed to stop.
