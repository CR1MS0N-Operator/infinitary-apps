The Rex mirror adds two requests, `inf:settings:rex-mirror:get` and `inf:settings:rex-mirror:set`, beside the other Settings requests.
`get` answers `{ enabled: boolean }` and `set` takes `{ enabled: boolean }`, closed to other fields.
An older side that does not have the change sends neither request, and the mirror keeps whatever the settings store holds, so nothing an older side sends changes it.
The change name is `rex-mirror-setting`.
