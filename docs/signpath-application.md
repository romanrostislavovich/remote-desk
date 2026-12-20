# Заявка в SignPath Foundation

Заявку подаёт владелец репозитория на [signpath.org/apply](https://signpath.org/apply) **после публикации первого
релиза**: условия требуют уже выпущенной программы. Условия: [signpath.org/terms](https://signpath.org/terms.html).

## До подачи

- [ ] Опубликован релиз 0.1.0 с установщиком.
- [ ] На GitHub включена двухфакторная аутентификация (обязательное условие; понадобится и для SignPath).
- [ ] У репозитория заполнено описание (About), например: `Remote control for programming lessons, with the
      student's consent for every session`.
- [x] Лицензия MIT, без закрытых компонентов.
- [x] [Политика подписи](code-signing-policy.md) и [политика приватности](privacy.md), ссылки на главной странице.
- [x] Есть удаление программы, все сборки делает GitHub Actions.

## Ответы для формы

- **Project name:** RemoteDesk
- **Repository:** https://github.com/romanrostislavovich/remote-desk
- **Download page:** https://github.com/romanrostislavovich/remote-desk/releases
- **License:** MIT
- **Build system:** GitHub Actions (`.github/workflows/release.yml`)
- **Description:**

  > RemoteDesk is an open-source remote control app for one-to-one programming lessons. The teacher sees the student's
  > screen and helps with the mouse, keyboard and files. It is made with Electron, Angular and Rust; the server is
  > self-hosted.

- **Why it is not a potentially unwanted program** (о программе удалённого управления спросят почти наверняка):

  > There is no unattended access and no hidden mode. Every session needs a new one-time password that the student reads
  > out and a click on "Allow". A frame around the screen and a banner with a Disconnect button are visible until the
  > end and cannot be turned off. The app has no analytics. Administrator rights need the UAC prompt to be confirmed by
  > the student.

## После одобрения

1. Подключить SignPath к репозиторию, добавить токен в секреты GitHub.
2. В `release.yml` между сборкой и черновиком подписывать `RemoteDesk.exe`, `remote-desk-native.node`, деинсталлятор и
   установщик; после подписи пересчитать `latest.yml` (SHA-512) и `.blockmap`.
3. Указать издателя в `electron-builder.yml` (`win.signtoolOptions.publisherName: SignPath Foundation`): тогда
   приложение примет обновление только с этой подписью.
4. Убрать предупреждения об отсутствии подписи из `docs/install/`, `docs/release-footer.md` и политики подписи.
