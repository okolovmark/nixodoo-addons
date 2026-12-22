The module needs no settings. Give each user one of these groups of Odoo's
accounting app:

=============== ======================================= =====================
Role            Group                                   Technical name
=============== ======================================= =====================
Billing user    Billing                                 ``account.group_account_invoice``
Read-only user  Show Accounting Features - Readonly     ``account.group_account_readonly``
Accountant      Show Full Accounting Features           ``account.group_account_user``
Adviser         Billing Administrator                   ``account.group_account_manager``
=============== ======================================= =====================

* The groups *Show Full Accounting Features* and *Show Accounting Features -
  Readonly* are technical groups. To see them on the user form, turn on the
  developer mode.
* To let a user see and link tasks, also give them Project / User rights.
* Add each person who makes decisions as a contact. They need no user
  account.
