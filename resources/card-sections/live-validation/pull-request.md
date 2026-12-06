**{{title}}:** {{line}}{{^rows.length=0}}

| Scenario | Result | Evidence |
| --- | --- | --- |{{#rows}}
| {{action}}{{#supplementary}} (supplementary){{/supplementary}} | {{#result=Passed live}}✅{{/result=Passed live}}{{#result=Failed}}❌{{/result=Failed}}{{^result=Passed live}}{{^result=Failed}}⏸{{/result=Failed}}{{/result=Passed live}} {{result}} | {{reason}} |{{/rows}}{{/rows.length=0}}
