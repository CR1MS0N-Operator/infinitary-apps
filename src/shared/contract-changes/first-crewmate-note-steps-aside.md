# The first crewmate's task in the first-run record

The first-run record that `inf:app:first-run` and `inf:app:first-run:crew-word` answer adds one optional field: `firstCrewmateTaskId`, the first crewmate's task whose first on-stage card lets the first crewmate's note step aside.
The host clears `firstCrewmateTaskId` once that first on-stage arrival is decided, so a view reading the record sees the field go away.
A view from before ignores it, and the host takes the note down through the existing card stack snapshot.
