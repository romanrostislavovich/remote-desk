# Installing RemoteDesk

English · [Русский](ru.md) · [Українська](uk.md)

RemoteDesk lets your teacher see your screen and help you during a lesson. Nobody can connect without you: each
time you tell the teacher a new password and press the “Allow” button yourself.

> **Never let in anyone you do not know.** A bank, a delivery service or “technical support” will not ask you to
> install this program. If that happens, it is fraud: close the program.

Download it only from the [releases page](https://github.com/romanrostislavovich/remote-desk/releases).

## Windows 10 and 11

1. Download `RemoteDesk-Setup-….exe` and open it.
2. The program is not signed yet, so Windows may show “Windows protected your PC”. Check that you downloaded it from
   the page above, press **More info**, then **Run anyway**.
3. Windows asks for a confirmation to install: press **Yes**. An administrator password may be needed.
4. RemoteDesk starts by itself.

**Windows says that Smart App Control blocked the program?** It does not run unsigned programs at all. Do not turn
this protection off: on many versions of Windows it can only be turned on again by reinstalling the system. Tell your
teacher.

## macOS (Apple Silicon: M1 and newer)

1. Download `RemoteDesk-…-arm64.dmg`, open it and drag RemoteDesk to **Applications**.
2. Open RemoteDesk. macOS refuses the first time. Go to **System Settings → Privacy & Security** and press
   **Open Anyway** at the bottom.
3. In RemoteDesk, the “macOS permissions” card shows what is missing:
   - **Screen Recording**: so that the teacher sees your screen;
   - **Accessibility**: so that the teacher can use the mouse and keyboard.
4. Restart RemoteDesk. After each update macOS asks for these permissions again.

## Before the lesson

1. Choose **Student**, open **Connection settings** and enter your name and the server address from your teacher.
2. Tell the teacher the **ID** and the **one-time password**.
3. Choose what to allow: only viewing, or control. Control also opens your files and the clipboard to the teacher.

While the teacher is connected, there is an amber frame around the screen. To stop at any moment, press
**Disconnect** on the amber banner or `Ctrl+Alt+Shift+Q` (the banner shows the exact keys).

## Updating and removing

RemoteDesk tells you about a new version. On Windows press **Update**; on macOS download the new file.

To remove it on Windows: **Settings → Apps → RemoteDesk → Uninstall**. On macOS move it to the Trash. Your settings
stay in `%APPDATA%\RemoteDesk` or `~/Library/Application Support/RemoteDesk`; delete that folder too if you do not
need them.
