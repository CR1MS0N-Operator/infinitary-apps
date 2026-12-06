# A message takes a whole set of pictures

`inf:converse`'s `images`, `inf:cards:reply`'s `images`, a card button's `images` on `inf:cards:act` and `inf:cards:note-done`, and `inf:task:steer`'s `images` may hold more than four pictures, up to 25 MB together and each still 5 MB at most (`MESSAGE_PICTURES_MAX_BYTES`, `src/shared/pictureSets.ts`).
The first four ride with the words; a crewmate gets the rest as copies in its task's hand-over folder, each named by its path.
An older home refuses a request with more than four pictures, so a view hands more than four only while its home's welcome lists this change (the view's `thisMac.pictureSets`), and keeps four otherwise.
A view sends such a request longer than a frame to such a home as several: a `stage` frame per long string naming the request's id, then the request marked `staged` naming each by key (`docs/connection.md`, "A request longer than a frame"); the home puts them back before reading it.
A view refuses a request whose frame would pass the limit to a home that does not list the change, before sending anything.
The phone offers the larger set the same way, only while its home's welcome lists this change (`docs/ios.md`, "Talk and tasks").
