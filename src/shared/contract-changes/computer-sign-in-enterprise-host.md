Adds optional `enterpriseHost` to the `inf:sign-ins:start` order so a computer that runs work can sign in to GitHub Copilot Enterprise with the host the person entered.
A computer without the change is never sent `enterpriseHost`: the home refuses in words before sending `inf:sign-ins:start`, asking to update Infinitary on that computer first.
A home without the change never sends `enterpriseHost`, so the computer signs in to github.com as before.
