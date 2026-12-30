# Changelog

## Unreleased

## 0.3.1

- Windows: with two or more monitors the screen could not be shown when Windows falls back to its older way of capture;
  the session ended right after the consent. The monitor is now found there too, and never guessed.
- When a session does not start, the teacher sees the message next to the "Connect" button, with the reason and what to do.
- macOS: a session cannot be allowed until screen recording is turned on; the request says how to do it.
- The server logs the system, the app version and the reason of a failed screen capture.
- Works with the server and the apps of versions 0.2.0 and 0.3.0. To pass on the reason of a failure, the server and the
  student's app have to be updated too.

## 0.3.0

- Students no longer choose a role: the Student / Teacher switch at the top of the window is gone. The teacher turns
  on the teacher mode once in the connection settings ("I am a teacher") with a name and the teacher key, and can go
  back there. A computer that was in the teacher mode stays in it after the update.
- The connection settings open on their own after a wrong teacher key.
- Works with the server and the apps of version 0.2.0: the protocol has not changed.

## 0.2.0

- The RemoteDesk service on Windows, installed by the student with a button: the teacher can answer Windows
  prompts (UAC) and work in administrator windows without restarting the app. The consent request says so.
  While the service is installed, a harmful program on the student's computer could use it to get administrator
  rights without a prompt: remove it when it is not needed. The lock screen stays the student's own, and the
  disconnect hotkey works in Windows prompts too.
- Protocol version 7: the server and all apps have to be updated together.
- Connection statistics for the teacher: a quality mark in the toolbar; its menu shows the delay, the packet loss,
  the bitrate, the picture and whether the connection goes through the server. There the teacher also chooses the
  picture quality: automatic (fewer frames on a slow network, text stays sharp), sharpness or smoothness.
- A short loss of the network (up to 2 minutes, for example a change of Wi-Fi) no longer ends the session: both
  sides see that the connection is being restored, and a file transfer goes on where it stopped. The student
  can disconnect at any time, as always. The server keeps such a session for 2 minutes.
- The shared clipboard carries images too (up to 10 MB), for example screenshots of an error.
- A pointer for the teacher: a laser dot and strokes that fade away, shown over the student's screen without
  moving the student's mouse. Only while the teacher controls; Esc returns the mouse and the keyboard.
- File manager: after a deletion or a renaming the focus no longer jumps back to the other panel.

## 0.1.0

The first public version, for trying out.

- The teacher connects with the student's ID and a one-time password; the student allows every session.
- View the screen, switch between the monitors the student has chosen, use the mouse and keyboard.
- A file manager with two panels and a shared clipboard.
- Administrator rights on Windows, after the student has agreed, to help with installers.
- An address book with online status on the teacher's computer.
- English, Russian and Ukrainian.

You need your own server: see [infra/README.md](https://github.com/romanrostislavovich/remote-desk/blob/main/infra/README.md).
Server and apps must have the same protocol version (6).
