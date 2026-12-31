# Change log

What changed in Grovewell Trackers with each upload, newest first. The code after each date is GitHub's own reference for that upload.

## 31 December 2026

- **build 31i**: Settings is tidied up: Everything and each tracker are listed down the side, every setting is one line that opens, and an info icon explains each one. New settings: how soon Home warns about an expiry date, rows per page, order of rows, name and colour, and what counts as Done. Backups show the last five until you ask for more.
- **build 31h**: Filter by in every tracker: pick a landlord, status, what's outstanding, expired, expiring by a date and more, and combine them. It replaces the All, To do, Waiting, Done and Expired buttons.
- **build 31g**: Email templates open as a list to pick from, and have moved into Settings: every tracker's emails on the Settings page, and one tracker's own from its Settings menu. Everyone can open Settings now, but only admins see anything besides the emails.
- **build 31f**: Each Right to Rent document can have its own default expiry date, set by an admin.
- **build 31e**: The NEW label shows in full on narrower screens.
- **build 31d**: One chase period for every tracker. Tables fit any screen width without sideways scrolling; columns that don't fit are tucked away with a Show them button.
- **build 31c**: Changing the chaser days now shows Save and Cancel, in each tracker and on the Settings page.
- **build 31b**: Blank dates say Add date when you point at them. Everything on an N/A row is locked except its Stage, which takes N/A off. The highlight on "chased" no longer covers the chaser bar.
- **build 31a**: How long to wait before a chaser is due is now set in Settings, or in the Settings menu on each tracker, and saves by itself. Licensing can note a chase.

## 30 December 2026

- **build 30q**: Anything you can click highlights the same pale blue in every section. A small bar under each emailed step shows how close the next chaser is: green, orange, then red when it is due. Chases can be noted in Licensing too.
- **build 30p**: The Help icon has the dot under its question mark again.
- **build 30o**: Right to Rent has a Document line under the expiry date (UK passport, share code and so on). Picking UK passport fills in 31/12/2036, and asks before replacing a different date.
- **build 30n**: Right to Rent shows the tenant and the property in one column, with the tenant on top. Each can still be searched, sorted and edited on its own.
- **build 30m**: Home has a search bar that looks in every tracker. Worth checking is now Needs attention. How it works is now Help, with its own search and answers for the everyday jobs.
- **build 30l**: Finished steps are a rounded green outline with a tick, and the date if there is one. A tick with no date offers Add date when you point at it. Every Stage is now a coloured dot and plain text, Done included.
- **build 30k**: On 10ninety no longer highlights when you hover over it, because there is no date to change.
- **build 30j**: Home only says a finished row needs renewing once its expiry date has passed, and lists the ones that run out in the next 60 days separately. On 10ninety shows Done with no date. The steps on an N/A row are locked until N/A is taken off.
- **build 30i**: The × on the Outstanding box now closes it. Taking something off the list is a separate Remove, with Undo. The last step is called On 10ninety in Right to Rent, Landlord Insurance and Supplier Insurance.
- **build 30h**: Licensing steps are now Landlord emailed, Consent given, Started, Submitted and Licence received, plus an Outstanding list for a fee, documents or anything else still needed. Old document and fee ticks are kept in the change history.
- **build 30g**: Clicking a step now only switches it between done and blank. A step left blank is skipped once a later one is ticked. A whole row can still be marked N/A.
- **build 30f**: Finished steps and a finished Stage are green again, and a finished step with no date just says Done. Expiry dates are green while in date and red once passed.
- **build 30e**: The last sync date on Home is written like every other date.
- **build 30d**: Calmer rows in every tracker. The Stage is plain text with a small coloured dot, only the step to do now stands out, later steps are a dash, and expiry dates turn red only once they have passed. A row marked N/A is grey all the way across. The untenanted label is gone from Landlord Insurance and Licensing. In Right to Rent a property can be added before it has a tenant. You can set your own default number of rows a page.
- **build 30c**: Home is a table: one row per section with a progress bar, then To do, Waiting, Done and Expired, each with its meaning under the heading. Click a number to see just those rows. The greeting and sentences are gone. The first button above each tracker now says "To do", the same as Home.
- **16:30, build 30b**: Home is simpler: one list of what needs doing, with the 10ninety update underneath. Clearer wording throughout: steps show "To do", "Waiting" or a dash, "Due again" is now "Renew", and menu choices say what they do. Every tracker opens at 20 rows a page, with 10, 50, 100, 250 or All to pick from, and goes back to 20 each time.
- **16:14, build 30a**: A property with no tenant can be marked as untenanted from its row menu. A tag shows beside the address, and one click removes it once it's let. Search for "untenanted" to see them all.

## 29 December 2026

- **19:03, build 29m**: The reason for marking a row N/A goes into its notes, not under the stage. N/A rows keep their normal place in the list, unless you choose to send them to the bottom with the finished rows.
- **18:55, build 29l**: Any row in any section can be marked N/A when nothing is needed, from its Stage, its menu, or for several rows at once. It stays in the list, off the to-do list and with no reminders, and can be put back.
- **18:29, build 29k**: When the 10ninety sync finishes, its box stays on screen with a button that takes you to the results. Later expiry dates now come through for suppliers too. A Licensing import no longer offers a note the row already has when only the spacing differs. Includes 29j.
- **17:43, build 29i** (acb135b): Fixed the 10ninety sync so later expiry dates for insurance, licences and suppliers are asked for correctly.
- **17:34, build 29h** (ce09268): Choose how many rows show on a page (50, 100, 250 or all). The scroll bar no longer flickers while a long list saves, and is slimmer. Tables line up with the bar above. "New at top" jumps to the top. Includes 29g.
- **17:21, build 29f** (e2a54c3): The sync now finds every tenant in a joint tenancy and shows each one's actual check. Dates in CSV imports are read as day/month, as typed.
- **17:13, build 29e** (819b4cb): First attempt at finding joint tenants in the sync. Replaced by 29f.
- **16:47, build 29d** (c03f720): Made easier for a first-time user. Stages say what to do next and explain themselves when clicked. Home lists the jobs that need doing. Added a "How it works" page.
- **16:32, build 29c** (3a812b8): Ended tenancies and properties go to their own Ended list in every section, are kept for good and can be brought back. Ending a property offers its rows in the other sections too. An import asks before bringing back something that ended. Includes 29b.
- **16:24, build 29a** (3a3398c): Same column order and date style in every section, and less repeated information.

## 22 December 2026

- **17:45, build 22z2** (54162d5): "Snap columns to fit" is always shown. Red links stay red when pointed at. Includes 22z.
- **17:43, build 22y** (cd61280): Rows no longer move or vanish when ticked or edited. Removing a tick can be undone. Finishing an expired row asks for the new expiry date. Imports open over the sync page. Includes 22w and 22x.
- **17:26, build 22v** (3231b5e): Emails open in Outlook ready written. New import review showing only what would change, with a tick for each change. New Licensing steps. Clicking a recent change opens its row. Includes 22p to 22u; sending emails from inside the app (22u) was dropped before this upload.
- **16:47, build 22o** (9904967): Everyone can set their own email signature (later replaced by Outlook's own). A click outside an edit box closes it without saving. Includes 22n.
- **16:36, build 22m** (662aad6): Steps show as chips with the date inside. Softer table heading. Columns sized to what's in them. Includes 22l.
- **16:28, build 22k** (557a771): Edit boxes open over the cell, so the text stays where it was.
- **16:24, build 22j** (8ebb7d9): Filter buttons with counts at the top of each section, and one Settings menu. Simpler Home cards. The sync asks 10ninety for later expiry dates. Includes 22g to 22i.
- **15:59, build 22f** (d8890fb): Clearer rules for finished, "Not received" and "N/A" rows. A coloured line marks each section. The Summary panel starts closed. Includes 22d and 22e.
- **15:46, build 22c** (1b2f5f6): Stage and Expired shown separately. Same headings and wording in every section. Recently finished rows aren't wrongly marked as due again. Includes 22b.

## 21 December 2026

- **16:49, build 21u** (2ab4993): Right-click a column heading to hide or delete it. "Completed last" holds however the list is sorted.
- **16:45, build 21t** (d3ca640): Long lists appear faster. All rows are the same height. Three-click sorting on headings. Summary panel in every section with steps.
- **16:31, build 21n** (fd8cbbf): Easier date typing: slashes go in by themselves, and one part can be changed on its own.
- **16:26, build 21m** (e2eeeb0): Slim side menu that slides open. Stages in plain words.
- **16:19, build 21l** (fa5bacf): New page layout for sections. "New", "Due again" and "Expired" labels moved into the Stage column.
- **16:09, build 21i** (060d9db): Steps shown as named chips with the date underneath. Names and addresses keep a readable width.
- **15:44, build 21f** (f918e18): New Stage column showing where each row is. Progress wheels and a sync line on Home. Rows stay white. Dates can be worked out from other dates.
- **15:20, build 21d** (1afa1fa): "Needs a look" on Home. Routine tidying after each import. Adjustable gap for dates worked out automatically. Licence notes come across from 10ninety.

## 17 December 2026

- **17:05, build 17g** (ea727a3): Lists on Home can be made taller or shorter, and the size is remembered.
- **17:01, build 17f** (b8526f2): Sync results are kept until every section has been reviewed.
- **16:52, build 17d** (7ef581a): The page updates itself when a new version is uploaded. Home cards all laid out the same way.
- **16:45** (7947459): Small tidy-up: new sections are added from Settings only.
- **16:40** (4e49ecd): First version of "Sync to GWt", which reads 10ninety from a bookmark.
- **16:30** (f7eb126): The same contact icons in every section.
- **16:23** (ad2d1e2): Phone and email moved into one Contact column. Column widths favour names and addresses.
- **16:10** (44ed019): Softer section colours.
- **15:42** (827c757): Row menu tidied, with a sub-menu for ignoring.
- **15:35** (980290d): Row menu grouped by kind of action.
- **15:31** (7f2e4d5): Subtle colour for each section across the app.

## 16 December 2026

- **17:34** (889137d): Adjusted the Licensing icon.
- **17:33** (12e6239): Added the Licensing icon.
- **17:28** (22e76b2): Dates that follow other dates update themselves. Licence type and notes are read from imports.
- **17:16** (33967a6): Dates get their slashes as you type.
- **17:12** (5025f27): A finished row stays green after it expires, with an Expired label.
- **17:10** (6094e39): Built-in calendar for dates. One Expired label everywhere.
- **17:06** (1832344): Emails open already written. Rows you came to see are highlighted.
- **16:53** (7cd9058): Short one-line column headings.
- **16:46** (2a88ea0): Every follow-up is recorded with its date. Separate email wording for renewals.
- **15:48** (09ca450): Email templates and chasers, for one row or several at once.
- **15:28** (7fbf434): Every page has its own link, so Back, Forward and opening in a new tab work.

## 15 December 2026

- **16:39** (11f719d): Renewals: a finished row can start again, with the old round kept in its history.
- **16:27** (57f1ab8): Follow-ups no longer count towards a row's progress.
- **16:15** (d3bcdf2): Added rule settings and "Completed last".
- **15:58** (ace141f): Columns share out the width of the screen. Addresses can be shortened.
- **15:52** (a1754e6): Set the answer for all uncertain import rows at once.
- **15:46** (640763c): Search copes with typing mistakes. Files can be dragged in to import.
- **15:42** (1f4c0e9): Each visit starts at the top with the normal filters.
- **15:34** (23de576): Steps for exporting from 10ninety, section by section. Better matching of the same name written differently.
- **15:28** (03829ff): Home greeting, and a reminder when a section is due a fresh import.
- **15:19** (86862a0): Changes made together are shown as one line in the history.
- **15:06** (021adbd): Outside code libraries are now kept with the site.
- **15:03** (3c3c89a): Repeat upload, nothing changed.
- **15:02** (169598a): Edited rows stay on screen. Folder names for a landlord. Phone numbers keep their first 0 when imported.
- **14:39** (4d6cc86): The app icon and section names on the sign-in page and side menu.

## 14 December 2026

- **17:39** (e20085b): Improved the app icon.
- **17:37** (5feb175): Added the app icon.
- **17:33** (79e1518): Imports also match by email address, and only fill in blanks unless told otherwise.
- **17:06** (30d1421): Search shows which columns the words were found in.
- **16:45** (4351db7): Added Home, the audit trail, comments, undo, changing many rows at once, duplicates and Settings.
- **16:19** (ae014ad): First version.
