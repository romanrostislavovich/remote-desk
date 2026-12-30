# 10. Manual testing

CI (Windows) checks the consent, viewing, the mouse, the keyboard, releasing of keys and the end of a session
automatically: `apps/desktop/e2e/session.mjs`. This document covers what can be seen only on real machines.

## Preparation: the student in a virtual machine

1. Download a build: the **Actions** tab → the latest CI run → **Artifacts** → `RemoteDesk-Windows`.
   Inside is the installer `RemoteDesk-Setup-….exe`. The build is not signed. After a release is published, use the Releases page.
2. In the Windows VM turn off Smart App Control (**Windows Security → App & browser control**), otherwise it blocks the
   native module. On the developer's machine it stays on.
3. On your own computer start the server and the app:
   ```powershell
   $env:HOST='0.0.0.0'; $env:TEACHER_KEY='<your own key, 16+ characters>'; pnpm dev
   ```
   Allow port 8080 in the firewall for the private network.
   If there is a deployed server, the local one is not needed: enter `wss://<domain>` in both apps, and its key in yours.
4. In the VM run the installer, then set the server to `ws://<IP of your computer>:8080` in the app.
5. On your side open **Connection settings** → **I am a teacher**, enter a name, the same server and the key, then the ID
   from the VM. In 0.2.0 and older the mode is chosen with the switch at the top of the window.

## Short scenario for 0.3.0 (about an hour)

Checks the most important items of the lists below. Write down the numbers of the steps that did not work and what was on
the screen. "The student" means actions inside the VM, "the teacher" means the app on your own computer.

Before you start:

- The user of the VM is an administrator, UAC is at the default level. Make a snapshot of the clean VM.
- Turn off the shared clipboard and drag and drop in the hypervisor: otherwise steps 6 and 7 would pass without RemoteDesk.
- Run the server and the teacher's app from `main` or the tag `v0.3.0`: the protocol versions must match.

**A. Installation and update**

1. The student downloads [0.1.0](https://github.com/romanrostislavovich/remote-desk/releases/tag/v0.1.0) with a browser and
   installs it by the [instructions](install/en.md). The app opened on its own, **without** the mark about administrator rights.
2. Enter a name and the server. The version is old, so the server does not accept it: "Update the app".
3. "Version 0.3.0 is available" appeared → "Update", "No" in UAC: the app keeps working. "Try again", "Yes" in UAC: the app
   opened again, the name and the server are still there, "Connected to the server". Write down the ID.

**B. An ordinary session, no service**

4. Connect with the ID and the password, "Allow control". The student has an amber frame and a banner.
5. Type code in an editor, Ctrl+C/V/Z, switch the student's keyboard layout and type Cyrillic text.
6. Copy text, then a screenshot (Win+Shift+S), and paste on the other side. In both directions.
7. "Files": copy a folder in both directions, delete a file on the student's side. It is in the recycle bin, and the
   student's log shows the actions.
8. "Pointer": the student sees the dot and the lines, the lines fade away, their cursor does not move. Esc returns control.
9. Start copying a file of 1 GB or more and turn off the network adapter of the VM for 30 seconds. Both sides show that the
   connection is lost; when it is back, the session and the copying go on without a password and consent.
10. Win+L on the student's side and sign in again: the session is alive, the picture is back, no keys are stuck.

**C. Administrator rights without the service**

11. The student opens Task Manager: the teacher sees a hint, clicks do nothing. In an ordinary window everything works.
12. The student starts any installer: during the UAC prompt the teacher sees a placeholder. The student answers "No": the
    picture came back on its own.
13. "Ask for administrator rights" → the student agrees, but presses "No" in UAC: the session goes on.
14. The same with "Yes" in UAC: the app restarted with the same ID, a new password and the mark about the rights. Connect
    again and click in Task Manager: it works.
15. With Task Manager active, press `Ctrl+Alt+Shift+Q` in the VM: the session ended.
16. Close RemoteDesk and open it with the shortcut: no mark about the rights, the ID is the same.

**D. RemoteDesk service** (the main part: it has not been checked with a real UAC prompt yet)

17. Without a session, the "RemoteDesk service" card → "Install the service", "No" in UAC: "Nothing was changed". Again with
    "Yes": "Installed and running".
18. Connect. The consent request has a line about answering Windows prompts. "Allow control".
19. The teacher clicks in Task Manager: it works, there is no hint about an administrator window.
20. The teacher starts the Node.js LTS installer, **sees the UAC prompt and presses "Yes"**, and finishes the installation.
    Repeat with any installer and answer "No". No keys or mouse buttons are stuck.
21. With a UAC prompt open, the student presses `Ctrl+Alt+Shift+Q`: the session ended.
22. Connect again. The student presses Win+L: the teacher sees a placeholder, and their keys **do not reach** the lock
    screen. After signing in everything works.
23. End the session, connect once more; the student chooses "View only" and opens a UAC prompt: the teacher sees a placeholder.
24. End the session. In Task Manager, on the "Details" tab, there is one `remote-desk-service.exe` process.

**E. Removal**

25. Without removing the service, remove the program with "Settings → Apps". `sc.exe query RemoteDeskService` says that the
    service is not installed (error 1060).

**Stop at once and report it** if the teacher's input reached the lock screen (step 22), worked with "View only" (step 23),
or the hotkey did not end the session (steps 15, 21): these are security bugs.

If the hypervisor takes shortcuts with Ctrl+Alt for itself, change its shortcut in the settings or press the keys on the
on-screen keyboard of the VM. If the app closed and did not open again (steps 3, 14), start it from the command line and
send the output.

## Checklist: installation and update

CI checks a silent installation, an update from a local server and the removal automatically, but without a UAC prompt.

- [ ] Download the installer with a browser by the [instructions](install/en.md): the Windows texts match the described ones.
- [ ] The app started on its own; the shortcuts on the desktop and in Start have the right icon.
- [ ] The app started after the installation has **no** administrator rights (no mark on the student's screen).
- [ ] Update to the next version: "No" in UAC and the app keeps working; "Yes" and it updated and opened again.
- [ ] After the update the ID, the settings and the address book are still there.
- [ ] No update is offered during a session.
- [ ] Removal with "Settings → Apps".
- [ ] macOS: the dmg opens, and after "Open Anyway" the app starts.

## Checklist: Windows

- [ ] "View only": the teacher's mouse and keyboard do nothing, there is no mode switch.
- [ ] "Allow control": the banner says "… controls your computer and files".
- [ ] A click lands exactly: window, 1:1, full screen; Windows scale of 100 % and 150 % in the VM.
- [ ] Dragging, double and right click, scrolling, selecting text in an IDE.
- [ ] Typing code in VS Code: brackets, Tab, arrows, Home/End, Ctrl+C/V/Z/S, Ctrl+Shift+P.
- [ ] The student's layout is used: switch it to Russian or Ukrainian in the VM and type some text.
- [ ] Full screen: Alt+Tab, Win and Esc go to the student. Holding Esc leaves the full screen.
- [ ] Hold Ctrl and switch to another window of the teacher: Ctrl is not stuck on the student's side.
- [ ] The teacher's "View only" mode stops control at once.
- [ ] The student moves their mouse at the same time as the teacher and can press "Disconnect".
- [ ] `Ctrl+Alt+Shift+Q` in the VM ends the session from any app.

## Checklist: administrator rights (Windows)

Needs a clean VM where the user is an administrator and UAC is at the default level. A real UAC prompt cannot be checked
automatically: in CI the app already runs with administrator rights.

Without the rights:

- [ ] Open Task Manager: the teacher sees a hint about an administrator window, clicks in it do nothing.
- [ ] Switch to an ordinary window: the hint is gone, the mouse and keyboard work.
- [ ] Start an installer; when the UAC prompt appears, the teacher has a placeholder and not a frozen picture.
- [ ] The student has answered the prompt: the picture came back on its own in a couple of seconds, Ctrl and Enter are not stuck.
- [ ] Lock the screen (Win+L) and sign in again: the same, the session was not lost.

Getting the rights:

- [ ] "Ask for administrator rights": the student's window comes up; "Not now" and the teacher sees the refusal.
- [ ] The student agreed but pressed "No" in UAC: the session goes on, the teacher sees the refusal.
- [ ] The student pressed "Yes": the app closed and opened again with the same ID and a new password, with a mark about the rights.
- [ ] The teacher only has to enter the new password; the request to the student has a line about administrator rights.

With the rights:

- [ ] Install Node.js LTS and VS Code: the mouse and keyboard work in the installer windows.
- [ ] `Ctrl+Alt+Shift+Q` and the button on the banner end the session while an administrator window is active.
- [ ] Close RemoteDesk and start it in the ordinary way: no rights again, the ID is the same.
- [ ] Starting `RemoteDesk.exe` again while an instance with the rights is open: the second one does not disturb the first.
- [ ] An ordinary account (not an administrator): the rights are not offered, the teacher sees that the student does this step.

## Checklist: RemoteDesk service

The same VM, the app installed with the installer. The service passes input to a UAC prompt; there is no real prompt in CI.

- [ ] The student has the "RemoteDesk service" card while there is no session; it names the risk. "Install the service": a
  UAC prompt, after "Yes" "Installed and running". After "No" "Nothing was changed".
- [ ] The consent request has a line about answering Windows prompts; "Allow control": the student has a mark that the
  service passes the mouse and keyboard.
- [ ] Task Manager: the teacher clicks in it without a hint about an administrator window.
- [ ] Start an installer (Node.js LTS): the teacher sees the UAC prompt in the ordinary picture and presses "Yes" on their
  own; the installer goes on, the picture came back.
- [ ] The same, but the teacher presses "No". Ctrl, Alt and the mouse buttons are not stuck after the prompt.
- [ ] With a UAC prompt open, the student presses the disconnect hotkey (as on the banner): the session ends.
- [ ] With a UAC prompt open, the student presses Ctrl+Alt+Del: the teacher has a placeholder, their clicks do not get there.
- [ ] The line of the consent about Windows prompts names administrator rights; if the service was started while the app was
  minimized, the request still has the line.
- [ ] Two monitors, the teacher views the second one, a UAC prompt is on the main one: the dimmed second monitor is visible;
  after switching to the main one, the prompt itself.
- [ ] The student allowed viewing only: they answer the UAC prompt themselves, the teacher has a placeholder.
- [ ] Locking the screen (Win+L) during a session with the service: the teacher has a placeholder, their keys do not reach
  the lock screen. After the student signs in everything goes on.
- [ ] End of the session: one `remote-desk-service.exe` process is left in Task Manager (the helper has exited).
- [ ] Update of the app: the service keeps running. Removal of the app: the service is gone (`sc query
  RemoteDeskService`).
- [ ] "Remove the service": a UAC prompt, then "Not installed"; a session works as before (stage 1).

## Checklist: monitors

Needs a student with two or more monitors. A hypervisor can usually add a second screen to a virtual machine.

- [ ] The request lists all monitors from left to right, only the main one is marked.
- [ ] The teacher sees only the marked ones in the list, the thumbnails match the monitors.
- [ ] A click is exact in all four corners of every monitor, also of one to the left of or above the main one.
- [ ] The same with different scales of the monitors (100 % and 150 %).
- [ ] The bright frame moves to the chosen monitor and stays dimmed on the others.
- [ ] Unplug the monitor being viewed: the picture moves to another allowed one.
- [ ] Unplug all allowed monitors: the session ends with a clear message.
- [ ] Plug in a monitor during a session: it does not appear for the teacher.
- [ ] Close the student's app and start `RemoteDesk.exe --gdi-capture` (the older capture of Windows): every allowed monitor
  shows its own picture, switching works.
- [ ] Change the resolution or the scale during a session: the picture and the clicks stay exact.

## Checklist: password and address book

- [ ] Tell the ID and the password aloud: the characters are not confused, the case and spaces do not matter.
- [ ] A wrong password: the student sees no request, the teacher sees how many attempts are left.
- [ ] After a session the student has a new password, the old one does not work.
- [ ] The student appeared in the list after the first session; the name and the note survive a restart.
- [ ] The student closed the app: within 10–20 seconds they are "offline".
- [ ] Export on one computer, import on another.

## Checklist: internet (needs a VPS)

Deployment: [infra/README.md](../infra/README.md).

- [ ] The teacher and the student are in different networks, both behind a home router.
- [ ] The student uses mobile internet.
- [ ] `RemoteDesk.exe --force-relay` on the teacher's side: the picture, control and files go through TURN.
- [ ] A session of more than an hour through TURN is not cut.
- [ ] From getting the ID and the password to the picture takes less than 30 seconds.
- [ ] Loss of the network: turn off Wi-Fi on the teacher's side for 20–60 s in the middle of a transfer of a large file. Both
  see that the connection is lost, the student's banner says "restoring", and the student's hotkey ends the session
  meanwhile. When Wi-Fi is back, the session goes on without a password and consent, the file is completed and matches. The
  same on the student's side and with a change from Wi-Fi to mobile internet.
- [ ] A loss of more than 2 minutes: the session ends on both sides, the student's frame and banner disappear.
- [ ] The teacher's connection mark: not "Good" on mobile internet; the route in the menu is "Through the RemoteDesk server"
  with `--force-relay`.
- [ ] On a slow network (a speed limit in the router, or clumsy) code in an editor is readable in "Automatic" and
  "Sharpness", only the FPS goes down; in "Smoothness" the motion of a window is smooth and text gets blurry.

## Checklist: files

Checked automatically: copying a folder in both directions, colliding names, renaming, cancelling, switching to viewing and
(only in CI) the recycle bin.

- [ ] The request to the student mentions files and the clipboard; with "View only" there is no "Files" button.
- [ ] Keys: Tab, Enter, Backspace, Insert, Shift+arrows, Ctrl+A, F2, F5, F7, F8, Del. While working with the panels no keys
  go to the student.
- [ ] Dragging between the panels and from Explorer to the student's panel.
- [ ] A file of more than 4 GB in both directions; a folder of 10,000 or more small files (there is a warning).
- [ ] During a transfer the mouse control stays responsive, and the speed and the time left are plausible.
- [ ] Little space on the receiver's disk: a refusal before the transfer starts.
- [ ] A file open in Word: a clear error, the other files are copied.
- [ ] Deletion: the file is in the student's recycle bin and can be restored. A USB stick and a network drive: the file is not
  deleted for good.
- [ ] A loss of the network during a transfer that is not restored: the session ends, no temporary `.rdpart` files are left.
- [ ] The student's log matches the actions and stays after the session.

## Checklist: pointer

- [ ] "Pointer" on the teacher's side: on the student's monitor that the teacher sees, a red dot follows the mouse without a
  noticeable delay; a line drawn with the button held fades away in 3–4 s. The student's cursor does not move, clicks do not
  get through, the student can use the mouse over the lines.
- [ ] Esc on the teacher's side and switching to "View only" remove the pointer; it is not on the student's second monitor.
- [ ] A monitor with a scale of 150 % and a monitor to the left of the main one: the dot is where the teacher points.
- [ ] macOS: the dot is visible over a full-screen window (Xcode, a browser in full screen).

## Checklist: clipboard

- [ ] Copy on the teacher's side, paste on the student's, and the other way round; line breaks and Cyrillic text are intact.
- [ ] Turn it off on the student's side, then on the teacher's: text is not sent. In the view-only mode neither.
- [ ] Copy a password from a password manager (KeePassXC, 1Password, Bitwarden): it is not on the other side.
- [ ] Images: a screenshot (Win+Shift+S) of the student can be pasted on the teacher's side in Paint and in a messenger, and
  the other way round; a transparent PNG from a browser too. An image copied before the shared clipboard was on is not sent.
- [ ] An image of more than 10 MB (for example, a 4K screenshot with a photo) is not sent, text after it is.
- [ ] macOS: a screenshot (Cmd+Ctrl+Shift+4) goes to Windows and back.

## Checklist: macOS

The `RemoteDesk-macOS` build (Apple Silicon). First start: **System Settings → Privacy & Security → Open Anyway**.

- [ ] The "macOS permissions" card shows what is missing, the buttons open the right sections.
- [ ] After the permissions were given and the app restarted, the card is gone and control is offered.
- [ ] Without the Accessibility permission the student can allow only viewing.
- [ ] Mouse, dragging, double click, scrolling, typing.
- [ ] The teacher on Windows, the student on a Mac: Ctrl+C copies (Ctrl ↔ Cmd are swapped).
- [ ] The teacher on a Mac, the student on Windows: Cmd+C copies, keys are not stuck after Cmd.
