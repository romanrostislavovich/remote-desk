---
name: elevation-test
description: Use to verify RemoteDesk behaviour with administrator windows and UAC on Windows (elevation phase 1 and phase 2) on a clean VM.
---

Environment: clean Windows 11 VM (and Windows 10 if possible), standard user with admin rights, UAC default.

Phase 1 (agent elevated). The full checklist is in `docs/10-manual-testing.md`; the short version:

- [ ] Without elevation: clicking into an elevated window does nothing; teacher sees a hint to elevate.
- [ ] "Restart as administrator" → UAC prompt on student → agent restarts, session needs a new password and consent.
- [ ] Install Node.js LTS and VS Code remotely; installer windows accept mouse and keyboard.
- [ ] UAC prompt appears → teacher sees the "student has a UAC prompt" placeholder (not a frozen frame).
- [ ] Disconnect hotkey works while an elevated window has focus.

Phase 2 (service): UAC prompt visible and clickable for the teacher; Ctrl+Alt+Del works; lock screen
visible; service does nothing without an approved session (verify by killing the agent).
