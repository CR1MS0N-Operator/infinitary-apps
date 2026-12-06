`inf:work:report`'s `declared` carries `waitsOn`, the keys of the tasks a crewmate's report says its task waits on, which the home resolves and records as waits.
A home without this change drops the field and would take the report with no wait recorded, so a computer that runs work refuses such a report in words before sending anything.
