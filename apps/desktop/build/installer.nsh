; The RemoteDesk service runs resources\service\remote-desk-service.exe (ADR-0002, stage 2).
; Windows does not let a running program be replaced or deleted.

!macro customInit
  ; Before the old version is removed: stop the service, if it is installed and running.
  nsExec::Exec '"$SYSDIR\sc.exe" stop RemoteDeskService'
  Pop $0
  ${if} $0 == 0
    Sleep 3000
  ${endIf}
!macroend

!macro customInstall
  ; Starts it again after an update; does nothing if it is not installed.
  nsExec::Exec '"$SYSDIR\sc.exe" start RemoteDeskService'
  Pop $0
!macroend

!macro customUnInstall
  ; Removed with the app, but not by the update, which installs the new version over it.
  ${ifNot} ${isUpdated}
    nsExec::Exec '"$INSTDIR\resources\service\remote-desk-service.exe" uninstall'
    Pop $0
  ${endIf}
!macroend
