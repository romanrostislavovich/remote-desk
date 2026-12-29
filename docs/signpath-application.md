# Application to SignPath Foundation

The owner of the repository applies at [signpath.org/apply](https://signpath.org/apply) **after the first release has been
published**: the terms require a program that is already released. Terms: [signpath.org/terms](https://signpath.org/terms.html).

## Before applying

- [x] Release 0.1.0 with an installer is published.
- [ ] Two-factor authentication is on for GitHub (a mandatory condition; SignPath will need it too).
- [ ] The repository has a description (About), for example: `Remote control for programming lessons, with the
      student's consent for every session`.
- [x] The MIT license, no closed components.
- [x] [Code signing policy](code-signing-policy.md) and [privacy policy](privacy.md), links on the main page.
- [x] The program can be removed, GitHub Actions makes all builds.

## Answers for the form

- **Project name:** RemoteDesk
- **Repository:** https://github.com/romanrostislavovich/remote-desk
- **Download page:** https://github.com/romanrostislavovich/remote-desk/releases
- **License:** MIT
- **Build system:** GitHub Actions (`.github/workflows/release.yml`)
- **Description:**

  > RemoteDesk is an open-source remote control app for one-to-one programming lessons. The teacher sees the student's
  > screen and helps with the mouse, keyboard and files. It is made with Electron, Angular and Rust; the server is
  > self-hosted.

- **Why it is not a potentially unwanted program** (they will almost certainly ask this about a remote control program):

  > There is no unattended access and no hidden mode. Every session needs a new one-time password that the student reads
  > out and a click on "Allow". A frame around the screen and a banner with a Disconnect button are visible until the
  > end and cannot be turned off. The app has no analytics. Administrator rights need the UAC prompt to be confirmed by
  > the student.

## After the approval

1. Connect SignPath to the repository, add the token to the GitHub secrets.
2. In `release.yml`, between the build and the draft, sign `RemoteDesk.exe`, `remote-desk-native.node`, the uninstaller and
   the installer; after signing, compute `latest.yml` (SHA-512) and `.blockmap` again.
3. Name the publisher in `electron-builder.yml` (`win.signtoolOptions.publisherName: SignPath Foundation`): the app will
   then accept an update only with this signature.
4. Remove the warnings about the missing signature from `docs/install/`, `docs/release-footer.md` and the signing policy.
