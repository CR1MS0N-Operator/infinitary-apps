Adds the optional `cap` field to each model row of `inf:models:slots`, how many crewmate turns that offering runs at once; absent means uncapped, which is how every install reads it today.
Adds the request `inf:models:cap:set`, which sets or, with null, clears one offering's cap.
A view without the change ignores the field and never sends the request, so the crew runs every model uncapped there.
