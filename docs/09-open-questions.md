# 09. Open questions

The answers to these questions are needed **before the implementation** of the related phases.
When a question is answered, the decision moves to the right document (or an ADR) and is marked ✅ here.

---

# Round 14: choice of the mode ✅

1. ✅ **One installer and one app** for the student and the teacher, as before. There is no "Student / Teacher" switch at the
   top of the window any more: a student does not choose a role.
2. ✅ **Where the teacher mode is turned on**: the "I am a teacher" button at the bottom of "Connection settings".
3. ✅ **When it turns on**: only after a name and a key have been entered. The server checks the key.
4. ✅ **Going back**: the "Back to student mode" button in the same place; the key stays on the computer.

---

# Round 13: before phase 9 ✅

1. ✅ **Resuming files**: after a short loss of the connection the session recovers on its own (ICE restart, no new
   consent), and the transfer goes on where it stopped. After the session is closed, unfinished files are deleted, as now.
2. ✅ **Waiting for the recovery**: 2 minutes. Meanwhile the student sees "Restoring the connection" and can disconnect with
   the button or the hotkey; the teacher's input does not get through until the recovery.
3. ✅ **Connection statistics**: a quality mark for the teacher (good, fair, poor), details on a click: delay, losses,
   bitrate, FPS, resolution, direct connection or TURN.
4. ✅ **Adaptive quality**: automatic by default (first the FPS goes down, not the resolution: text stays sharp); the teacher
   can choose "sharpness" or "smoothness".
5. ✅ **Images in the clipboard**: in both directions, when both have the shared clipboard on, with a size limit.
6. ✅ **Pointer**: a laser dot and fading strokes in a transparent window over the student's screen; clicks pass through it.
   Only when control is allowed.
7. ✅ **PRs**: phase 9 is split into several PRs: statistics and quality; session recovery and resuming; images in the
   clipboard; pointer. The rule "one phase, one PR" does not apply to phase 9.

---

# Round 12: during phase 8 ✅

1. ✅ **Order**: the owner decided to build the service at once, without waiting for the check of 0.1.0 in a virtual machine
   (2026-12-20). 0.1.0 and the service are checked together, with the
   [checklist](10-manual-testing.md#checklist-remotedesk-service).
2. ✅ **Protection from a harmful program**: the risk is accepted. The student's app gives the commands to the service, and a
   program with the student's rights can get into the app and answer "Yes" in a UAC prompt itself. A confirmation in a
   separate window of the service (which a harmful program cannot press) was rejected. The risk is named in the
   installation window of the service and in [security](06-security-and-privacy.md); the advice to the student is to remove
   the service when it is not needed.
3. ✅ **Findings of the security review of the service** (2026-12-20): fix all of them in the PR of phase 8, including the
   hardening (checking the client by its token, the rights to the folders in Program Files, reduced rights and a job
   object for the helper).
4. ✅ **Hotkey in a UAC prompt**: the global hotkey of the app does not work on the secure desktop, so the helper of the
   service catches it and tells the app, which ends the session. No text over the prompt is needed.
5. ✅ **Text of the consent**: say directly that answering UAC prompts gives the teacher administrator rights on this
   computer.

Consequences of these decisions (settled during the implementation):

- The service accepts only `RemoteDesk.exe` from its own folder in Program Files and only from the session of the person at
  the computer. The service itself can be installed only from Program Files.
- While the service is connected, all input of the teacher goes through it. An administrator window is then no obstacle,
  and a UAC prompt comes in the ordinary video of the session.
- A UAC prompt is a foreground window of `consent.exe` from System32, started by SYSTEM. Otherwise the secure desktop
  counts as the student's screen: no input (except releasing what is held) and no pictures.

---

# Round 11: before phase 8 ✅

1. ✅ **Order**: first the check of 0.1.0 in a virtual machine ([short scenario](10-manual-testing.md)) and fixes, then the
   service. *Changed in round 12: the service at once.*
2. ✅ **What the service can do**: see a UAC prompt and answer it, work in administrator windows without restarting the app.
   The lock screen and Ctrl+Alt+Del are **not** part of the service.
3. ✅ **Consent**: together with "Allow control", no separate checkbox. The request to the student must say directly that the
   teacher will be able to answer Windows prompts for them. The consent is still given for every session.
4. ✅ **Installing the service**: with a button in the app and one UAC confirmation; it is removed in the same place. The
   ordinary installation does not install the service.

Open:

- It is better to apply to SignPath before the service: the rules of the foundation forbid features that get around the
  protection of the system, and the service may raise questions.

---

# Round 10: before phase 7 ✅

1. ✅ **Check of phase 6 in a virtual machine**: not done yet. We check with the installer of phase 7, together with the
   other checklists.
2. ✅ **Installation on Windows**: into Program Files, for all users. UAC at the installation and at every update.
3. ✅ **Updates**: with a button. Nothing is downloaded without a click, and updates are not offered during a session.
4. ✅ **First release**: 0.1.0 marked as a pre-release; publishing needs a separate confirmation. The owner of the repository
   applies to SignPath, [the text is ready](signpath-application.md).

Consequences of these decisions (settled during the implementation):

- The installer asks no questions and does not let the user choose a folder: only Program Files is protected from
  replaced files.
- If the UAC prompt is refused, the app keeps working and offers to try the update again.
- Removing the app keeps the settings, the ID and the address book.
- macOS: Apple Silicon only. There is no Intel build; we will add one if such a student appears.
- One version for the whole repository: `node scripts/version.mjs <x.y.z>`.

---

# Round 9: before phase 6 ✅

1. ✅ **Connecting after a restart with administrator rights**: with a new password and a new consent, no exceptions.
2. ✅ **How long the rights last**: until the student's app is closed. The student sees a mark about it.
3. ✅ **File manager with administrator rights**: allowed, and the request to the student says so directly.
4. ✅ **Check in a virtual machine**: the teacher does it when the PR is ready, and the PR waits for the result.

Consequences of these decisions (settled during the implementation):

- The rights are offered only if the student's account is an administrator. Otherwise Windows would ask for somebody
  else's password, and the app would start with the settings and the ID of another user.
- A restart keeps only known parameters: the debugging port and other switches are dropped.
- The teacher can only ask for the rights. The student confirms the UAC prompt.
- The student's ID stays in the teacher's form; only the password has to be entered.

---

# Round 8: before phase 5 ✅

1. ✅ **One-time password**: a new one for every session. It changes after it was used, after 3 mistakes and with a button.
   After a lost connection the student tells a new one.
2. ✅ **Students from the address book**: the password is always needed. The book only fills in the ID.
3. ✅ **The address book** is filled automatically after the first session; a student can also be added by hand.
4. ✅ **VPS and domain**: not yet. We prepare everything for the deployment and check TURN locally and in CI.

Consequences of these decisions (settled during the implementation):

- The password: 6 characters without similar ones (0/O, 1/I/L). It lives only in the memory of the student's app.
- The student sees the consent request **only after the right password**. There are 2 minutes to enter it.
- Attempts are counted per password, not per connection: reconnecting gives no new attempts.
- If a session did not get to the right password, the password stays the same.
- An import into the address book only adds new students and does not change existing entries.

---

# Round 7: before phase 4 ✅

1. ✅ **Clipboard**: text in both directions, only while the teacher controls. Either side can turn it off.
   Nothing is sent in the view-only mode.
2. ✅ **Files**: like an ordinary Total Commander, with two panels; the teacher chooses a folder on either computer.
   The student's whole disk is available.
3. ✅ **Consent**: no separate one; files are part of "Allow control", and the request says so directly.
   Single transfers are not confirmed.
4. ✅ **Actions**: browsing, copying in both directions, a new folder, renaming, replacing after the teacher confirms it,
   deletion **only to the recycle bin**.

Consequences of these decisions (settled during the implementation):

- Only the teacher starts transfers. The student does not see the teacher's files.
- Switching to viewing and the end of the session stop transfers at once, and unfinished files are deleted.
- The student sees a log of what was done in the file manager, also after the session. What the teacher does with files
  using the mouse and keyboard is not in it.
- Links (symlink, junction) are not copied, network paths `\\server\…` are not available on Windows.
- Text copied before the sync was turned on and text marked by a password manager are not sent.

---

# Round 6: before phase 3 ✅

1. ✅ **Which monitors the teacher sees**: the student marks them in the request window; the main one is marked by default.
   With one monitor there is no choice.
2. ✅ **Thumbnails**: taken when the teacher opens the list, not all the time.
3. ✅ **Frame**: stays on all monitors, bright on the one being viewed, dimmed on the others.

Consequences of these decisions (settled during the implementation):

- A monitor plugged in during a session is **not visible** to the teacher: the student did not allow it.
- If the monitor being viewed is unplugged, we show the main one if it is allowed, otherwise the first allowed one.
  If no allowed monitors are left, the session ends.

---

# Round 5: before phase 2 ✅

1. ✅ **Consent to control**: the student chooses in the request window: "Allow control", "View only" or "Decline".
2. ✅ **Mode at the start**: if control is allowed, the session starts with control. The teacher can switch to viewing.
3. ✅ **macOS**: input and the onboarding for the permissions are done in phase 2 together with Windows.
4. ✅ **Checking the input**: live, in a virtual machine with Windows; CI provides the build of the app.

---

# Round 4: before phase 1 ✅

1. ✅ **Device ID**: the device registry is planned for phase 5, but `hello` and `session.request` need an ID already now.
   **Decision:** a permanent ID, a device secret and SQLite are done at once, in phase 1.
2. ✅ **Teacher key**: checked on the server already in phase 1. Without `TEACHER_KEY` (16+ characters) the server does not start.
3. ✅ **Safety of the student**: the frame, the banner and the disconnect hotkey are in phase 5, but `CLAUDE.md` requires them
   in every session. **Decision:** all of it at once, in phase 1.

---

# Round 3: after phase 0 ✅

1. ✅ **Smart App Control**: stays on. The native part (Rust) is built and checked **in CI**
   (`windows-latest`, `macos-latest`). Locally the app works without the native module.
2. ✅ **No accounts**: access to the server with a teacher key, the address book is kept locally by the teacher ([ADR-0001](adr/0001-stack.md)).

---

# Round 2: before phase 0

1. ✅ **Administrator rights**: in stages. Stage 1 in the MVP, the SYSTEM service after the MVP ([ADR-0002](adr/0002-windows-elevation.md)).
2. ✅ **Signing**: no signature during development → SignPath Foundation. macOS is ad-hoc ([ADR-0003](adr/0003-code-signing.md)).
3. ✅ **No accounts**: a teacher key + a local address book (confirmed in round 3).
4. ✅ **UI kit**: Angular Material.
5. ✅ **Default language**: EN (+ RU, UK).
6. ✅ **Clipboard**: automatic sync with a switch in the toolbar.
7. ✅ **Toolchain**: pnpm (corepack) and Rust (rustup) are installed on the developer's machine.

---

# Round 1: ✅ answered

The decisions have been moved to [01](01-vision-and-scope.md), [02](02-architecture.md), [03](03-tech-stack.md),
[05](05-hosting-and-infra.md), [07](07-roadmap.md), [08](08-skills-and-agents.md) and [adr/](adr/).

## General / product

1. **How many students** do you work with (5? 30? 100+)? Is a "class" mode (a grid of previews) needed?
2. Do you connect **to one student at a time**, or are several sessions needed?
3. Is it **only for you**, or for other teachers in the future (several accounts, registration)?
4. Have you considered a **self-hosted RustDesk** instead of development? What matters more: a quick result or your own product/experience?
5. Name and branding of the app?

Answers:

1. From 5 to 100. A class mode is not needed, but students have to be remembered, so that they can be connected to by name or ID.
2. One student at a time. Several sessions are not needed.
3. Only for me for now.
4. Our own. The experience of RustDesk can be used, but not as a base.
5. RemoteDesk; let the design agent do the branding.

## Platforms

6. Which **OSes do the students** have: Windows / macOS / Linux, in what proportion?
7. Is **Linux** needed in the MVP? If so, is X11 enough or is Wayland needed (Ubuntu uses Wayland by default)?
8. Which OS do **you** (the teacher) use? Is Cmd ↔ Ctrl mapping needed?
9. Teacher client: a **desktop app** (captures all shortcuts) or a **browser** (nothing to install)?

Answers:

6. Windows 100%, macOS 10%, Linux 0%.
7. No.
8. macOS & Windows. Yes, it is needed. But I mostly use Windows.
9. A desktop app.

## Connecting and access

10. How to connect: **ID + one-time password** (like AnyDesk), an **invite link/code** from the teacher, a **permanent list of students**, or all of them?
11. Is **unattended access** needed (connecting without a confirmation when the student is away)? For teaching it usually is not.
12. Do students need to register (accounts), or are a device + a name enough?
13. Do windows **with administrator rights** have to be controlled on Windows (installers, UAC)? It makes things much harder (a SYSTEM service).

Answers:

10. ID + one-time password. The rest is not needed, but the IDs I have connected to have to be remembered.
11. Connecting only with a permission, and the student can always cut the connection.
12. A device + a name are enough.
13. Preferably yes, because the first thing we do is install programs: an IDE, Node.js and so on.

## Features

14. File transfer: maximum size? Are whole **folders** needed? Where to save them on the student's side?
15. **Clipboard**: in the MVP or later?
16. A pointer / drawing over the screen: needed?
17. Is an **"all monitors at once"** mode needed, or is switching enough?
18. Is a chat inside the session needed (since the sound is on another platform)?
19. Session recording: needed?

Answers:

14. There is no maximum size. Folders are needed, yes.
15. At once.
16. Not for now.
17. Switching is enough.
18. No.
19. No.

## Stack and infrastructure

20. Do you agree with the stack **Electron + TypeScript + React + Fastify + Postgres + coturn**? Any preferences (NestJS, Rust/Tauri, Go for the server)?
21. Is there already a **VPS / domain**? A preferred provider and region (where do the students live)?
22. Are you ready to pay for **Apple Developer ($99 a year)** and a **Windows signing certificate**? Without them there are warnings at the installation.
23. Managed TURN (we pay for traffic) or our own coturn?
24. A public (open source) or a private repository? License?

Answers:

20. Angular instead of React.
21. The students are all over the world, so it is not that important. I will buy a domain and a VPS a bit later or set it up on an existing one.
22. For Apple, no. For Microsoft let us do the signature with a certificate, but I do not want to pay for it either.
23. Our own.
24. Public. The MIT license.

## Process

25. How much time a week can you spend? Is there a deadline (for example, the start of a course)?
26. Which **skills/agents** from [08-skills-and-agents.md](08-skills-and-agents.md) do we create at once, and which later?
27. Language of the code/comments/commits: English? UI language: Russian / English / both?

Answers:

25. Not needed for now.
26. All at once.
27. The code is in English. UI languages: RU, EN (default), UA.
