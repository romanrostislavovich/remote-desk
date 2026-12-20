---
name: file-transfer-test
description: Use to verify RemoteDesk file and folder transfer, including edge cases and malicious paths, before merging transfer changes.
---

Automated (unit) — must exist in the file engine tests:

- path sanitization: `..`, `/abs`, `C:\x`, `\\server\share`, `CON`, `nul.txt`, trailing dots/spaces, symlinks.
- folders with nested dirs and empty dirs; unicode/emoji names; very long paths.

Manual / integration (record results):

- [ ] 0-byte file; 1 file > 4 GB; 10 000 small files folder (warning shown).
- [ ] Both directions (teacher→student, student→teacher).
- [ ] View-only mode: every request is refused. Receiver has insufficient disk space (rejected before start).
- [ ] Cancel mid-transfer from either side; partial files cleaned up.
- [ ] Connection drop mid-transfer — clear error, no corrupted "complete" file.
- [ ] sha256 mismatch is detected and reported.
- [ ] Transfer through TURN-only.
