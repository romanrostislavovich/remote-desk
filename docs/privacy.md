# Privacy policy

RemoteDesk has no analytics, advertising or accounts. It connects to other systems only for the following.

| What                                   | Where it goes                                                                                                                                                   | When                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Screen, input, files, clipboard        | Directly to the other participant, encrypted (WebRTC). If a direct connection is impossible, through the relay of the server, which cannot read them            | Only in a session that the student has allowed    |
| Device ID, its secret, IP address      | The server whose address you have entered. It keeps the ID, a hash of the secret and the time of the last connection; the address is used to limit the attempts | While the app is open                             |
| The teacher's name and key             | The same server, which passes the name on to the student. They are not stored there                                                                              | While the app is open in the teacher mode         |
| Request for the list of versions, IP   | GitHub ([its privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement))                                           | After the start and every 4 hours; on an update   |

The server also logs the operating system and the app version of both sides and why a session ended, to find the causes
of failures; the log has no names and no Device IDs.

The one-time password never goes to the server. The teacher's address book stays on the teacher's computer.

The server is run by your teacher or by whoever gave you its address. The authors of RemoteDesk receive no data from it.
Uninstalling keeps the settings; [how to delete them](install/en.md#updating-and-removing).
