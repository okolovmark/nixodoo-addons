A company keeps its accounting decisions as records
(``account.decision``): the question, the current practice, what was
decided, by whom and from which day. A decision has a key such as
``ACD-12``, a status that moves forward only, the accounts it concerns, an
example entry and a chatter. Accountants write the open questions. Advisers
(Billing Administrators) record what was decided. All billing and accounting
users can read the decisions and comment.

**Fields other systems read**

Readers outside Odoo rely on these field names and on the state values
``open``, ``decided`` and ``replaced``.

====================== ======================================================
Field                  Content
====================== ======================================================
``key``                ``ACD-<number>``, stored and unique
``name``               The title
``company_id``         The company the decision belongs to
``state``              ``open``, ``decided`` or ``replaced``
``question``           The question, in HTML
``current_practice``   What is done until a decision is made, in HTML
``decision``           What was decided, in HTML
``body_markdown``      The whole decision as one stored Markdown text
``decided_by_id``      The contact who made the decision
``date_decided``       The day the decision was made
``date_start``         The first document date the decision applies to
``date_end``           The last document date it applies to, set when the
                       decision is replaced
``account_ids``        The accounts the decision concerns
``example_move_id``    A journal entry or invoice booked as decided
``task_ids``           The linked tasks, for project users only
``replaced_by_id``     The decision that replaces this one
``replaces_ids``       The decisions this one replaces directly
``is_never_applied``   Whether the decision was replaced from its start date
                       or an earlier day; computed, not stored
====================== ======================================================

``body_markdown`` can be read on its own, for example by an AI agent. Its
labels are in English. Its section *What Applies* says which document dates
the decision covers and names the decisions before and after it. Odoo writes
this text, and a write of it is refused.

**Keys**

* One sequence numbers the decisions of all companies. A user who reads one
  company can see gaps.
* Odoo gives the key. Nobody chooses or changes it, an import included.
* The number of a deleted question is not issued again.
* The display name is ``<key> - <title>``. A search by name finds decisions
  by key or title.

**States**

A decision moves from Open Question to Decided, then to Replaced, never
back. ``readme/account_decision_states.puml`` draws the states.

============= ======================== ======================================
State         Required                 What can change
============= ======================== ======================================
Open Question Question, Current        Accountants and Advisers change the
              Practice                 title, company, texts and links. Only
                                       Advisers fill in the decision, the
                                       decider and the dates, and delete.
Decided       Decision, Decided by,    Advisers change the title, texts,
              Decision Date, Start     accounts, example entry and tasks.
              Date                     Company, decider and both dates are
                                       locked.
Replaced      Set by *Replace*         Nothing. The decision stays readable.
============= ======================== ======================================

* An Adviser can file a decision as Decided at once. Its Question and
  Current Practice can then stay empty.
* Only an open question can be deleted.
* A contact, account or journal entry that a decision names cannot be
  deleted.

**Replacing a decision**

* A Decided decision is replaced by another Decided decision of the same
  company. It becomes Replaced at once, also when the new one starts later.
* Its Valid Until is the day before the Start Date of the new decision. It
  still applies to documents dated up to that day.
* A decision whose replacement starts on or before its own Start Date never
  applied. The form and the Markdown text say so.
* The new decision can start before the last day of older decisions in the
  chain. Each older decision that ends on or after the new start then also
  ends the day before it. A last day only moves earlier.

An example: A starts on 1 January. B replaces it from 1 July, so A is valid
until 30 June. C then replaces B from 1 May. B never applied, and A is now
valid until 30 April. The chatter of A names C as the reason.

**Chatter**

* Each change of a decision is logged in every state, with the value before
  and after. Texts and accounts show both versions in full.
* A change of the linked tasks is logged as *Tasks changed*, without their
  names. A reader of the decision may have no right to the tasks.
* An import logs its changes too.

**Access**

* Billing and read-only accounting users read and comment. Accountants also
  write open questions. Advisers do everything a state allows. The rights of
  each group are in *Usage*.
* A user finds only the decisions of the companies selected in the company
  switcher.
* The accounts and the example entry belong to the company of the decision.
* Only project users see the linked tasks.

**Reading requests**

* *Ask to Read* gives each named reader a **To Read** activity, which the
  top bar shows. A reader who has an open request does not get a second one.
* If a named user cannot open the decision, nobody is asked. The message
  names the user and the reason.
* Only the reader marks the decision as read. The reader or the person who
  asked can cancel the request. Nobody can move it to another user.
* A request changes nothing about the decision: it applies from its Start
  Date, whoever has read it.

**Links to tasks**

A decision links to the tasks it concerns. The link is made on the decision
and follows the rules of its state. The task shows its decisions on a
read-only tab.

The design record is
``docs/adr/0023-accounting-decisions-are-records-of-a-company-replaced-forward-only.md``
in this repository.
