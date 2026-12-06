Adds optional `openFailed` and `deviceCodeOption` flags on `AuthNotice` so a browser sign-in step can report when the system opener failed without aborting the sign-in and point to headless device code login only when the flow offered it.
An older side ignores the optional fields and still displays the notice and its sign-in address.
