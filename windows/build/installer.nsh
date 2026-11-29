; Let phones reach this PC, and let it hear TVs on the Wi-Fi, without a firewall prompt.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Driftcast Receiver"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Driftcast"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="Driftcast" dir=in action=allow program="$INSTDIR\Driftcast.exe" enable=yes profile=any'
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Driftcast"'
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Driftcast Receiver"'
!macroend
