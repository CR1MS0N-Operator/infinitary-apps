A Linux package worker that can run an AppImage on trial says `canKeepCopy: true` beside `systemPackage` in its hello.
A Linux worker running the AppImage kept for its home says `keepsOwnCopy: true`, which the home includes in its Devices list.
An older home ignores these hello fields and retains its package routes; a view without the change gets the device list without `keepsOwnCopy`.
The home can read `inf:package:copy-check` with no arguments before it saves the worker's turns.
A false answer sends an explicit update to its package route; if the probe fails after this check, the current kept-copy attempt fails without opening a password prompt.
