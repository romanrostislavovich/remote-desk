# ADR-0003: Code signing and distribution

- Status: accepted (2026-12-19)

## Context

- We do not want to pay for Apple Developer or for a Microsoft certificate.
- Without a signature Windows shows the SmartScreen message "Windows protected your PC", and antivirus programs react to
  remote control software more often.
- The project is public under the MIT license, that is, OSS.

## Options for Windows (free)

| Option | How it works | Limits |
|---------|--------------|-------------|
| **SignPath Foundation** (recommended) | Free signing for OSS projects. The build runs in GitHub Actions, SignPath signs it, the certificate is issued to SignPath Foundation | Needs an application and an approval. Only what CI has built from a public repository can be signed. The project first needs some "history". Check the terms when applying |
| Microsoft Store (a free account for individual developers) | The Store signs the MSIX package | MSIX + a Windows service (stage 2) is limited and hard. Remote control may need a review. A fallback |
| Self-signed certificate | We sign it ourselves | **Does not remove SmartScreen**: the certificate would have to be trusted on every student's machine. Not suitable |
| No signature | — | The student presses "More info → Run anyway". Suitable **during development** |

Note: even with an OV signature SmartScreen may warn until the publisher has built up a "reputation".

### Smart App Control (found in phase 0, 2026-12-19)

On Windows 11 with **Smart App Control (SAC)** on, unsigned programs and DLLs are **blocked with no "Run anyway"**. SAC is
turned on at clean installations of Windows 11; on some machines it is off or in the evaluation mode. Consequences:
- **For students**: on a machine with SAC on, an unsigned RemoteDesk does not start at all.
  The signature (SignPath) is needed already for the first real lesson, not "some day".
- **For development**: on the developer's machine SAC blocks Rust build scripts (`os error 4551`) and a freshly built
  `.node` module. The native part is built and tested in CI, and locally only after the decision from
  [09-open-questions.md](../09-open-questions.md) (round 3).

## Options for macOS (without the $99)

- An ad-hoc signature (electron-builder makes it automatically on Apple Silicon).
- The student allows the app once: System Settings → Privacy & Security → "Open Anyway".
- **The Screen Recording/Accessibility permissions are reset with every update** (the signature changes), so after an update they have to be given again.
- No auto-update: the app only tells about a new version.

## Decision

1. No signature during development.
2. Apply to **SignPath Foundation** when there is a first working release (MVP), and set up signing in GitHub Actions.
3. macOS: ad-hoc and detailed instructions for students with screenshots in 3 languages.
   The text of the application and the next steps: [signpath-application.md](../signpath-application.md).
4. If SignPath refuses, consider the Microsoft Store or come back to the question of a paid certificate / Azure Artifact Signing.
