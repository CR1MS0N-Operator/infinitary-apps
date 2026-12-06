`inf:work:tasks`'s `input` carries `side_effect`: true lists only side-effect tasks, and false leaves them out.
A home without this change drops it and would list every task, so a computer that runs work refuses such a query in words before sending it.
