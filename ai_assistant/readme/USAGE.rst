**About one record.** Open it, click *Ask AI* in its chatter, after *Log
note* (a wand icon on a phone), write the question and click *Ask*. The
question shows in the chatter at once and the answer note follows when it is
written, as a reply to the question that opens by quoting the asker and the
question, so two answers on one record are not mixed up. React with a thumbs-up
or thumbs-down on the answer to rate it. A later question on the same record
sees the record's last 10 answered Ask AI questions with their latest answers,
so a follow-up may build on them. Everyone who can see the
record sees both notes. If, when the answer is due, you no longer have
access to the AI Assistant or to the record, nothing is posted: a
notification tells you alone that the question was not answered.

**About anything else.** Open the *AI Assistant* app, or click the
magic-wand icon in the systray to ask about the screen you are on without
leaving it; on a phone the app shows the list of conversations and a
conversation in turn. Ask in any language. The AI Assistant reads what you
could look up yourself in Odoo, less the AI deny list; when it says it cannot
see something, the data is outside what you may read or on the deny list. Ask
it where a screen, menu or report is: it finds the menu, says whether you
can open it and, when you cannot, which groups or roles open it. If you
lose the AI Assistant while a question waits, the refusal shows in place of
its answer.

**AI reports.** In the app, ask for a report, a chart or a table to keep.
The answer shows a card that opens the report; *My reports* lists your
reports and those shared with you. To change one, ask for the change in its
conversation: the AI Assistant saves a revised version as a new report. In a
report, *Refresh* computes the figures again from today's data (the written
conclusions stay as they were; when a model the report reads is no longer
installed, it says so and the report keeps its data), *Share* shows it to
chosen colleagues, *Export* downloads its data as xlsx, and the bin deletes it,
for everyone it is shared with.

**In a mode.** A mode another module adds opens from that module's menu
and lists only its own conversations. A new chat may show what the mode
does, the steps to follow and example questions: click one to put it in the
composer, then edit or send it. A link under them opens a page about the
mode in a new tab. When the mode reads files, attach one with
the paperclip before you send: a file of another type or over the mode's
size is refused when you pick it, and the file stays with the question
while it is sent. When its tools keep a draft, the draft's form shows
beside the chat; on a phone, switch between them with *Chat* and *Draft*.
Edit the draft there: your changes are saved before you send or retry a
question and before you leave the draft. When they cannot be saved you
stay on the draft to correct or discard them, and a question you send or
retry stays unsent; on a phone the draft takes the screen. Where the server
refuses the save, *Discard changes* in its dialog sends the question against
the draft as stored; closing the dialog is *Stay here*. While your changes
are saved, by the app, by you or by Odoo as you leave the browser tab, the
draft takes no input, and when it then reloads, none until it shows again.
When the assistant changes the draft while you have unsaved changes, a
dialog is open or a button of the form is still at work, your form stays
as it is under *The assistant may have changed this draft.*: *Show* saves
your changes and shows the new draft, and so does your own *Save*;
*Discard* shows it too. A draft that cannot be opened, deleted or refused
by the server, says so in place of its form; one that fails to load
otherwise, as on a lost connection, says only that it could not be opened,
beside Odoo's own message. In a mode that asks a single model, *Retry*
under your latest question, when the model did not answer it, asks it again
with its file.

**A new answer to your question.** When an administrator has the AI
Assistant answer one of your questions again, you are notified in Odoo
(*Notifications* in the messaging menu) or by email. On a record the new
answer is a note in reply to your question, opening with *New answer to the
question of*. In the app it shows in the conversation, opening with *New
answer to your question of* and the question; *Open it in the AI
Assistant*, the mail's *View* button and the notification open the app on
that conversation. Rate it as any
answer.

**Review (administrators).** *Review > To Review* lists the answers that
got a thumbs-down, were not covered or were not answered, until they are
closed. Each is a candidate for a README fix, since ``module_docs`` serves
the READMEs as deployed. Open one to read its question, answer, attempts
and cost, with a link to its AI conversation. Click *Fixed* once the README
or the code is corrected, or *Dismiss* when there is nothing to correct;
both also work on a selection in the list. Once the fix is deployed, *Send
new answer* asks the AI Assistant the question again as its asker, who is
notified of the new answer; the answer is marked *Fixed* at the same time
if it is still to review. The weekly digest mail lists every answer still
to review, those of the last 7 days marked *New*, each with a *Review*
link to it. *Review > Assistant Answers* holds every question (filters *Not
helpful*, *Not covered*, *Unavailable*, *Pending*, *To Review*, *Fixed*,
*Dismissed*); *Review > Tool Calls* (filters *Denied*, *Errors*) shows what
each answer looked up. *Configuration > Settings* sets the AI Assistant.
