* The path of a pull request link is stored as written. Two spellings of one
  pull request (``Owner/Repo`` and ``owner/repo``, ``http`` and ``https``,
  with and without ``/-/``) are two records.
* Nothing reads a pull request from its host: **State**, **Merge Date** and
  **Deploy Date** are set by hand or over RPC.
* A module that a pull request of the task brings into the code base is
  added to the task only once it is installed in the database.
* Deleting a module from the module list, which Odoo refuses for a module
  installed or about to be, takes it off every task that held it.
* The three stage rules are checked on the tasks of a write that names
  their stage or their project, but for a sub-task given a parent
  with the project and the stage that follow from it. A stage recomputed
  for another reason is not checked, as for a sub-task whose parent changes
  project or that gets another parent.
* A module that writes a task's new project on its own, before the other
  values of the same write, runs the rules before the Resolution, the task
  type, the estimate and the Actual Hours of that write arrive. Setting them
  in an earlier write avoids it.
* No rule is run when a stage gets marked or a project gets flagged, nor on
  the next occurrence of a recurring task, so a task can sit in a marked
  stage without what the stage requires: a Resolution, a pull request, a
  task type, an estimate or Actual Hours. Such a task cannot be duplicated,
  and it stops the duplication of its project, until it gets it.
* A duplicated project copies its closed tasks with their Actual Hours, and
  each copy gets the time of the copy as its last stage update: the copies
  count again in ``get_estimate_coefficient``, as the most recently closed
  tasks of their assignees, while they are among the newest 30.
* The next occurrence of a recurring task is exempt from the rules by a
  key in the context of its creation: a task that an automation of an
  administrator, run on creation, creates inside that creation is exempt
  too.
* A checklist item is not converted into a sub-task while the first unfolded
  stage of its AI-driven project is marked for a stage rule: the sub-task
  enters that stage without a Resolution, a task type, an estimate or
  Actual Hours. The item stays. An item of a template converts.
* The right to convert a checklist item reads the access of tasks, not a
  check another module makes in its own create of a task, such as one on
  the assignees, nor a rule on what is written after Odoo checks the
  create: these refuse the conversion only after the click, the *Convert to
  Sub-task* button showing.
* The priority star is hidden on the views the description lists. The
  portal keeps it: the project sharing views, the task list and the task
  page.
* The task list of a flagged project drops its *Priority* column only when
  opened from the project, which tells it the project is flagged. Reloaded
  from its address, reached back from an embedded action or opened from a
  milestone, it shows the column with the stars hidden, as core shows its
  *Milestone* column there. A task opened from that list passes the flag
  on, whatever its own project: the *Sub-tasks*, *Dependent Tasks*, *Tasks in
  Recurrence* and parent task it opens have no *Priority* column, tasks of
  other projects included. The same task opened from another list passes
  nothing.
* Leaving template status is not a change of stage: a task template undone,
  and the tasks of a project template turned back into a project, keep
  their stage unchecked by the rules.
* A sub-task that sits in a marked stage without what the stage requires
  stops a project template being made from its project, as it stops the
  duplication of the project: core creates its copy in that project first.
* The sizes stored by an earlier 20.0 version of the module stay as they
  are until the hours of their task change: this branch has no migration
  that recomputes them.
* An update from an earlier 20.0 version converts no data but the test case
  states: the former checklist items stay in a table nothing reads, and the
  Html questions and answers are deleted (see *Installation*).
* Question rows have no chatter: a change of status or answer leaves no
  trace but **Answered by** and **Answered on**.
* Session rows have no chatter either: a session that writes its row again
  replaces its date, and its outcome when it sends one; the former values
  are not kept.
* Two first creates of the same task and session in concurrent transactions
  both find no row: the later one fails on the unique constraint, and
  nothing retries it.
* A note whose category is in bold inside a heading or a list, or coloured,
  gets no category: only one opening ``<p>`` or ``<span>`` may come before
  the bold, and nothing between the bold and the category.
* The eight categories and their spelling are fixed in the module:
  ``Bugfix`` or ``Deployment`` in bold is no category. A change of them
  gives existing notes a category only where a migration recomputes it.
* A note that code logs with a change of tracked fields
  (``_track_set_log_message``) is part of the tracking message of the
  change: it gets no category and is not in **Task Notes**.
* The fill of the stage log reads a stage from its name in the text of the
  tracking message. A name another stage of the database has too is the
  stage the task is in, else the first stage of its project with that name;
  a name that several other stages have, or none, gives a row with the name
  and without a stage. A stage named ``None`` reads as no stage: it is how
  Odoo 20 writes an empty value.
* The fill tells a changed stage from the stage of creation by the 2 seconds
  between the creation of the task and its last stage update. The creation
  date is the start of the transaction, so a task created 2 seconds or more
  into a long transaction gets its row *From the last stage update*, without
  a user, though its stage never changed.
* Of the stage changes the chatter did not track before the log existed, the
  filled past holds at most the stage the task is in, at its last stage
  update. A task whose stage changed since the log began does not get that
  stage: its last stage update is that of the later change.
* A row of the stage log is written when the change of stage is flushed to
  the database. Several changes of a task's stage within one flush are one
  row, from the stored stage to the last one, and a change undone within one
  flush leaves none.
* A stage written by raw SQL is not logged.
* The user of a row is the one the update leaves on the task as its last
  writer. When the last writer does not change, that is the user of the
  environment that flushes the change: the acting user in an ordinary
  request, also under ``sudo()``.
* The stage name of a row is the source-language name (``en_US``) of the
  stage when the row was written. A row *From the chatter* has the name the
  chatter tracked, in the language of the user who changed the stage.
* A link to another record's image or file on a host or port other than
  that of the task's base url stays as it is: a copy of the text still links
  the source record's attachment, and the link breaks when that record is
  deleted.
* An image in another attribute (a ``poster``, a ``data-*`` other than the
  original of an edited image) or in an HTML comment is not read and stays
  as it is, inline or linked. Neither is a ``<style>`` element,
  which the sanitizer drops.
* A file link is copied only where a new record, or a row moved to another
  task, copies images: a write that pastes one leaves it pointing at the
  other record.
* A link is copied in the forms ``/web/image/<id>`` and ``/web/content/<id>``
  only: the other forms the brief reads, such as
  ``/web/content/ir.attachment/<id>/datas``, ``/web/content?id=<id>`` or a
  url with a backslash in its host or up to the id's end, stay as they are.
* A large image that a copied text both shows and links as a file gives
  the new record two attachments: the image resized, the file as uploaded.
* An image taken out of a text stays an attachment of its record.
* The brief removes tokens from a url that stands as a word of a text or of
  code on a best-effort basis: a url split by markup (bold, a line break),
  or holding a brace, ``<`` or ``>``, or a bracket or a quote in its query,
  may keep its token. A token written loose, outside a url, stays as
  written.
* The text's own ``<scheme:...>`` in the middle of a line is written as
  typed, which a renderer reads as an autolink: only at the start of a line
  is it escaped.
* A link right after a url of the text is set apart from it where the link
  opens an inline element, not where text of that element comes before the
  link: a renderer may then read the url on into the link's markup.
* A link with a text of its own inside another link's text is written as a
  link, and a renderer shows the outer one as text: CommonMark lets no link
  stand in another's text.
* A text that names attachments only by urls whose backslash is a
  character reference (``&#92;web``) gets pointers without the
  attachments' names, an element's own title or alt text at most: the brief
  looks the names up only for a text that holds ``/web`` or ``\web``.
* A few table shapes come out otherwise than a browser shows them: a
  browser ends what holds a part of the table there, the brief does not.

  * A row inside a row: the cells after it stay in the outer row.
  * A cell or a caption inside a cell, or a cell inside a caption: it is
    part of their text.
  * Text after a row inside a cell stays in the cell.
  * A table inside a list item or a quote that stands loose in another
    table ends that table, but the item or the quote, which a browser
    closes there, keeps the rest of what it holds.
  * A rowspan over rows that stand right in the table runs on past an empty
    row group between them.
  * A cell inside a heading, preformatted text or code loose in the table:
    the words on both sides of it stay in one heading, code block or code
    span.
* The brief is computed on each read that names it, for each task of the
  read: a read of many tasks naming ``brief`` costs one brief per task.
* The brief holds the last 10 internal notes of the task; older ones are
  read from ``mail.message``.
* An Admin of a Public or Private project can move a task in with new
  assignees and move it out again; a module restricting assignee changes in
  Standard projects does not see that change.
* A task moved out of a Public or Private project is judged by the project
  it lands in, its assignees and UAT users too: one moved out with them
  cleared and moved back in has lost them without the role that changes
  them inside.
* Inside a Public or Private project only an Admin converts a checklist
  item that has an assignee into a sub-task: the sub-task is created with
  the item's assignee.
* The checklist items of the next occurrence of a recurring task in a
  Private project keep their assignee and reviewer even when these are no
  longer members of it. An item whose assignee and reviewer have both left
  can be changed by neither, and comes back on every occurrence.
* The quick-create card, the kanban cards and the lists of tasks keep the
  Assignees editable and offer non-members of a Private project: the save
  refuses what the task form does not offer.
* Uninstalling the module drops the Access modes and the members: every
  project is left to its Visibility again.
