# ADR-0002: Controlling administrator windows and UAC on Windows

- Status: accepted (2026-12-19), stage 1 and stage 2 are implemented (2026-12-20)

## Context

In the first lessons the teacher installs an IDE, Node.js and so on for the student. Installers need elevated rights.
Windows limits this as follows:
- **UIPI**: a process with a medium integrity level cannot send input to windows with a high one (run as administrator).
- **Secure Desktop**: the UAC prompt, the lock screen and Ctrl+Alt+Del are shown on a separate desktop (`Winlogon`).
  An ordinary process does not see it (a black frame) and cannot send input there.

## Options

| Option | Administrator windows | UAC prompt | Complexity | Risks |
|---------|-------------|------------|-----------|-------|
| A. Agent "as administrator" | ✅ | ❌ (the student presses "Yes") | Low | The student confirms UAC when the agent starts |
| B. `uiAccess=true` + installation into Program Files + signature | ✅ partly | ❌ | Medium | Needs a signed binary |
| C. LocalSystem service + helper in the user's session | ✅ | ✅ | High | A powerful privileged component, higher security requirements |
| D. Turn off the Secure Desktop for UAC (`PromptOnSecureDesktop=0`) | — | Visible, but the input is still blocked | Low | Lowers the protection of the student's machine. **We do not do it** |

## Decision

- **Stage 1 (MVP): option A.**
  - By default the agent starts without elevated rights.
  - A "Restart as administrator" button (for the student), and a request from the teacher:
    "Ask the student to restart the agent with administrator rights".
  - The agent detects the switch to the Secure Desktop (`OpenInputDesktop` → name ≠ `Default`) and sends the teacher a
    `system.obstacle` event. The teacher sees a placeholder "The student has a UAC prompt/lock screen, ask them to press Yes".
- **Stage 2: option C.**
  - `RemoteDesk Service` (Rust, LocalSystem), installed by the installer (optional, a checkbox).
  - The service starts a helper in the active session (`WTSGetActiveConsoleSessionId`, a copy of the SYSTEM token with this
    SessionId, `CreateProcessAsUser`). The helper can `SetThreadDesktop` to `Winlogon`.
  - On the Secure Desktop the helper captures the screen (GDI/DXGI) and sends JPEG frames with a low FPS through the agent
    over a data channel. Input goes through `SendInput` from the helper.
  - Ctrl+Alt+Del through `SendSAS` (the service + the `SoftwareSASGeneration` policy).
  - Agent ↔ service over a named pipe with an ACL (only processes of the current user/agent), the protocol is the same zod/JSON.
  - The service **does nothing without an active session** approved by the student.

### Refinement of stage 2 (2026-12-20)

The service shows the UAC prompt and passes input to it and to administrator windows. The lock screen and Ctrl+Alt+Del
(`SendSAS`) are excluded: the teacher does not need the student's sign-in screen. The service is installed and removed with
a button in the app, not with a checkbox of the installer. The consent is given together with control, and the text of the
request directly names answering Windows prompts.

### How stage 2 works (2026-12-20)

- `native/service` (Rust) is one program, `remote-desk-service.exe` in `resources\service`:
  `install`/`uninstall` (started by the app through UAC), `service` (started by Windows), `helper`.
- `install` works only from Program Files, and only if the programs and all folders up to Program Files can be changed by
  nobody but SYSTEM, TrustedInstaller and administrators (direct members of the group). Windows starts the program of the
  service as SYSTEM: whoever could replace it or put a DLL next to it would get these rights. The service also checks this
  at every start. It starts automatically and restarts after a failure.
- The service waits on `\\.\pipe\RemoteDeskService`: a single instance (`FILE_FLAG_FIRST_PIPE_INSTANCE`), no remote clients,
  signed-in users may connect. Every connection is checked: its session is the session of the person at the computer; the
  client process (kept open during the whole check) runs under their account in this session and is `RemoteDesk.exe` from
  the same folder. Otherwise the connection is closed.
- After `ready` the app checks on its side that the service is running: while it is, the pipe belongs only to it. A request
  with the `SECURITY_IDENTIFICATION` level cannot be sent from Node.js; this is a residual risk.
- For an accepted connection the service starts a helper as SYSTEM in the student's session, but without privileges
  (`DISABLE_MAX_PRIVILEGE`) and in a job object (it ends with it and cannot start programs), and only passes bytes between
  it and the app. The helper lives while the connection is open; when it closes, the helper releases the pressed keys and
  exits.
- The app connects only if the consent request shown to the student had the line about Windows prompts (`windowsPrompts` in
  the answer of the window), and not just because the service is running now.
- The app connects only if the student has pressed "Allow control" and the service is running, and disconnects at the end
  of the session. While the helper is ready, all input goes through it (SYSTEM gets around UIPI), and an administrator
  window is not an obstacle.
- The helper recognizes a UAC prompt by the foreground window: it must belong to `consent.exe` from System32, started by
  SYSTEM in the student's session (a user cannot start it as SYSTEM). This is checked before every input command and every
  picture. The lock screen and Ctrl+Alt+Del are a secure desktop too, but there the helper gives no input (it only releases
  what the teacher holds, without moving the mouse) and takes no pictures: it is the student's screen. If the helper could
  not switch to the current desktop, it gives no input.
- The global hotkey of the app does not work on the secure desktop. There the helper catches it (Ctrl+Alt+Shift and Q, X or
  F12) and tells the app, which ends the session.
- In a UAC prompt the helper captures the shown monitor with GDI (up to 5 times a second, only changed frames). The
  student's app draws the pictures on a canvas and sends its track instead of the screen capture: the teacher has the same
  video and the same input, and `system.obstacle` comes with `assisted: true`.
- The installer stops the service before an update and starts it afterwards if it was running; removing the app removes the
  service too.
- The security review was done on 2026-12-20, all findings are fixed ([round 12](../09-open-questions.md)).
- **Accepted risk**: a program with the student's rights can get into the app and answer "Yes" in a UAC prompt through the
  service. The answer "Yes" itself makes the teacher an administrator of the computer; the consent request says so directly.
  A confirmation in a separate window of the service was rejected ([round 12](../09-open-questions.md)); the risk is named in
  the installation window of the service, and students are advised to remove it when it is not needed.

## Consequences

- Stage 1 covers ~90% of the "install an IDE" scenario, at the price of one click by the student for every UAC prompt.
- Stage 2 is the hardest part of the project. It has to be checked thoroughly by the `security-reviewer` agent and tested on clean VMs.
