* Claude only: when no Claude model answers (an outage, a missing key, the
  workspace's spend limit), the AI Assistant does not answer. There is no
  fallback to another model and no per-employee budget in Odoo, so one heavy user
  can spend the workspace's monthly limit for everyone.
* Its own tools read and never act: they change no record and offer no
  actions. A mode's tools write that mode's draft records through a cursor
  of their own; that they write nothing else is the mode module's
  contract, which the AI Assistant does not check.
* A mode's own Claude settings and its breaker's ``circuit_threshold`` and
  ``circuit_cooldown_seconds`` are not in Settings: they are set in *System
  Parameters* or by the mode's module.
* The administrators' views of conversations do not show a conversation's
  mode or draft.
* To a mode's draft pane, a button of the form runs until Odoo ends its
  action, which it never does for a button whose context fails to evaluate
  or whose action another action replaces: while that form is on screen, a
  draft the tools set waits under the banner for *Show*.
* A follow-up question in a mode cannot read an earlier question's file:
  the history names the file, and only the tools of the question it is
  attached to read it.
* The budget for one answer's documents and images, 24 MiB of base64, its
  PDF pages, its images and their sizes, counts what the mode's tools
  return, not what Anthropic's server tools bring into the request, such
  as a fetched PDF: those are bounded by the ``max_uses`` (and, for
  ``web_fetch``, ``max_content_tokens``) the mode sets on them.
* The pages and images are held to the lowest limits among the models a
  question may go to, even when a model with the higher ones answers.
* An Ask AI answer is seen by everyone who can see the record. Text written
  into a record or an incoming email can steer an answer, but cannot make it
  change anything.
* A shared AI report shows the owner's data, which may be wider than what
  its recipients may read themselves.
* An Ask AI question refused when its answer job runs (the asker left the
  *AI Assistant* group, or Ask AI is no longer available on the record) is
  closed as *Unavailable* without a note on the record: only the asker learns
  of it, from a notification shown while they have Odoo open.
* An AI report page holds no images, SVG, links or fonts of its own, and
  its charts are those of Chart.js 4.3.0.
* A URL token is recognised as a parameter whose name ends in ``token``,
  a portal link's ``hash`` beside its ``pid``, or the rest of a URL past a
  path of ``_url_token_paths``: a token under another parameter name or
  path reads as it is, and of several ``hash`` parameters around one
  ``pid`` only the nearest is redacted.
* A like filter on a stored text is decided in the rows whose stored text
  holds each plain run of its value, as Odoo's own filter reads the value;
  those rows are read for the marks of a token (``token=``, ``pid=``, a
  path of ``_url_token_paths``, in an HTML text their character references
  too) and redacted in SQL. A run an inline tag splits in the stored text is
  not found: a value that meets the shown text only across a tag finds
  nothing, since a regex that reads across tags keeps PostgreSQL from
  scanning the table in parallel. On a row whose token's mark an inline tag
  splits, such a value is found where the stored text holds its run
  elsewhere, a token's value included: there a filter tells whether the
  token's value holds a run of the shown text that straddles the tag. A
  value without a run (the placeholder, wildcards alone) reads every row
  for those marks: on a large message table that can
  reach the tools' time limit, and the filter fails with *Narrow it down*.
* In an HTML text, a character or tag ``html2plaintext`` drops inside a
  token's mark (``\r``, which the sanitizer writes for ``&#13;``, ``\f``,
  ``\v``, ``&#0;``, ``&#1;``, ``</td>``) splits the mark for a filter,
  which then matches the token's value; the text shown is redacted.
* A filter value that holds the placeholder meets a token's value only: a
  text that holds the placeholder itself, as an AI answer quoting a
  redacted text does, is not found by it.
* A message keeps its text where it writes a Discuss meeting's URL with
  character references: only the URL's token is redacted.
* A company-dependent text (a field Odoo 17 keeps in ``ir.property``, per
  company) shows its tokens redacted, but a filter on it compares the
  stored value, token included.
* An analytic distribution filtered by an account's name goes by Odoo's
  name search of the accounts, which compares their stored name and code:
  it is refused while either is denied, or holds in any account a text the
  tools show otherwise.
* A message keeps its text where it shows a bank account's number without
  linking to the account's record, as a mail written by hand may.
* A model that searches names in its own code refuses a name filter while
  any of its rows holds a text the tools show otherwise than stored, one
  the employee may not read included; otherwise that code matches the
  stored texts. Its fields are those ``NAME_SEARCH_FIELDS`` declares
  without a context key that widens the search: a product's supplier
  codes, searched with a partner in the context, are not among them. A
  module that adds such a search declares it through
  ``_name_search_fields``, or the tools refuse a name filter on its model.
  A filter on any other text field that is not stored is matched by the
  field's search method, though its value shows redacted.
* A display name built from a denied record or field is masked by the
  fields ``_rec_name`` and the dependencies of ``display_name`` name, not
  by its value.
  Odoo's copies of such a name, and its occurrences in a message's texts,
  are masked by the current name of the record a row names and of the
  records it links directly: see *Known limits of masked names* below.
* Not in this version, as Odoo 17 has no such data: scheduled messages,
  product feeds and a live chat's member history. Odoo 17 keeps one link
  preview per URL, each of one message, so no preview is left out past a
  number of messages.
* Odoo 17 data the deny list does not cover: a message's
  translation (``mail.message.translation``, which only Settings
  administrators read) is neither a copy of its message's text nor a row of
  the message's record; the attendance kiosk's URL (a company's
  ``attendance_kiosk_url``) and a shared dashboard's URL (``full_url``, of
  the employee's own shares) carry their key or token in a path no entry of
  ``_url_token_paths`` names, and read as they are.
* Two concurrent presses of *Send new answer* on one question queue one new
  answer, guarded by a row lock on the question and a check read past the
  transaction's snapshot. The tests run in one transaction and do not
  exercise that race.
* ``find_models`` and ``find_menus`` match a word only where a word starts:
  *keeping* does not find *Timekeeping*.
* ``find_models`` and ``find_menus`` do not reduce a word of three letters:
  *OTs* does not find *OT*.
* ``find_models`` and ``find_menus`` form singulars by spelling alone:
  *cookies* does not find *Cookie*, nor *statuses* or *analyses* *Status* or
  *Analysis*.
* ``find_models`` never matches the fields every model has by label, also
  where a model labels one otherwise, such as ``create_date`` as *Creation
  Date*.
* ``do`` is a common word ``find_models`` and ``find_menus`` leave out, also
  where it stands for a delivery order.

**Known limits of masked names**

* A former name of a record, after a rename, is matched only where it is
  the message's own ``record_name``; a text that holds it otherwise keeps
  it. An activity's notice keeps no ``record_name`` and takes its subject
  from the activity's copy of the name, so it keeps a denied code the record
  has since lost.
* The name of a record the message's record linked when the message was
  written, and links no longer, stays.
* A name reached through lines stays, as an order line's product in the
  order's chatter: only the record's own stored many2one links count.
* Only a whole name is matched: a text that holds part of one, as a text
  cut short does, keeps that part.
* An SMS's body keeps the names its message's text masks.
* A calendar event created from an activity without a summary is named
  after the activity's record, and keeps that name.
* A mail alias address, which may be built from a record's name, stays, and
  so does the address part of a ``reply_to``.
* A distinct count of a copy or of a text that may hold one is not refused.
* An attachment's own name stays: a report's file named after its record,
  and a file name a user typed.
* A live chat channel's name, which Odoo writes from the visitor's and the
  operator's names, stays.
* A queue job's result stays as written.
* Filters and sorts leave out or refuse more rows than the display masks:
  those naming a record with a denied source of its name set where the name
  does not show it (a contact whose name shows its VAT number only under a
  context key), every message on a record that links a record whose name is
  masked, and a copy that differs from the record's stored name, as a
  product variant's with its attributes.
* A sort by a link into a model whose names are masked is not refused: it
  orders the rows by that model's own order, by name where it sorts by
  name.
* A call over a whole table without a term that narrows it, such as
  grouping every mail by subject, checks each row and can reach the tools'
  time limit (``tool_seconds``).
* The first tool call of a worker builds caches over every field of every
  model (the links into masked names, the copies of names and of message
  texts); the next calls reuse them.
