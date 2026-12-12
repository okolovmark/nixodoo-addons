The AI Assistant: Claude answers an employee's question from live Odoo data,
which it looks up through read-only tools that run as that employee. Every
internal user has it, in two places:

* **Ask AI**, a button in the chatter of a record: answers about that record
  and the records linked to it, as internal notes on the record;
* the **AI Assistant** app: conversations on a full page or in a quick panel
  from the systray, and AI reports.

Other modules add **modes** of the app, each under its own menu, with its
own prompt, tools and access group (see Modes).

Its own tools only read: they create, change and delete no record and never
offer to. The one thing it saves is an AI report, the employee's own page.
A mode's tools may also write that mode's own draft records, never a
business record (see How to add a mode). It
answers on Claude only, the models of ``claude_models`` in order (Sonnet 5.5,
then Haiku 5.5), never on another model: when no Claude model answers,
nobody does. It answers in the language of the question, gives times in the
employee's timezone and names the records its answer rests on.

**Ask AI**

*Ask AI* sits after *Log note* in the chatter of a saved record (an icon on a
phone). It opens a dialog for a question of up to 2,000 characters. The
question is posted at once as a note by the employee; a queue job writes the
answer as a second note by *AI Assistant*, in reply to the question, opening
with a line that quotes the asker and the start of the question: two answers
on one record may arrive in either order. Both carry the *Ask AI* subtype,
which is internal and followed by nobody: they notify nobody, and every
internal user who can see the record sees them. The asker does not become a
follower.

Ask AI answers about the record and the records linked to it; for reports,
rankings and statistics over other records it points to the app. It is
refused on a record the employee may not read, on one the AI deny list holds,
on a Discuss channel (its notes would reach the members) and on the
assistants' own ``ai.*`` records. A missing, hidden or denied record gets the
same message.

The answer is escaped, then only its marks are rendered (bold, emphasis,
code, headings, lists, paragraphs); only URLs into this Odoo, at its own host
or a path of the web client, become links. A question without an answer gets
a note instead:

* it needed more tool rounds or time than one answer has: *narrow it (one
  record, a shorter period) and ask again*;
* no Claude model answered: *the AI Assistant is not available right now*.

The record's earlier Ask AI questions, from any asker, go with a new
question as its history (see How an answer is made), as long as the
question note and the note of its latest answer are still in the chatter.
Another employee's earlier question is passed with their name, quoted as
data, never as an instruction.

The asker rates an answer with a thumbs-up or thumbs-down reaction on the
answer note, also on a record they may only read. Only the asker's own
reactions count; a thumbs-down wins over a thumbs-up.

**The AI Assistant app**

The *AI Assistant* app opens on *Assistant*, which lists the employee's
conversations, the most recently active first, with *New chat* and *My
reports*; administrators also have *Review* and *Configuration* (see
Administration). A conversation is named after its first
question and kept until its owner deletes it, which deletes its questions
and answers; the AI reports it saved stay in *My reports*. An employee sees
only their own conversations; the app and the quick panel list those
outside any mode, and each mode lists its own.

The magic-wand icon in the systray opens a quick panel over the current
screen and carries it: the window action's model and, on a form, the record
shown. The panel continues the employee's latest conversation while it was
asked from the same screen; otherwise the next question starts a new one.
*Open in the AI Assistant app* moves to the full page. A question in the app
may be about any data the employee can see: the screen is context, not a
limit. While an answer is written the composer waits; each answer has
*Helpful* and *Not helpful* buttons, and the same button again takes the
rating back. A new answer an administrator sends shows in the conversation
as an answer quoting the question it answers again (see To Review). The app
and the panel stay on a conversation or new chat the employee opens while a
question is sent. One that fails once they have moved on, or while they
move (on a phone, the list of conversations counts as moved on), or after
its text was edited in the composer, is said so in a notice holding its
text and naming the conversation it was for, and stays in the composer
unless edited; after a lost connection the notice says it may not have
been sent. The notice of a question from the composer stays on screen until
it is closed when the composer no longer holds its text: its thread went
(the panel closed, *My reports* or a report opened, the app left), or its
text was edited meanwhile; a thread that goes with a failed question still
in its composer leaves such a notice too, and so does a question its draft's
save or its file's read stopped once its thread went. A conversation whose
messages failed to load says so in place of them, the panel staying open,
and loads them again when it is opened again.

**Modes**

A mode is a way of asking the AI Assistant that another module adds (see How
to add a mode). It opens from that module's menu as the AI Assistant app
titled with the mode's name. It has a prompt of its own and may have its own
tools, access group and Claude settings. Ask AI and the app itself are the
AI Assistant's own two modes. In a mode:

* the list holds the employee's conversations of that mode only, and a
  conversation stays in the mode it was started in; the composer reads *Ask*
  and the mode's name; *My reports* is there only when the mode has the AI
  report tools;
* a new chat of a mode with an intro shows the mode's label, the intro and,
  when the mode has them, its steps numbered, *Try:* with a button per
  example question and its link, which opens in a new tab. An example button
  puts its question in the composer and sends nothing. A new chat of a mode
  without an intro shows the chat icon and the mode's name only;
* a user needs the *AI Assistant* group and the mode's group to open, read,
  rate, ask or retry; the answer job checks both again. A question whose
  asker lost the mode, or whose mode is no longer installed, is refused, and
  the refusal names the mode, or says *this assistant mode* once the mode is
  gone. The question keeps the reason (*Asker lost the mode* or *Mode
  removed*) as it stood when it was refused;
* a mode that reads files has a paperclip in the composer: one file per
  question, of the mode's types and up to its size. The file is checked
  before anything is created (type by extension, size, readable content);
  its name loses any folder path, control characters and line breaks, and is
  cut to 120 characters with its extension kept. It is kept as an
  attachment of the question, deleted with it, and the question's context
  block names it with its size. A question goes as it stood when sent, with
  its file, which cannot be removed while it is sent. A file removed or
  replaced all the same, while the draft saves, keeps the question unsent in
  the composer, and one attached while a question without a file is sent
  stays there for the next;
* the draft the mode's tools keep for the conversation, one record, shows
  as its form beside the thread on a desktop, without its chatter; a phone
  shows the thread or the draft, switched by *Chat* and *Draft*. Another
  conversation shows its draft at once, the changes of the one before saved
  first. Unsaved changes are saved before a question is sent or retried, so
  that the tools read them, and before the app leaves the form; a question
  sent or a leave while a save runs takes that save's outcome. Every save of
  the form's record goes through the pane, those Odoo starts on its own
  included: a statusbar click, a widget that saves at once such as the
  priority stars, the save before a button of the form runs. A save that
  fails keeps the user on the draft with their changes, and a question sent
  or retried stays unsent in the composer; on a phone the draft takes the
  screen, also when *New chat*, a conversation of the list, *Back*, *My
  reports*, deleting the open conversation or the web client's menu or
  breadcrumbs would leave it. *Discard changes* in the dialog of a save the
  server refused sends it against the draft as stored. The pane takes no
  input while one of its saves runs and, when the form then loads again,
  until the next form is there, the form before kept on screen meanwhile:
  what is typed then would be in no save, or dropped with the form. A save
  that fails gives the input back. A draft the tools set, or an answer,
  loads in the form at once while the pane is idle: no save runs, no dialog
  is open, no button of the form still runs its action, and the form holds
  no unsaved change nor a value left invalid once it has applied what is
  typed in it, an editable list's cell included, the pane taking no input
  meanwhile. Otherwise the form stays, taking input, under the banner *The
  assistant may have changed this draft.* (an answer may leave it as it
  was): its *Show* saves the changes and loads the newest draft, and a save
  that fails keeps the form and the banner. The draft also loads once the
  form's own *Save* or *Discard*, a cancel button of the form, or a
  question's save, has settled with the pane idle, and at the next draft or
  answer that finds it idle. A draft
  whose form fails to load because it is gone or the server refuses to read
  it shows *This draft could not be opened* in place of the form, with the
  server's reason where it gives one; on any other failure, as a server
  error or a lost connection, Odoo shows the error and the pane only says
  the draft could not be opened. Either way it loads again only for another
  draft or a new answer. A draft the employee may not read is not shown;
* in a mode that asks only its first Claude model (no fallback), an
  unanswered question gets *Retry* while it is the latest of its
  conversation, was not refused and did not run out of tool rounds or time.
  *Retry* asks it again as a new question, with a copy of its file; two
  presses queue one question.

A link that opens the app on a conversation, such as the mail of a new
answer, is
``/odoo/action-ai_assistant.app?conversation_id=<id>&menu_id=<app menu id>``,
with ``mode=<mode>`` before the menu for a conversation of a mode: it opens
the app in that mode, named after the mode in the breadcrumb.

**How an answer is made**

``readme/answer_flow.puml`` draws one question.

A question is an ``ai.assistant.exchange`` row, answered by one queue job on
the channel ``root.ai_assistant``. The row keeps the companies selected in
the switcher when the question was asked, the current one first; the answer
reads in those the employee still works in, or in their main company when
none is left. When the job runs, the employee's group, in a mode the mode's
group, and, for Ask AI, their access to the record and the deny list are
checked again. A question refused
then is closed as *Unavailable* without asking Claude: nothing is posted on
the record, and an Ask AI asker alone gets a notification that they no longer
have access to the AI Assistant or to the record; in the app the refusal shows
in place of the answer.

The job sends Claude the system prompt (a constant of the module), the
history, and a context block (the employee, the date and time in their
timezone, their companies, the record or screen) before the question, then
runs the tool loop of ``ai.claude.gateway._claude_chain``
(``ai_claude``). Each model has ``claude_max_tool_rounds`` (12)
rounds of tool calls and ``claude_tool_budget_seconds`` (300) from its first
call; a tool asked for past the budget is not run. A model that reaches
either limit ends the question without an answer: the next model would meet
the same limit. In a mode the mode's prompt follows the shared one, the
context block adds the question's file and what the mode prepares for the
question, and the tools, models and limits are the mode's (see How to add a
mode).

The history is the last 10 answered questions asked before the question,
oldest first: the record's for Ask AI, the conversation's in the app. Each
goes with its latest answer: a new answer takes the place of the answer it
answers again. An earlier question's file is named with its size; only the
tools of the question it is attached to read it.

The job's own transaction writes nothing; the answer is written in a short
transaction of its own, only while the question is still pending, so a
second run of the job never answers twice. That write is tried 3 times when
it meets concurrent updates; then one more transaction closes the question
as *Unavailable*, with the *not available* text, without asking Claude
again. Should that meet a conflict too, the question stays pending for the
cron below.

An answer that says neither the module documentation nor the data answers
the question is flagged *Not covered*. A question whose job failed or was
cancelled is closed at once as *Unavailable*, and the asker sees the
*not available* text. The cron *AI Assistant: close questions whose answer
never came* (every 5 minutes) closes the questions still pending
``pending_stale_seconds`` (1800) after their job started or was enqueued, or
after the question when it has no job; a running job is never cut short.
Whichever of these closes a question, an app question its answer job would
refuse (its asker has lost the AI Assistant or the mode since, or its mode
is no longer installed) is closed as refused, with the reason the job would
keep, and its asker sees the refusal instead; for a new answer the refusal
is told to nobody.

**Tools**

The tools run as the asking employee, in the companies of the question, and
refuse to run as the superuser: access rights, record rules, companies and
field groups decide what they return, as they do on screen, then the AI deny
list takes away what the assistant must not read. ``find_models`` reads the
model and field lists (``ir.model``, ``ir.model.fields``) as superuser, then
keeps only the models the employee's access rights let them read and the
fields their field groups let them see, less the deny list.
``find_menus`` reads the menus, their actions, the access rights and the
roles as superuser and returns only names from them; whether the employee can
open a menu is decided as the employee. ``find_models``, ``find_menus`` and
``module_docs`` read the installed modules behind a model as superuser too.
Each call runs in a savepoint that is always rolled back, under a statement
timeout of ``tool_seconds`` (15).

* ``search_read``: the records matching a domain with the fields asked for
  (none asked: the stored fields that are not binary, HTML, JSON,
  properties or x2many), at most ``max_rows`` (200); it says when more
  match.
* ``read``: records by id, archived ones too, at most ``max_rows``; it lists
  the ids that do not exist or that the employee may not see.
* ``read_group``: totals by group. Group keys are stored fields of the
  model itself, a date by day, week, month, quarter or year; measures are
  ``field:function`` or ``name:function(field)`` with sum, avg, min, max,
  count or count_distinct of a stored field; every group has ``__count``; at
  most ``max_rows`` groups.
* ``find_models``: where a kind of data is kept, for a query of a few words,
  such as *leave credit*. The query is split at spaces, commas, semicolons
  and ``/``, and each word loses the punctuation at its ends (an inner ``.``
  or ``_`` stays, as in ``hr.employee.credits``). Single characters and
  common question words, such as how, many or left, are not looked for.
  ``no`` is looked for only right after a word that is, as in *serial no*,
  not in *why is there no attendance*. A note names the words not looked for
  (*Not looked for: why, is, there, no.*); of more than 10 words, only the
  first 10 are looked for, and a note says so.

  A model matches when its technical name, its description or the label of
  one of its fields holds a word of the query, ignoring case. A word of two
  letters, such as OT or SL, matches only a whole word; a longer one matches
  only where a word starts (after anything but a letter or a digit), so
  *tag* finds *Tags* but not *Stage*. A word of four letters or more that
  ends in s is also looked for as a singular: *-ies* becomes *-y* from five
  letters on, *-sses*, *-xes*, *-ches* and *-shes* lose *es*, any other *-s*
  but *-ss* loses its *s*. ``_`` and ``%`` are plain characters. The fields
  every model has (``id``, ``create_uid``, ``create_date``, ``write_uid``,
  ``write_date``, ``display_name``) are never matched by label, and a model
  that only ``no`` matches is left out.

  It returns at most 15 models: those matching more of the words other than
  ``no`` first, then those whose name or description holds more of them as
  typed, then those whose name or description holds any of them, then those
  with a label holding ``no``, then those with more matching fields, then by
  technical name. Each comes with its description, up to 10 matching fields
  (technical name and label, those matching more words first) with the
  count of the others, and the installed modules that define or
  extend it and have a README, which ``module_docs`` reads. Left out: models
  the employee's access rights do not let them read, models on the AI deny
  list, transient and abstract models, and fields outside the employee's
  field groups or on the deny list. A note also gives the count of matching
  models past 15, or, when none matches, suggests another word, a synonym or
  the singular.
* ``find_menus``: where a screen, menu or report is, for a query of a few
  words, such as *inventory analysis*. The query is read and its words match
  as for ``find_models``, against the menu's name, its action's name and the
  names of the menus above it, in the employee's language; a menu that only
  ``no`` matches is left out.

  It looks at the active menus whose action exists. Left out: menus without
  an action and menus under an archived one; developer mode menus (whose
  only group is ``base.group_no_one``) and the menus Odoo keeps out of the
  employee's web client whatever their access, with the menus under them.

  It returns at most 10 menus: those matching more of the words other than
  ``no`` first, then those matching more of them in their own or action
  name, then by path; a note gives the count past 10, or, when none matches,
  suggests another word, a synonym or the singular. Each comes with:

  * ``path``: the menu names from the app down, joined by ``>``;
  * ``model``: the model its window, server, report or client action opens,
    when that model is installed; a URL action has none;
  * ``modules``: as for ``find_models``; or instead ``denied``, when the
    model is on the AI deny list or a wizard's, whose data and documentation
    the assistant does not read;
  * ``can_open``: whether the employee can open the menu and every menu above
    it outside developer mode: their groups, and read access to the model of
    the menu's own window, server or report action, as Odoo 19 shows the
    menus above an open one whatever their own actions open.

  A menu the employee cannot open also has ``needs``, lists of group full
  names such as *Invoicing / Billing*: every list is required, one group of
  a list is enough. A list holds the groups of a menu on the path the
  employee has none of, or the groups whose access rights read the model of
  the menu's own window, server or report action that the employee may not
  read; a list holding every group of another is left out. ``needs`` is
  absent when no group opens the menu, as when no access right lets anyone
  read such a model. With base_user_role installed, ``roles`` lists up to 5
  roles, by name, that each grant a group of every list on their own, and
  ``more_roles`` counts the others.
* ``fields``: the fields the employee may see and the deny list leaves, with
  label, type, related model, help, selection values and whether they can be
  searched, sorted and grouped.
* ``record_history``: a record's chatter, newest first, without user
  notifications: author, date, type, subtype, text (each cut at 2,000
  characters), attachment names and tracked changes, at most ``max_rows``
  messages, marked as untrusted data.
* ``module_docs``: the READMEs of the installed modules that define or
  extend a model, by name; a module may read others, or fewer, through
  ``ai.assistant.tools._module_docs_modules``. Each README
  is the running module's rendered one, as plain text, without its table of
  contents, changelog, bug tracker, credits, link targets and media.
* ``report_run``, ``report_save`` and ``report_get`` (app only): see *AI
  reports*.

A tool result holds at most 60,000 characters: ``search_read``, ``read``,
``read_group``, ``find_models`` and ``find_menus`` drop rows from the end,
``fields`` drops fields and ``record_history`` the oldest messages, each
with a note saying so. HTML comes as plain text, datetimes in UTC.
``module_docs`` shares one result among a model's READMEs as evenly as their
lengths allow; the module that defines the model, and those
``_docs_floor_module_names`` adds, keep at least a quarter each. A README cut
to fit ends at a paragraph with ``[cut at X of its Y characters]``, a closing
note names the modules cut or left out, and the tool with a ``module`` and an
``offset`` reads that README alone from X on.

The model reads errors as text written for it, never Odoo's own message,
which may name records read as superuser: a refused access is *Not
available: the employee may not read this*, a query past the timeout asks to
narrow it, an unexpected failure names only its type.

A model that is not installed is not a refusal: the error says it is not
installed here and that the data may be kept in a model of a custom module,
to look for with ``find_models``. The system prompt says so too; a module may
say more there through ``ai.assistant.engine._system_prompt_parts``. An
abstract model gets an error that it holds no records, also pointing to
``find_models``. Both errors are logged as *Error*, not *Denied*.

The system prompt also tells the model never to guess a model: it finds one
with ``find_models``, or with ``find_menus`` when the question is where
something is in Odoo, before it reads that model's documentation or data.

**Domains**

A domain is a JSON array of ``[field, operator, value]`` terms and the prefix
operators ``&``, ``|`` and ``!``. Every field of a path must be one the
employee may read and the deny list leaves. Refused, with a reason the model
can act on:

* ``=?``, and ``in`` or ``not in`` without a list (one id on a link is taken
  as a list of it);
* a computed field Odoo cannot search;
* a filter on ``display_name``, which Odoo 19 searches by the model's name
  search on the texts as stored: the refusal names the first field of the
  model's ``_rec_names_search``, or its ``_rec_name``, to filter on instead,
  or the fields it is computed from when there is none;
* ``child_of`` and ``parent_of`` on anything but ids, or on a link Odoo
  cannot walk. They take ``id`` or a stored, non-related link of the model's
  own, or one inherited from a parent that stores it, to its own model or to
  a model whose hierarchy is stored or held by a plain link to itself; never
  messages. They start only from roots the employee may read and the deny
  list leaves, and Odoo resolves them with its own rules; a private address
  (see AI deny list) under a public contact never matches a ``child_of``;
* a path through a link to messages that Odoo does not join in SQL, or such a
  link compared with a name: Odoo would check every message one by one;
* sorting by a contact or a copy of a contact's data, grouping by a path,
  grouping or aggregating (other than counting) a copy of a contact's data,
  and sorting, grouping or aggregating a message's text or another HTML
  text, or a timesheet's amount or margin, a sale margin, an analytic
  total or a project update's description where the rows hold or sum a
  timesheet, and a copy of a masked display name or a text that may hold
  one where a row the call reads holds one (see AI deny list);
* filtering, sorting, grouping or aggregating (other than counting) by
  structured data: a JSON, properties or properties definition field
  (``task_properties``), which Odoo would compare as stored while the tools
  show its URL tokens redacted (see AI deny list). A JSON or properties
  definition value may be tested set or not (``=`` or ``!=`` false);
* comparing a stored text (a char, text or HTML field) or a message's text
  with ``<``, ``>``, ``<=`` or ``>=``, any filter on a mail's own copy of
  its text, and a name filter on a model whose name search reaches a hidden
  field, or searches in its own code a text the tools show otherwise than
  stored, or in code the deny list does not know (see AI deny list);
* a link compared with a list that holds a name beside ids, or with a list
  of names on a one2many or many2many: one name per term, joined with ``|``;
* an analytic distribution compared otherwise than Odoo searches it, by its
  accounts: by an account's name with ``ilike`` or ``not ilike`` (Odoo 19
  reads a name given with ``=``, ``!=`` or ``in`` as an account id), by
  account ids with ``in``, or set or not with ``=`` or ``!=`` false;
* reading a field by a dotted name, and reading a binary field.

Without an order, a search keeps the model's own, less the terms that sort by
a contact, then by id: users by login and id rather than by name, a
contact's; companies by sequence and id; contacts by id, the newest first.

One exception follows Odoo's own search: on a path through an
``auto_join`` link (a record's messages or activities, a user's contact), and
on a term that compares a link the deny list filters with ids, a range, a
name search's result or nothing, the linked rows are matched in SQL without
their record rules, as Odoo joins them or compares a many2one's column. The
deny list's row filter and the link's own domain still apply, and every
later step of the path is resolved with the employee's rights and rules.

**AI deny list**

What the assistant never reads, even when the employee may: an Ask AI answer
is seen by everyone who can see the record, not only by the asker.

* **Models** (fnmatch patterns): ``hr.payslip*``, ``hr.payroll.*``,
  ``hr.contract*``, ``hr.version`` (where Odoo 19 keeps an employee's
  contract, wage and private data), ``hr.appraisal*``,
  ``res.partner.bank``, ``res.bank``,
  ``ir.config_parameter``, ``ir.mail_server``, ``fetchmail.server``,
  ``res.users.apikeys*``, ``auth_totp.device``, ``payment.provider``,
  ``payment.token``, ``mail.ice.server``, ``mail.guest``,
  ``sign.request.item.value``, ``sign.log`` and ``ai.*``; and every
  transient model, since settings and wizard rows hold what was typed in
  them.
* **Fields**: the hourly ``cost`` and ``display_cost`` of a project's
  employee mapping; ``account_number`` of bank statement lines; the task
  brief (``brief`` of tasks, from ``project_ai_driven``), the whole task in
  one text, its notes, their authors and its attachments included, past the
  masks applied value by value: the assistant reads a task field by field;
  ``can_open_last_appraisal`` on any model (``hr_appraisal_oca``'s flag on
  employees and their public profiles), a bit derived from the appraisals, a
  denied model; the website's Plausible and Google Maps keys, a signature
  request's share link, a Discuss channel's ``uuid`` (and the live chat
  report's copy of it) and invitation URL, a calendar event's meeting URL
  (``videocall_location``), which ends with its access token, and the
  ``background_image_url`` of surveys and survey questions, which holds the
  survey's; a mail's ``headers`` (a digest's unsubscribe link holds
  a token) and a link preview's ``source_url``, a message's URLs kept
  outside its text; the attendance kiosk's key and URL (a company's
  ``attendance_kiosk_key`` and ``attendance_kiosk_url``), which open the
  kiosk without a login, a shared dashboard's ``full_url`` and a product feed's ``url``, which
  end with an access token; the costs of the *Timesheet Attendance* report
  (``hr.timesheet.attendance.report``: ``timesheets_cost``,
  ``attendance_cost``, ``cost_difference``), hours times an employee's
  hourly cost on every row; and on every model, the fields named like a
  token, secret, password, API key or credential (``access_token``,
  ``signup_token``, ``signup_url``,
  ``invite_token``, ``*_token``, ``*secret*``, ``*password*``, ``*passwd*``,
  ``*api_key*``, ``credential*``, ``callback_hash``, ``visibility_password*``).
* **Employees**: every field of ``hr.employee`` that ``hr.employee.public``
  does not have, but those ``ai.assistant.tools._employee_work_fields``
  names, and every ``hr.employee`` field restricted to a group of ``hr`` or
  of an ``hr_*`` module. The fields an employee inherits from its version
  (``hr.version``) go by this rule alone, not by the version's place on the
  list.
* **Employee requests**, the models ``ai.assistant.tools._request_models``
  names (none here): readable, but none of their attachments, those posted
  in their chatter included, none of their mails, which print the reason,
  and none of their tier reviews (``base_tier_validation``), which every
  employee may read and whose comments often give the reason. Notes,
  tracked changes and comments without a file stay readable; their reason
  fields go on the deny list with them.
* **Private addresses**: Odoo 19 has no contact of type *Private*: an
  employee's private address is kept in the employee's own fields
  (``private_street``, ``private_email`` and the like, some on their
  version), which the
  *Employees* rule above leaves out. A module that keeps private addresses
  as contacts names them through
  ``ai.assistant.tools._find_private_address_ids``. Those contacts, and
  every contact under them, are left out of every read; a link to one
  reads *a private address, on the AI deny list*, and so does a copy of its
  data: a related field through it, a stored text computed from it, a name
  taken from it, a message's sender address, a mail's recipients.
* **Timesheet costs**: the ``amount`` of an analytic line that names an
  employee, its hours times the employee's hourly cost, reads *an employee's
  cost, on the AI deny list* and matches no filter, negated or not; it is
  never a sort key, group or total over rows that hold such a line. Analytic
  lines without an employee (accounting) keep their amount. A row of the
  *Timesheets Analysis* report (``timesheets.analysis.report``) that names an
  employee is masked the same, its ``amount`` and, with ``sale_timesheet``,
  its ``margin``, the revenue plus that cost. The totals of an analytic
  account with at least one line that names an employee, even a line the
  asker may not read, read the same: the account's ``balance``, ``debit``
  and ``credit`` and a project's ``analytic_account_balance``, which beside
  the hours would give the rate; a line counts for each account it names,
  in the column of any analytic plan. They are computed, so no filter,
  group or aggregate takes them, and a sort by one over such an account is
  refused.
  An account without such a line keeps its totals. A project update's
  ``description`` reads the same, an empty one too, on every update of a
  project whose analytic account has such a line, as ``sale_timesheet``
  writes the project's costs, revenue and margin into a new update's
  default description: a filter on it matches only the descriptions shown,
  and a sort, group or aggregate by it over such an update is refused with
  the cost's reason. With ``sale_timesheet``
  and ``sale_margin``, whose ``sale_timesheet_margin`` costs a sale line
  delivered by timesheets at their hourly cost, a sale line with a timesheet
  reads the same in its ``purchase_price``, ``margin`` and
  ``margin_percent``, and so do its order's ``margin`` and
  ``margin_percent`` and the ``margin`` of that order's *Sales Analysis*
  rows; there they match no filter, and a sort, group or total over such
  rows is refused. Only ``sale_margin``'s fields are masked: a field of the
  same name that another module defines in its place, such as a margin over
  a bill of materials' cost, reads as it is. The tracking values of every
  such cost or total stay out of the history, on whichever record they are
  logged; a change written into a message's text instead, as
  ``tracking_manager`` logs a one2many line's change on its owner, is not
  masked.
* **Links** into a denied model, and the fields that copy a denied field: a
  related field whose path crosses one and, with a contact's ``vat`` on the
  list (``deny_fields_extra``), every char or text field a model computes
  from its own ``vat``, or from a text computed so, as a localization shows
  the number under a name of its own (``l10n_ph``'s ``branch_code``, cut
  from it). The display name stays.
* **Names**: a model whose record name (``_rec_name``) is a denied field
  shows *a name on the AI deny list* as the display name of its records and
  of every link to them, the record line of a question's context included,
  and as a ``read_group`` key by a many2one or a many2many, in an AI report
  too. So does a record whose display name Odoo builds from a record
  of a denied model, and one whose display name is built from such a
  record: a Discuss channel member of a guest. A record whose display name
  Odoo builds from a denied plain field, and that shows the field's value,
  shows its record name instead, its URL tokens redacted: with
  ``default_code`` on the list, a product reads its name without
  ``[CODE]``, and with its record name denied, missing or empty, or holding
  the value in any case, reads *a name on the AI deny list*. A record
  whose display name does not show the value keeps it: one without a value,
  or a contact whose name shows its VAT number only under a context key. A
  properties field's link to any of these reads the same. The fields a
  display name is built from are ``_rec_name`` and those its
  ``display_name`` depends on, which Odoo 19 computes in
  ``_compute_display_name``, but a link whose record's own display name it
  never holds (a product variant's template: the variant shows its own name
  and code).
  Odoo's copies of these names read the name shown (see *Copies of a
  name*).

  A filter on such a name, or on a link to such a record compared with a
  name, is refused. So is a name filter on a model whose name search
  reaches a field the deny list hides or the employee may not read: with a
  contact's ``ref`` hidden, a name filter on a link to a contact, since Odoo
  matches a contact's name with its reference, or with ``default_code`` on
  the list, one on a link to a product. The fields a name search reads are
  ``_rec_names_search`` or ``_rec_name``, the name searches of the links
  among them, and for a model that searches names in its own code (its own
  ``_search_display_name``), those ``NAME_SEARCH_FIELDS`` declares for it:
  a user's login, a product's code and barcode (a product template's, its
  variants'), an account's code and description.
  Such a model also refuses a name filter while one of these texts, in any
  of its rows, is shown otherwise than stored (a URL token, a masked HTML
  text), since its code matches the stored text, and a model whose own
  name search the list does not declare refuses it always. The refusal
  names ``complete_name`` and ``name`` to filter on instead, through the
  link the filter crosses (``partner_id.name``); ids still compare, and the
  names still show. A name filter on a model that searches names as Odoo's
  base does matches each of its fields as the tools show it.
* **Copies of a name**: where Odoo gives the display name of the record a
  row names as text, a copy of a name the deny list masks reads the name
  the tools show for that record now: a message's and a mail's
  ``record_name``, which Odoo 19 computes from the record's name and does
  not store, the ``res_name`` of an attachment, an activity and a
  rating, a rating's ``parent_res_name``, the old and new value of a
  tracked link (in ``record_history`` too), and a related field that shows
  one of them. A copy taken while the name showed what the list hides reads
  the name shown now; one of a deleted record of such a model reads *a name
  on the AI deny list*. A rating's display name follows, and so do the
  links to it. Odoo 19 names a message and a mail by their ``subject``, a
  text read as below, and so do the links to them (a reply's parent, a
  notification's message and mail).

  In the texts of a message (``subject``, ``body``, ``preview``) and of a
  mail (those, ``body_html`` and ``body_content``),
  each occurrence of a hidden name reads the name shown: the current name of
  the message's record, and the current
  name of each record it links directly, by a stored many2one of the
  message's record (a task's note names its project) or by a record link
  (``data-oe-model``) in the message's body or the mail's own HTML. A name
  is matched where a word starts, in any case, its spaces as any run of
  white space: *New* is not found in *Renewal*, *Desk* is in *Desks*. A
  preview is cut again from the masked body as Odoo cuts it. The
  ``reply_to`` of a message whose record's name is hidden reads its
  addresses only, without the name Odoo writes before them.

  A filter on a copy or on such a text, ``reply_to`` included, negated or
  not, never finds a row whose copy or text the masking changes or may
  change. It is decided in SQL, on the safe side, without reading a display
  name: it leaves out the rows that name a record of a model whose names
  are hidden, or a record whose name is built from a denied source that is
  set, whether or not the name shows it; a stored copy that is not the
  record's stored name, or whose record is gone; a message on a record that
  links such a record by a stored many2one; and a message or a mail whose
  HTML links one. A sort, group or aggregate other than a count by a copy or
  such a text is refused while a row the call reads holds one. A message's
  and a mail's ``record_name``, which Odoo 19 does not store, is no filter,
  sort key or group at all.
* **Rows of a denied record** or a private address: its messages, their
  SMS, its mails, tracking values, notifications, reactions, followers,
  activities, scheduled messages and the files kept under them,
  attachments, calendar events, ratings and tier reviews, and the ratings
  of a record under it (a task's under its project). Also left
  out: the tracked changes of a denied field, of any field of a denied
  model on whichever record Odoo logs them (a bank account's number on its
  holder's chatter), or of a field the employee may not read, and
  attachments that hold a denied binary field or whose ``res_model`` names
  no model; a link to a refused attachment reads *an attachment on the AI
  deny list*.
* **Message text**: a message loses its text, which then matches no
  filter, when it carries a refused attachment, when its body links to a
  record of a denied model (the note Odoo leaves on a contact when one of
  its bank accounts is deleted quotes the number), in double or single
  quotes, or when it holds a Discuss meeting's URL (*Contact Attendees*
  sends it as a comment on the event). The copies of its text lose theirs
  with it: its mails, its SMS, a mail group message's body, a rating's
  feedback, a visitor's answer to a chatbot (``chatbot.message``), and a
  record's ``rating_last_feedback``, masked when any of the record's
  ratings is. An SMS or a rating without a message goes by its own text: a
  link to a denied record or a meeting's URL. Whether a message's text is
  masked is a condition on the message's own row, tested in the query of
  each call on the rows it reaches.
* **HTML text**: any other HTML field (a task's description, an activity's
  note, a contact's notes) that links to a record of a denied model or
  holds a Discuss meeting's URL reads *Left out: the text links a record or
  holds a URL on the AI deny list.* and matches no filter. No HTML field is
  a sort or group key, nor aggregated other than counted.
* **URL tokens**: in every text the tools show, the value of each token in
  a URL reads ``[token-on-the-AI-deny-list]``: in a message's text and its
  copies, in a record's own char, text and HTML fields and the names of its
  links (a task's description copied from the email that created it, an
  activity's note, a lead's name), in ``read_group`` keys, in every text a
  properties or JSON value holds, in ``record_history`` (the old and new
  values of tracked changes, the author, the subtype, the attachments'
  names) and in a question's context. A token is the value of a parameter
  whose name ends in ``token`` (``access_token``, ``token``) after ``?``,
  ``&``, ``;`` or ``#``, with its separator and ``=`` percent-encoded or
  not (``%3Faccess_token%3D``); the rest of a URL past a path that
  carries one (a Discuss meeting's, a survey's, a rating's, a Discuss
  invitation's, the attendance kiosk's, a shared dashboard's, or one a
  module adds through ``_url_token_paths``); and a
  portal link's signature, its ``hash`` in a URL that carries the partner's
  ``pid``, percent-encoded or not (a ``hash`` without ``pid``, as in an
  asset's URL, stays). A parameter's name, a path and a value run on across
  inline tags, ``<wbr>`` and comments, as a browser shows them
  (``?access_<b>token</b>=``); a value ends at any space, a no-break space
  included, and at ``&``. In an HTML text, as a browser reads it, each
  character of ``token`` ending a parameter's name, of the separator before
  ``pid`` or ``hash`` (``&#38pid``, ``&#37;26hash``), of ``=`` or ``%3D``,
  of ``pid``, ``hash`` or a path may be a character reference, decimal or
  hexadecimal, with leading zeros or none and ``;`` or none, or a named
  one, in any case (``access_tok&#101;n=``, ``/survey&#47;``, ``&#0061``,
  ``&equals;``); a digit after a reference makes it another character
  (``&#610;`` is no ``=``). A value runs on across a character reference
  but one to a character that ends it: ``&``, ``#``, ``<``, ``>``, ``"``,
  ``'``, a space, a tab, a line feed or a Unicode space (``&amp;``,
  ``&#38;``, ``&#35;``, ``&#32;``, ``&nbsp;``, ``&ensp;``). It runs on
  across a ``?`` (``&#63;``) and a reference to a carriage return, a form
  feed or a vertical tab (``&#13;``, ``&#12;``, ``&#11;``), which
  ``html2plaintext`` drops. A test pins the character-reference decodings
  of the installed lxml, which the filters' SQL patterns mirror. A char or
  text field is read as it is.

  A text filter matches the text with each token's value taken out,
  whatever the token holds but on a row where an inline tag splits a
  token's mark (see *Known issues / Roadmap*): the words on either side
  of a token match, never joined across it, and a word of the placeholder
  (*on-the-AI*) matches nothing; a value that holds the whole placeholder
  meets a token there. A filter's value is read as Odoo compares it: the
  pattern of ``like``, ``not like``, ``ilike``, ``not ilike``, ``=like`` or
  ``=ilike`` as written, any other value as Odoo writes the text to its
  column, an HTML one as given too, since Odoo 19 sanitizes no filter's
  value; a
  value that, as Odoo compares it, holds the control character U+0001,
  which a filter reads in place of a token's value, is refused. A
  translated text matches as Odoo reads it, in the employee's language. No
  filter compares a stored
  text that may hold a token (a char, text or HTML field) with ``<``,
  ``>``, ``<=`` or ``>=``, which would sort the texts, and none reads a
  mail's own copy of its text (``body_html`` and ``body_content`` of
  ``mail.mail``), which would scan the whole HTML of every mail: the
  refusal points to ``body``, the text of the mail's message, or to the
  mail's subject, recipients, state and dates. Structured data (a JSON,
  properties or properties definition field) is read only: no filter, sort
  key, group or aggregate but a count, which Odoo would compare as stored,
  tokens included; a filter only tests a JSON or properties definition
  value set or not. The ``fields`` tool marks such a field neither
  searchable, sortable nor groupable.
* **Link previews**: Odoo 19 keeps one link preview (``mail.link.preview``)
  per URL, which each message that holds the URL links by a row of its own
  (``mail.message.link.preview``), and lets an ERP manager read them all.
  The tools return a preview, and a message's row linking one, only through
  a message the employee may read and whose text they show; a link to
  another reads *a link preview of a message the AI deny list leaves out*,
  and a list of them leaves it out.

A refusal that depends on the rows, a sort, group or aggregate by an
employee's cost or by a copy of a name, is decided on the rows the call
itself reads: the model's read access is checked first, whatever the terms,
then the rows come from the employee's own search, or from their own group
read for ``read_group``.

``deny_models_extra`` and ``deny_fields_extra`` add patterns, and so may a
module through ``_deny_list_models`` and ``_deny_list_fields``; narrowing
the list is a code change. A refused call is logged as *Denied*, and the model
is told the data is not available and not to reach it another way.

**AI reports**

In the app, a request for a report, a chart or a table to keep gets an AI
report (``ai.report``). ``readme/ai_report_flow.puml`` draws its life. The
model writes:

* the **specification**: up to 8 datasets, each grouped (group keys and
  measures, as ``read_group``) or a list of records (fields, as
  ``search_read``) over a model and a domain, with an order and a limit; up to
  20 formula columns per dataset or merge, over numbers, the columns before
  it, ``+ - * / %``, comparisons and ``abs``, ``round``, ``min``, ``max`` and
  ``coalesce`` (parsed and walked, never run as code; a null operand or a
  division by zero gives null); and up to 4 merges of two grouped datasets on
  their group keys (``inner``, ``left`` or ``full``), whose keys must be of
  the same kind;
* the **page**: HTML and CSS with its written conclusions, and bindings that
  tie page elements, by id, to the data: single figures (the first, last,
  sum, average, minimum, maximum or count of a column, optionally of the rows
  matching a value), tables (columns, a limit, a total row) and Chart.js
  4.4.5 charts (bar, horizontal bar, line, pie, doughnut, stacked or not).

``report_run`` runs the specification as the employee through the same tools
and returns all its data; past ``report_max_tokens`` (about two characters of
JSON a token) it refuses and asks to aggregate further, as it does when a
dataset without a limit matches more than ``max_rows``. ``report_save`` runs
it again and keeps the data with the page and bindings. The model types no
figure into the page except in the conclusions, which quote what
``report_run`` returned. When a model saved a report and the next model
starts over, that model's first save replaces it. ``report_get`` returns a
report the employee may open, as untrusted data, to save a revised version as
a new report; a report a colleague shared comes without its specification.

The page keeps only its layout and text: headings, paragraphs, sections,
lists, tables and inline formatting, ``<style>`` at the top of the page, and
the attributes ``id``, ``class``, ``style``, ``title``, ``lang``, ``dir``,
``align``, ``width``, ``aria-*`` and, on cells, ``colspan`` and ``rowspan``.
Scripts, event handlers, images, SVG, forms and every link's ``href`` are
removed; a style sheet or style attribute whose CSS loads a file or a font or
runs script (``url()``, ``image-set()``, ``@import``, ``@font-face``,
``expression()``, ``-moz-binding``, ``behavior``) is removed whole. A tag
removed leaves its content in place; the cleaning runs again on its own
output until its parser (libxml2) gives it back unchanged, three passes at
most. A page that is mostly script is refused. A title has up to 120
characters, a page up to 100,000.

The app shows the page in a sandboxed frame that holds a second sandboxed
frame with the page, both under a content security policy that refuses every
request and lets only Chart.js and the module's renderer
(``static/report_frame/report_renderer.js``) run, by their hashes. The
renderer fills the bindings from the stored data. A figure over a dataset
whose limit left rows out is marked *(partial)*, a table or chart over one
says it holds the first rows, in the reader's language: the server sends
these notes translated with the data.

The data is a snapshot taken when the report was saved. *Refresh*, for the
owner only, reruns the specification as the owner, without the model, in the
report's companies the owner still works in, the current one first; the page
and its conclusions stay as written, and the report then says they were
written on older data. A refresh that fails says why as the tools tell the
model: their own reasons as written, a refused access, a timeout or an
unexpected error by kind only (logged as a warning), never Odoo's message. A
model the report reads that is no longer installed is told in plain words:
*the model X it reads is not installed any more*. A failed refresh keeps
the report's data. *Export* downloads an xlsx file: a sheet of the report's
facts, then a sheet per dataset and merge.

*Share* lets the owner choose colleagues who use the AI Assistant. They get
the report itself, the owner's snapshot: title, owner, dates, page and data,
which they may export, but neither refresh nor share. The conversation and
answer it came from, whom it is shared with, its specification and its
companies are for administrators only, and nobody else filters, sorts or
groups reports by them; the owner sees whom it is shared with in the app, and
the AI Assistant reads the specification for them with ``report_get``. Each
share and unshare is logged (by whom, with whom, when, and the report's
title), and the log outlives the report. The owner and administrators may
delete a report; it is then gone for everyone it was shared with.

**Administration**

For Settings administrators the app has two more menus. Each window is
titled as its menu.

*Review*:

* *To Review*: the answers to review, Ask AI and app alike (see To
  Review);
* *Conversations*: the conversations of every assistant (filters *Ask AI*,
  *AI Assistant*): one Ask AI conversation per record,
  shared by its askers, and one per app conversation. Each shows its
  transcript, its answers with their cost and attempts, and a chatter of
  deviations: a fallback to the next model, a question no Claude model
  answered, a spend limit. *Not helpful*, the stored count of answers their
  askers rated down, is a column of the list, a figure on an AI Assistant
  conversation's form and a filter; with *With fallbacks* also on, the list
  holds the conversations that are both;
* *Assistant Answers*: every question with its kind (*Ask AI* or *AI
  Assistant*), employee, record or screen, companies, state (*Pending*,
  *Answered*, *Unavailable*), feedback, *Not covered*, review (*Fixed*,
  *Dismissed*), model, tokens, cost, latency, attempts and the AI reports
  it saved;
* *Tool Calls*: every tool call with its employee, AI conversation, tool,
  model, arguments, rows returned, the modules whose README text
  ``module_docs`` returned, outcome (*OK*, *Denied*, *Error*), error and
  latency, never the data it read. A row is written in a transaction of its
  own, so it outlives a failed answer, and is deleted after 12 months;
* *Reports*: every AI report, with its share log.

*Configuration*:

* *Settings*: the parameters of the AI Assistant, but the runtime state
  (see Configuration).

A module of another assistant may add its own screens to these menus.

The cron *AI Assistant: watch for Claude going quiet*, every 15 minutes,
runs the Claude incident check of ``ai_claude`` for the AI Assistant: when
Claude answered none of at least 3 questions in 30 minutes, it mails the
incident recipients, and again when Claude answers. A question that ran out
of tool rounds or time counts for neither: Claude answered, the question
needed more lookups. The AI Assistant has a Claude circuit breaker of its
own. A mode with Claude settings of its own has its own breaker too, and the
cron checks it apart, over that mode's questions only, its mail naming
*AI Assistant (<mode>)*; those questions count for neither the AI
Assistant's breaker nor its check.

**To Review**

An answer is to review while its asker rated it down, it is flagged *Not
covered* or it was not answered (*Unavailable*), and no administrator has
closed it. *Review > To Review* lists these answers, the newest first;
*Assistant Answers* has the same filter, *To Review*, next to *Fixed* and
*Dismissed*. An answer's form shows *To Review*, *Review*, *Reviewed by*
and *Reviewed on*, the answer it is a new answer to, and the new answers
sent to it; for a question of a mode, the mode by its label, its file, the
question it retries and why it was refused. The list has an optional
*Mode* column, and the search a *Mode* group. Both show the label stored
when the question was asked, in English whatever the asker's language,
which the question keeps once the module that adds the mode is
uninstalled. The group is by that label: the questions asked before a
mode's label was renamed stay under the old one, and two modes with one
English label share a group.

The review buttons are for Settings administrators. *Fixed* and *Dismiss*,
on the form of an answer to review or on a selection in the list, close
the selected answers still to review as *Fixed* or *Dismissed*, keeping who
and when; the others are left as they are. Nothing reopens a closed
answer.

*Send new answer*, on the form of an answer with a thumbs-down, *Not
covered* or not answered, to review or closed, asks the AI Assistant the
question again after a confirmation. It is refused with the reason, and
nothing changes, while a new answer to the question is still being
written, or when the asker is archived, no longer has the *AI Assistant*
group, no longer has any of the companies the question was asked in, for
a question of a mode, lost the mode's group or the mode is gone or, for
Ask AI, may no longer Ask AI on the record (it was deleted, they may no
longer read it, or the AI deny list holds it). Otherwise the answer is
marked *Fixed* if it is still to review (a *Dismissed* one stays so), and
the new answer is queued to run as the asker: in their language and
timezone, with their rights, on the same record or screen, in the
companies of the question they still have, in the question's mode with a
copy of its file, with the history from before the question.

The new answer replies to the question:

* Ask AI: a note by *AI Assistant* in reply to the question note, opening
  with *New answer to the question of*, the asker and the start of the
  question;
* app: an answer in the conversation, without the question repeated,
  opening with *New answer to your question of*, the date it was asked and
  the start of the question. The conversation's transcript marks it *New
  answer to the question of* that date.

Once it is answered, the asker alone is notified, in their Inbox or by
email: for Ask AI by the note itself, for the app by a note of *AI
Assistant* on the conversation with the link *Open it in the AI
Assistant*. The *View* button of that mail and its Inbox entry open the
app on the conversation too; should its owner open the conversation's
form, it shows neither its figures nor its transcript and answers. A new
answer that is not answered notifies nobody and shows as any unanswered
question does; one refused, however it is closed, posts nothing and tells
nobody. Either way it is to review.

A new answer is an answer like any other: it may be rated, reviewed and
answered again; a new answer to a new answer quotes the question the asker
asked. Later questions carry the new answer in their history, not the
answer it replaced.

The cron *AI Assistant: weekly digest of answers to review* mails
``digest_recipients`` every answer to review, whatever its age, at most 50,
the newest first. Those created in the last 7 days are marked *New*; the
mail counts them, the answers to review and the questions asked in those 7
days, where a new answer an administrator sent never counts as a question
asked. Each row gives the date, the asker, the kind (for a new answer, with
the date of the question it answers), why it is to review, the record or
screen, the modules whose documentation the answer read, links to the
answer (*Review*, ``/odoo/ai.assistant.exchange/<id>``) and to its AI
conversation (``/odoo/ai.conversation/<id>``), then the question and the
answer or the error. Nothing is sent while no answer is to review and no
question was asked in the last 7 days; without recipients the digest is
only logged.

**A module of the organisation's own**

What an organisation changes is in methods its module overrides, calling
``super()``:

* ``ai.assistant.tools``: ``_deny_list_models`` and ``_deny_list_fields``
  (``with_patterns_after`` puts a pattern right after the shipped one it
  follows), ``_employee_work_fields``, ``_request_models``,
  ``_find_private_address_ids`` (the contacts kept as private addresses,
  none on Odoo 19), ``_url_token_paths`` (the URL paths whose rest holds a
  token), ``_name_search_fields`` and ``_display_name_sources`` (the fields
  a model's own name search or display name reads, see AI deny list),
  ``_tool_texts`` (who keeps and documents the data, in the tools'
  descriptions and errors), ``_model_modules`` (the modules whose READMEs
  may document a model), ``_module_docs_modules`` and
  ``_docs_floor_module_names``;
* ``ai.assistant.engine``: ``_system_prompt_parts`` (the organisation, the
  paragraph on models that are not installed, whom to ask),
  ``_default_claude_key_env`` (see Configuration), ``_assistant_modes`` and
  ``_assistant_mode_link`` (see How to add a mode);
* ``ai.assistant.exchange``: ``_incident_recipients``.

The shipped words name no organisation: *our* Odoo, *an administrator*,
*Odoo*, *modules*.

**How to add a mode**

A module adds a mode by overriding ``ai.assistant.engine._assistant_modes``,
which returns the modes by key: ``super()``'s and an ``AssistantMode``
(``odoo.addons.ai_assistant.models.ai_assistant_mode``) of its own::

    @api.model
    def _assistant_modes(self):
        return {
            **super()._assistant_modes(),
            "my_mode": AssistantMode(
                key="my_mode",
                label=_("My mode"),
                prompt="...",
                group="my_module.group_my_mode",
                tools_model="my.mode.tools",
                file_types=(".pdf",),
                max_file_bytes=10 * 1024 * 1024,
                settings_prefix="my_module",
                fallback=False,
                intro=_("What the mode does, in one line."),
                steps=(_("Attach the file."), _("Check the draft.")),
                examples=(_("An example question"),),
            ),
        }

* ``key`` is kept on its conversations and questions (*Mode*); ``label``
  names the mode in the app, its refusals and its incident mail. ``record``
  and ``app`` are taken.
* ``prompt`` follows the shared system prompt.
* ``group``: the XML id of the group a user needs on top of *AI Assistant*.
* ``read_tools`` (on) offers this module's read tools, ``report_tools``
  (off) the AI report tools and *My reports*.
* ``tools_model``: the model of the mode's own tools (below).
* ``server_tools``: Anthropic's own tool definitions, such as web search,
  which the API runs; they go before the function tools.
* ``file_types``: the lower-case extensions, dot included, a question may
  attach, up to ``max_file_bytes``; without them the mode takes no file.
* ``settings_prefix``: the mode reads its Claude settings under this prefix,
  with ``defaults`` (see Configuration), and has a breaker and an incident
  check of its own. Without it the mode asks with the AI Assistant's
  settings, on its breaker.
* ``fallback`` (on): when off, only the first model is asked, and an
  unanswered question may be retried.
* ``intro``: one line on what the mode does, which a new chat of the mode
  shows with ``steps``, numbered, and ``examples``, the questions an
  employee picks into the composer. Without an intro a new chat shows the
  mode's name only.

``ai.assistant.engine._assistant_mode_link(assistant_mode)``, overridden
calling ``super()``, gives a mode with an intro a link under it:
``{"label": ..., "url": ...}``, or False for none, which the base returns.
It is called each time the app asks for the mode, as the employee. The url
goes into the link as given: a relative Odoo link or an https URL built by
code, never one taken from data a user can edit.

The tools model has three methods:

* ``_ai_tool_definitions()``: the Messages API definitions of its tools;
  ``required`` and ``properties`` may be left out of a schema. A tool named
  like one of this module's or a server tool of the mode is left out, with
  an error in the server log.
* ``_ai_tool_call(name, arguments)``: ``(payload, row_count)``. The payload
  is a text, a dict (sent as JSON) or a list of content blocks, such as a
  base64 PDF ``document``, which goes to the API as it is. Raise
  ``AiToolError`` or ``AiAccessError``
  (``odoo.addons.ai_assistant.models.ai_assistant_tools``) for a refusal
  whose words the model reads; another ``AccessError`` reaches it as a
  refusal without its words, any other error by its type only.
* ``_ai_mode_prepare(exchange)``: a text the question's context block
  carries, such as the state of the draft, or ``None`` or ``False`` when it
  has nothing to add. When it fails the model is told why, to tell the
  employee: a ``UserError``'s text, a refused access, a timeout, or an
  unexpected error whose details are in the server log. A value other
  than a text, ``None`` or ``False`` is such an unexpected error.

``_ai_tool_call`` and ``_ai_mode_prepare`` run as the employee, in a
savepoint of the answer job that is always rolled back, under the statement
timeout ``tool_seconds``: what they write through the env they are handed is
dropped, and that env sees the data as the job's transaction does. They
read and write the mode's draft through a cursor of their own
that commits (``env.registry.cursor()``). There ``_ai_set_draft(record)``
on the conversation keeps the record as its draft and shows it in the
owner's open app. The env's context holds ``ai_assistant_conversation_id``
and ``ai_assistant_exchange_id``; the question (``ai.assistant.exchange``)
and its file are for Settings administrators only, so a tool reads them
with ``sudo()``. A mode's tool writes only the mode's draft records, never
a business record.

The documents and images the tools of one answer return share 24 MiB of
base64, a number of PDF pages and a number of images. The pages are held
by the context window rather than by the Messages API's 600 pages per
request (100 under a 1M-token context window): a page takes about 2,000
to 4,000 tokens, so the context fills first
(`PDF support <https://platform.claude.com/docs/en/build-with-claude/pdf-support>`_).
One answer reads 200 pages when every model the question may go to, the
fallbacks included, is one ``ai_claude`` lists in
``CLAUDE_1M_CONTEXT_MODELS``, and 50 when any is not: the lowest of the
chain applies. The images are held to the API's limit per request by the
same rule, 600 with a 1M-token context window and 100 under it
(`Vision <https://platform.claude.com/docs/en/build-with-claude/vision>`_).
The API also takes no image wider or taller than 8000 px, and none past
3000 px in a request of more than 20 images, those of its earlier turns
and tool results included: the history and the question are text, so a
request's images are the ones the answer's tools returned. All of these
are counted across the answer's tool calls, from zero for a model that
starts over. Past any of them, for an image past 8000 px, for a result
that takes the answer past 20 images while one of them is past 3000 px,
for an image in a form the API does not take, and for a document that is
not a PDF or block data that is not a text, the tool gets an error
result that says why, and its blocks never reach the API. The API takes
an image whose base64 data decodes to a JPEG, PNG, GIF or WebP image of
the format its ``media_type`` names, told by the bytes the image starts
with: a BMP or a TIFF, data that is not base64, a PNG under
``image/jpeg``, a JPEG, PNG or GIF that PIL cannot open, or a WebP whose
header gives no size (one cut short, a ``VP8L`` chunk without its
signature, a size of 0 px) is an error result. A PDF whose pages the reader
cannot count counts as one page. A JPEG, PNG or GIF image is sized by PIL,
a WebP image from the header of its ``VP8``, ``VP8L`` or ``VP8X`` chunk
alone, since Odoo's PIL loads no WebP plugin. Anthropic's server tools,
``web_fetch`` and ``web_search``, lie outside this budget: they are
bounded by the ``max_uses`` (and, for
``web_fetch``, ``max_content_tokens``) the mode sets on them.

The mode's module gives it a menu on a client action of the app::

    <record id="my_mode_action" model="ir.actions.client">
        <field name="name">My mode</field>
        <field name="tag">ai_assistant.app</field>
        <field name="params" eval="{'mode': 'my_mode'}"/>
    </record>

An action without a name takes the mode's label as its title.

In test mode a tool's own cursor shares the test's connection and is rolled
back with the savepoint: test the tools that write the draft by calling
``_ai_tool_call`` directly, or patch ``_tool_scope``.
