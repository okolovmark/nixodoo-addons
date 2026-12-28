* Auto-scheduling does not level the load: two tasks of one person can land
  on the same days.
* Auto-scheduling looks at the time off known when a task moves: a leave
  approved later moves the task at the next change of it or of the tasks it
  depends on.
* The Excel import moves no task to another project, sets no dependencies
  and deletes no task.
* Each project keeps a single baseline; saving a new one deletes the
  previous one, so there is no baseline history.
* The Gantt attribute columns cannot be sorted.
* The module ships no translations yet: it has no ``i18n`` folder, so its
  own texts and messages are not translated into the user's language.
