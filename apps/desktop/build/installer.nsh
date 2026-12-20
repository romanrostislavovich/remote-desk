; The RemoteDesk service runs resources\service\remote-desk-service.exe (ADR-0002, stage 2).
; Windows does not let a running program be replaced or deleted.

!ifndef BUILD_UNINSTALLER
  ; Whether the update stopped the service: only then is it started again.
  Var serviceWasRunning
!endif

!macro customInit
  ; Before the old version is removed: stop the service, if it is installed and running.
  StrCpy $serviceWasRunning 0
  nsExec::Exec '"$SYSDIR\sc.exe" stop RemoteDeskService'
  Pop $0
  ${if} $0 == 0
    StrCpy $serviceWasRunning 1
    Sleep 3000
  ${endIf}
!macroend

!macro customInstall
  ; A service the student has stopped stays stopped.
  ${if} $serviceWasRunning == 1
    nsExec::Exec '"$SYSDIR\sc.exe" start RemoteDeskService'
    Pop $0
  ${endIf}
!macroend

!macro customUnInstall
  ; Removed with the app, but not by the update, which installs the new version over it.
  ${ifNot} ${isUpdated}
    nsExec::Exec '"$INSTDIR\resources\service\remote-desk-service.exe" uninstall'
    Pop $0
  ${endIf}
!macroend
