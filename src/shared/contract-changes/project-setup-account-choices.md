Adds an optional second argument to `inf:repos:setup` naming limited accounts to allow on a newly created project, and an optional `accountAccessFailed` result listing choices that could not be confirmed.
Adds `inf:sign-ins:allow-new-project`, an order that appends only the new project on the computer holding the account, and the optional `allowNewProject` capability in `inf:devices:sign-ins`.
An older view sends no choices, and an older computer that runs work is never sent the order.
Adds an optional `askUseOn` fact to a successful new-account `inf:devices:sign-in` event; an older view that does not show the ask leaves the account on All projects.
