// ── MDM Service Worker — offline-first ──────────────────────────────────────
// Registered from same origin (not blob URL) so Android Chrome can
// intercept navigation requests and serve the shell when offline.
//
// Strategy:
//   navigate requests  → network-first (always try latest; fall back to cache)
//   Google Fonts       → cache-first (stale-while-revalidate)
//   Firebase REST      → network-only (never cache auth/data requests)
//   everything else    → pass-through (network only)
//
// Update flow:
//   1. New SW installs → skipWaiting() fires immediately (always)
//   2. activate purges old caches → clients.claim() takes over all tabs
//   3. SW posts { type:'NEW_VERSION', version:CACHE } to every open tab
//   4. index.html listener (v0.4.9): Median and browser alike → opens the new-version box (Later / Update now).
//                           NOTHING reloads by itself; Update now first saves the work (drafts, waiting cloud push, typed text), then reloads.
//
// Median note:
//   Median's webview caches the HTML shell independently of the SW cache.
//   To guarantee Median users always get the latest version:
//   - index.html stamps every URL with ?_mv=<VERSION> and forces a reload
//     if the stamp is missing or outdated (medianUpdateCheck IIFE).
//   - The SW strips _mv from cache keys so ?_mv=mdm-v22 and the bare URL
//     resolve to the same cached entry — no double-fetching.
//   - On activate the SW posts NEW_VERSION → index.html opens the new-version box;
//     when Update now is tapped (after the work is saved) it clears the webview
//     cache and navigates to the stamped URL.
//
// Current version: v0.6.2 (2026-12-19) — Contacts step 13: tests and release (index.html version stamp, sw.js, contacts_release_test.js, run_contacts_tests.js; NO app code changed; pos.html, sales.js, returns.js, shifts.js, gate.js and database_rules.json unchanged)
//   - WHY: the Contacts plan (steps 1-12) is done; steps 11 and 12 had no tests in contacts_test.js, and nothing checked that the till and the main app still agree once contacts can be merged.
//   - NEW contacts_release_test.js (79 checks; run: node contacts_release_test.js, with index.html, pos.html and sw.js beside it; it cuts the real functions out of both files):
//       (1) STEP 11 (had no tests): the WhatsApp number tidied and saved, the same number as the phone not stored twice, an unreadable new one refused with its own message, an old unreadable one kept when another field is edited, an emptied box removes it,
//           empty business name / delivery address not stored, the audit line names the fields and never holds the number or the address, the WhatsApp link choice (own number, fallback to the phone, none, another country), the details list for a customer and a
//           supplier (and a business name with markup shown as text), search by business name, contact person and WhatsApp number.
//       (2) TILL = MAIN APP: pos.html customerOwes() against the main app's _ctBalOf() on 300 random sets of books (6,451 customer balances: legacy and upgraded contacts, cut-offs by date and by entry moment, credit, part-paid and paid records, pending and rejected
//           entries, payments in and out, voided payments), at the start, after a random merge, after credit sales and payments still saved under the OLD id, and after Undo merge. They agree to the ngwee. The till's credit check uses the combined balance after a merge.
//           (The till's OWN sales come from sales.js, which this file does not load; contacts_test.js runs that part.)
//       (3) MERGE: on the same random books, customer and supplier merges: the kept balance is the two balances added, the merged-away contact shows none, no merge rolled itself back, Undo merge puts both balances back.
//       (4) RELEASE GATE: one version in sw.js CACHE, index.html SW_VERSION and this header; every script block in index.html and pos.html and sw.js parses; every BEGIN/END marker for Contacts has its pair; every export column is read back by the import under the
//           same field; the till and the app both read mergedFrom; no test file is in the precache list. Each check was shown to fail when the code it guards is broken on purpose.
//   - NEW run_contacts_tests.js: one command (node run_contacts_tests.js) runs contacts_test.js (if it is in the folder), contacts_import_test.js and contacts_release_test.js, says READY or NOT READY, and prints the phone checks below. contacts_test.js was NOT in the files this was
//     made from, so it was not run: run the runner where contacts_test.js lives before shipping.
//   - BEFORE A SHOP GETS THE CONTACTS PLAN (phones only; see the list the runner prints): two phones on one depot update; add / edit / archive / restore / delete-blocked; a credit sale at the till and Record payment (the same balance in the app); a sale over the credit limit warns;
//     statement PDF and WhatsApp, reminder; import a 3-row CSV (one duplicate, one bad row), export and import it again; the phone's contact picker; merge two customers with a credit sale and a payment each (the sum on BOTH phones) then Undo merge; add a contact and a payment offline.
//   - KNOWN LIMITS OF THE WHOLE PLAN (so nobody is surprised): (1) update every phone before anyone merges (a phone on v0.5.9 or older does not know mergedFrom); (2) records keep the old contact's name; (3) a merge joins two contacts of the same type only, and a contact that already
//     holds merged ones cannot be merged into another; (4) Undo merge puts the kept contact's opening balance back to what it was AT THE MERGE: an opening balance edited by hand after the merge is lost by the undo; (5) the phone contact picker gives one number and one email per person;
//     (6) an opening balance in an imported file is taken as typed, with no check against records; (7) Excel files must be saved as CSV first (2 MB, 2000 rows); (8) the till's balance knows only what its own phone holds.
// Previous version: v0.6.1 (2026-12-19) — Contacts step 12, tested: fixes found while testing v0.6.0 (index.html, sw.js, contacts_import_test.js; pos.html, sales.js, returns.js, shifts.js, gate.js and database_rules.json unchanged)
//   - TESTS: contacts_import_test.js (new, run with: node contacts_import_test.js, with index.html beside it) cuts the real import, export, ledger and merge code out of index.html and checks it: money and date reading, one row to one contact, CSV
//     column names, the export-then-import round trip, the preview (duplicates, errors, the plan limit), commit, merge (customers and suppliers, with a till-style credit sale, a part-paid sale, a payment, a voided payment, a pending sale and a cut-off date), a record
//     still saved under the old id, two merges into one contact, Undo merge, and every refusal. 138 checks pass; deliberate breaks of the code (alias, merge opening balance, usage count, undo, duplicate check, plan limit) were each caught. The Restore guard is checked too.
//   - FIX 1: Contacts > Export CSV wrote the Type column as customer / supplier; it now writes Customer / Supplier, the words the import template uses (the import reads either).
//   - FIX 2: restoreContact() now refuses a contact that was merged into another and says how to bring it back (Undo merge on the kept contact). The contact page already hid Restore for it; this closes the last way in.
//   - STILL NOT TRIED ON A DEVICE: the file picker, the phone's contact picker (Chrome on Android over https only), the screens and the password box. Before a shop gets it: import a 3-row file, merge two test contacts that have credit sales and a payment, check the balance before and after (it must be the sum), then Undo merge.
//   - KNOWN LIMITS: unchanged from v0.6.0 (update every phone before anyone merges; records keep the old name; no merge across types; the contact picker gives one number and one email per person; an imported opening balance is taken as typed).
// Previous version: v0.6.0 (2026-12-19) — Contacts step 12: complete CSV export, import (CSV and the phone's contact picker) and merge of duplicates (index.html, pos.html, sw.js; NO new file; NO database_rules.json change; sales.js, returns.js, shifts.js and gate.js unchanged)
//   - WHY: the CSV export left out the supplier fields, the wholesale level and the credit terms; contacts could only be added one by one; and two entries for the same person or business could not be joined.
//   - EXPORT: Contacts > Export CSV has every field: Type, Name, Business name, Contact person, Phone, WhatsApp, Email, Address, Delivery address, TPIN, Notes, Balance, Opening balance, Opening date, Status, Price level, Credit limit, Payment terms, Category, Lead time, Bank details, Rating, Added. Balance is worked out and NOT read back by the import. A contact that was merged away is left out.
//   - IMPORT (Contacts tab, Import button, also on the empty tab): a CSV file (Excel files: save as CSV first; up to 2 MB and 2000 rows) or the phone's own contacts where the browser has the contact picker (Chrome on Android over https; not in a WebView). Column names are read loosely (Phone, Mobile, Tel; Company, Business; TPIN, Tax number). A file with only a Balance column uses it as the opening balance.
//     ALWAYS A PREVIEW: Ready to add / Look like duplicates (same name and type, or same phone; skipped unless ticked) / Cannot be added (no name, a Type that is not Customer or Supplier, an opening balance that is not a number: listed by row). A phone, WhatsApp or email that cannot be read is KEPT AS TYPED (no Call, WhatsApp or Email button until it is fixed); an unreadable opening date, credit limit, terms, lead time or rating is left empty. The plan's contact limit is respected. One audit line: CREATE "Contact import".
//   - MERGE (contact page > Merge…, or Duplicates in the tab, which lists pairs with the same name or phone): Admin password. Records are NOT rewritten: the kept contact lists the other's id in mergedFrom, and the ledger index, the linked-record count and the till's balance (customerOwes) count those ids too. The other contact stays, archived, with mergedInto, and shows no balance of its own. Its details fill the kept contact's EMPTY fields (it never overwrites); its notes are added.
//     THE BALANCE: the kept contact's opening balance is set so that its balance = the two balances added together (the records of both are counted from the kept contact's own opening cut-off, and the opening balance absorbs the difference). The merge checks this after it is done and UNDOES ITSELF if it does not hold. The statement shows that combined opening balance.
//     UNDO: Undo merge on the kept contact's page (Admin password) puts its opening balance back and brings the other contact back. Only the latest merge of a contact can be undone. Audit: EDIT "Contact merge" with the records and the balances.
//   - NOT CHANGED: the Add and Edit contact form, credit limit and terms, Record payment, statements, reminders, the Receive and Issue forms, sync (the new fields are plain properties; rows are not touched).
//   - KNOWN LIMITS: (1) UPDATE EVERY PHONE BEFORE ANYONE MERGES. A phone still on v0.5.9 or older does not know mergedFrom: it counts the kept contact's balance without the merged contact's records, so its balance is wrong by those, and editing the kept contact there drops the merge links. (2) Records keep the old contact's id and name (a till sale cannot be changed), so a screen that shows the name saved on a record still shows the old name. (3) Merging does not combine two different types, and a contact that already holds merged ones cannot be merged INTO another: keep that one instead. (4) The phone contact picker returns the first number and email of each person; other numbers are put in the notes. (5) An opening balance in a file is taken as typed, with no check against records.
//   - NOT CHECKED ON A DEVICE, AND TESTS: made without contacts_test.js, so no test was added or run, and the import, the contact picker and the merge were not tried on a phone. Before this goes to a shop: import a small file, merge two test contacts that have credit sales and a payment, check the balance before and after (it must be the sum), then Undo merge. Cases to write: _ctImpBuild and _ctImpNum, the preview counts, _ctCsvRows round trip, the merged balance equals the sum (customer and supplier, with a till sale and a payment), undo restores the opening balance, _contactUsage and customerOwes with mergedFrom.
// Previous version: v0.5.9 (2026-12-19) — Contacts step 11: richer customer details (index.html, pos.html, sw.js; NO new file; NO database_rules.json change; sales.js, returns.js, shifts.js and gate.js unchanged)
//   - WHY: a customer could only have a name, phone, email and address. Business name, contact person and TPIN were suppliers-only, and there was no place for a WhatsApp number that is not the phone or for a delivery address.
//   - THE FIELDS (Edit contact, a MORE DETAILS group for customers AND suppliers): BUSINESS NAME (businessName), CONTACT PERSON (contactPerson), WHATSAPP NUMBER (whatsapp), TPIN (taxNumber, the key suppliers already used) and DELIVERY ADDRESS (deliveryAddress).
//     A supplier keeps its own box (Category, Payment terms, Lead time, Bank details, Rating); Contact person and TPIN moved out of it, same ids and same saved keys, so no saved supplier changes. Empty businessName, whatsapp and deliveryAddress are not stored.
//   - WHATSAPP NUMBER: tidied and checked like the phone (+260 977 123 456, or + and a country code); an old unreadable one is kept when only something else is edited; the same number as the phone is not stored twice.
//     The WhatsApp button, the WhatsApp statement and the reminder open on it. With none, they use the phone as before. Call uses the phone (or the WhatsApp number when there is no phone).
//   - SHOWN: the contact page lists Business, WhatsApp, Delivery address, Contact person and TPIN for a customer as well; the list row shows the business name beside the phone; the PDF statement header shows Business and Delivery address; the till's customer list shows the business name in brackets.
//   - SEARCH: finds a contact by its business name, contact person or WhatsApp number as well (the placeholder text is unchanged).
//   - AUDIT: an edit of the new fields is logged by field name only (Business name, WhatsApp, Delivery address), never the number or the address, like the phone and email.
//   - NOT CHANGED: balances, the ledger, credit limit and terms, Record payment, the CSV export (step 12 adds these fields to it), duplicate warnings (still name and phone), the Receive and Issue forms, sync (the new fields are plain properties of the contact).
//   - NOT CHECKED ON A DEVICE, AND TESTS: contacts_test.js was not available when this was made, so no test was added or run; the step 11 cases still need writing (tidy and save of the WhatsApp number, the WhatsApp link choice, the details list for a customer, search by business name, the audit line).
//   - ALSO IN THIS DOWNLOAD SINCE v0.5.3 (not listed before): v0.5.4 cloud sync fixes (token renewal retried and no password box on a weak signal, the login list sent only when it changed, a pull marks the data as newer for the till); v0.5.5 and v0.5.7 Keep cloud connected (on by default, Settings and the till); v0.5.6 cashier till: first pull before the till opens and Refresh customers; v0.5.8 till upload and download icons and last-synced pills.
// Previous version: v0.5.3 (2026-12-19) — Contacts step 10: credit limit and payment terms for customers, and a warning at the till (index.html, pos.html, sw.js; NO new file; NO database_rules.json change; sales.js, returns.js, shifts.js and gate.js unchanged)
//   - WHY: only suppliers had payment terms, and nothing watched how much a customer owed: the till put any balance on account for anyone. A customer now has a credit limit and payment terms, the till warns before a sale goes over, and the contact page shows what is past due.
//   - THE FIELDS (Edit contact, customers only): CREDIT LIMIT, the most they may owe (empty = no limit, 0 = no credit, otherwise a number from 0 up; saved as creditLimit) and PAYMENT TERMS (Not set, Cash only (no credit), Net 7, 14, 30 or 60 days; saved as paymentTerms, the field suppliers already use, with the new key '60days'). A supplier keeps its own list (Cash on Delivery, Net 7 / 14 / 30, Prepaid, Credit Account) and never has a limit. Turning a customer into a supplier drops the limit. A limit that is not a number, is below 0 or above 1,000,000,000 is refused before the duplicate question, with the cursor in the box.
//   - AT THE TILL (pos.html): when a sale puts a balance on a customer's account, the payment screen shows a line under the customer. Inside the limit it reads "After this sale X owes K... (credit limit K...)" (only when there is a limit). Over it, or for a cash only customer, it is a warning in words ("X owes K800.00 now. This sale puts K300.00 on account, so the balance would be K1100.00, against a credit limit of K1000.00: K100.00 over."). Tapping Complete then asks "Sell on credit anyway?" with Sell on credit / Go back. Landing exactly on the limit is not over. Nothing is asked for a sale paid in full, for a practice sale, or for a customer with no limit and ordinary terms. A second tap while the question is open does nothing; if the payment screen was closed, another sale started saving, or the total changed while it was open, nothing is sold.
//   - IT IS A WARNING, NOT A BLOCK: any cashier can tap Sell on credit. Nothing is stored on the sale, and nothing is written to the audit log to say the warning was shown or overridden (that needs a new till audit event and a database_rules.json change, for example with a manager PIN to go over the limit).
//   - HOW THE TILL KNOWS WHAT A CUSTOMER OWES: customerOwes() in pos.html (BEGIN / END TILL CREDIT) works out the same figure as the main app's ledger: the opening balance, plus what is unpaid on each approved credit record counted after the opening (the main books, and the till's own sales and returns), less payments received. contacts_test.js runs both on 400 random sets of books and they agree to the ngwee. It is a second copy of the rule: if the ledger rule ever changes, change both (the test fails if they drift).
//   - CONTACT PAGE: a Credit block under the balance for a customer with a limit or terms: Credit limit, Left to use (green, amber at 0) or Over the limit (red), Past due (red) and a line on the terms. The Details list has Credit limit and Payment terms in words (a supplier's terms now read "Net 30 days", not the stored "30days"). The list row of a customer who is over the limit has an "Over limit" chip.
//   - PAST DUE: with terms in days (Net 7 to 60), each unpaid charge older than the terms is past due. Payments clear the oldest charge first, as in the age tiles, so past due is never more than what is owed. Cash only counts a debt from yesterday or earlier. An opening balance with no date is past due. The age tiles are unchanged. A supplier has no past due.
//   - STATEMENT AND REMINDER: the PDF and WhatsApp statements show the terms and the past due amount. For a customer with terms the reminder follows them: nothing past due = friendly, and says it is within the terms; past due = firmer, and says how much and the terms; over 90 days stays the firmest. A customer with no terms gets exactly the step 9 words.
//   - AUDIT: a change of the credit limit is logged on its own line, EDIT "Contact credit", with the figures (K1000 -> K2000, or no limit). A change of the terms shows by its field name in the normal Edit line, as the supplier terms do.
//   - NOT CHANGED: balances, the ledger, Record payment, the Receive and Issue forms, the Sales tab, search, filters and sort, the CSV export (step 12 adds the credit fields), archive and delete, the till's sale record and receipt, shifts, returns and the sales ledger.
//   - KNOWN LIMITS: (1) THE MAIN APP'S ISSUE FORMS DO NOT CHECK THE LIMIT (Issue Item, Multi Issue, commodity Issue): only the till does. The contact page shows when a customer is over. (2) The till knows only what its phone holds: a credit sale another till has not uploaded yet, or a payment recorded on another phone and not yet synced, is not in the figure. (3) UPDATE EVERY PHONE: a phone still on v0.5.2 does not know the two fields, so its till does not warn, and editing a customer there saves the contact without the limit and terms. (4) A customer already over the limit is warned again on whatever part of a sale is left on account, however small. (5) No credit limit for suppliers and no setting that turns the warning into a block. (6) The Over limit chip is not a filter.
//   - NOT CHECKED ON A DEVICE: the payment screen's credit line and the question box were tested through the real completePay in a script with stand-ins for the screen, not on a phone. Before this goes to other shops, on a real till: put part of a sale on account for a customer with a small limit (the line should show), go over it (the question should show Sell on credit / Go back), and tap Go back.
//   - TESTS: contacts_test.js (step 10 section 3j): the rules, past due, the statement and reminder words, the Credit block, the list chip, the form and save, the till's balance against the main app's on random books, and the real completePay. Run: node contacts_test.js index.html sw.js pos.html sales.js database_rules.json
// Previous version: v0.5.2 (2026-12-18) — Contacts step 9: statements, reminders and the age of the balance (index.html, sw.js; NO new file; NO new data; NO database_rules.json change; pos.html unchanged)
//   - WHY: the Statement tab showed the ledger but could not leave the phone, and nobody could see HOW OLD a debt was. Chasing a customer meant retyping the amount into WhatsApp by hand.
//   - AGE OF THE BALANCE (Statement tab, when something is owed): four tiles, Current (up to 30 days), 31 to 60, 61 to 90 and Over 90 days. It uses the same ledger as the balance: money that came in (payments, returns) is taken off the OLDEST charges first,
//     and what is left of each charge is aged from its date, so the four tiles always add up to the balance. A customer who has paid ahead owes nothing (no tiles). A supplier gets the same tiles for what YOU owe. The opening balance is aged from its own date
//     (for a contact that had a typed balance before v0.5.1 that is the day of the update, so an old typed debt shows as Current until the date is changed in Edit; the page says so); an opening with no date counts as Over 90 days and says so.
//   - STATEMENT (Statement tab): PDF statement and WhatsApp statement, as at today, for a customer or a supplier. The PDF opens the same print window as the payslips and reports (shop header, Print, Share), with the contact's details, the balance, the age of the balance
//     and every line of the ledger (Added, Paid or credited, Balance; CR = a credit). The WhatsApp statement is words only (a wa.me link cannot carry a file; to send the PDF, use the Share button in the PDF window): the balance, the age of it and the last eight entries.
//     It opens on the contact's number, cleaned up as for Call and WhatsApp; with no usable number WhatsApp opens so you can choose the chat.
//   - REMINDER (Overview and Statement, customers who owe only): Send reminder opens a message you can change. Its words follow the oldest debt: friendly (all Current), firmer (older than 30 days), firm (older than 90 days). It names the shop and its phone from Company Information.
//     WhatsApp opens on the customer's number, or Copy. The app never sends anything by itself.
//   - AUDIT: EXPORT "Contact statement" (PDF or WhatsApp) and EXPORT "Contact reminder" (WhatsApp or copied), with the contact, the amount and the date. Nothing is saved on the contact and no balance changes.
//   - LIMITS: the groups use the day each sale or purchase is dated, not a due date (credit terms for customers are step 10). There is no "last reminded" date on the contact and no reminder for several customers at once. The statement is always as at today and always the whole ledger
//     (no period). Pending entries and voided payments are not counted and the statement says how many are waiting.
//   - NOT CHECKED ON A DEVICE: the PDF print window, the Share button and the WhatsApp hand-off are the app's existing ones, but this build was tested in a script, not on a phone. Open one statement, one WhatsApp statement and one reminder on a real contact before the update goes to other shops.
//   - TESTS: contacts_test.js (step 9 section): the groups add up to the balance for customers and suppliers, payments clear the oldest first, credit and dates edge cases, the PDF and message text, the reminder tone, the buttons and the audit lines.
// Previous version: v0.5.1 (2026-12-18) — Contacts step 8: balances worked out from real records: an opening balance plus a ledger, and Record payment (index.html, sw.js; NO new file; ONE new list in the depot's data: contactPayments; NO database_rules.json change; pos.html unchanged)
//   - WHY: a contact's balance was a number typed by hand. It drifted from the sales and purchases it was meant to describe (the Statement said so: "the two can differ until step 8"), and nothing recorded WHEN a customer paid or what a supplier was paid.
//   - THE BALANCE: opening balance + what is still unpaid on each credit sale to a customer (or, as a minus, each credit purchase from a supplier) recorded since the opening - payments received from a customer (+ payments made to a supplier).
//     Sign as the typed figure always had it: above 0 = they owe you, below 0 = you owe them. The same number is on the list row, the summary cards, the filters and sort (Owes me / I owe / No balance), the contact page, the global search line, the CSV and the Depot Assistant.
//   - THE RECORDS: the same rows the contact page already read: the main books (general, commodity, maize; issued for customers, received for suppliers) AND the till. Till sales and their voids / refunds are laid over generalIssued / commodityIssued as rows (_applySales), and a void or refund that
//     clears a customer's credit is a row with a minus "owing", so it lowers the balance by itself. That is why the till needed NO change: pos.html is as it was. Pending rows (a Manager's entry waiting for approval) and rejected rows are not counted, like every other total.
//   - THE UPGRADE (nothing you see changes on the day you update): each contact's typed balance becomes its OPENING BALANCE, stamped with the day and the moment of the update (openingDate, openingAt). Only records ENTERED AFTER that moment are added (a sale entered later for an earlier day still counts;
//     one entered before is taken to be inside the typed figure). A contact whose opening is set by hand (Edit > "Opening balance as at") counts records DATED ON OR AFTER that day; an empty date counts every record. A new contact starts at 0 with an empty date. The Statement says how many older unpaid
//     credit records are before the opening and so not counted, and where to change it.
//   - RECORD PAYMENT (Overview and Statement): a customer pays you, or you pay a supplier. Amount, date (not in the future), how (Cash / Airtel / MTN / Bank), a reference and a note; it shows the balance it would leave and asks before saving. More than is owed is allowed after a question (the extra shows as a balance the
//     other way). It changes the balance only: it does not edit the sale or purchase, so a sale must not ALSO be marked paid (the dialog and the Statement say so). Who: an Admin or a Manager (not read-only, and the contacts_edit feature). A Manager's payment is stamped like any Manager entry: it waits on Pending Approvals
//     (new category "Contact Payment") and counts once approved. VOID is the Admin's alone and asks for the password; a voided payment stays on the record, marked Voided, and stops counting. Audit lines: CREATE and VOID "Contact payment"; a change of the opening balance or its date logs EDIT "Contact balance".
//   - THE STATEMENT is now the ledger: the opening balance, every sale, purchase, return and payment that counts, newest first, each with the balance after it (30 shown, Show all), then what is waiting for approval and the voided payments, set apart and not counted.
//   - OTHER PLACES: Delete / Archive treat a contact with payments as used (a payment is a record linked to it, like a sale). The CSV has the worked-out Balance and a new last column, Opening balance. The "credit owed" line under the Customers card is gone: the balance is that figure now.
//     CASH FLOW: "Customer payments received" is cash in (the total, the breakdown and the monthly bars). A payment made to a supplier is NOT added to Cash out, because the report already counts every purchase as paid when it is received.
//   - FORM: "Balance" is now "Opening balance" with an "as at" date. A contact saved before this version shows its old figure with today as the day (what the upgrade would stamp); saving without changing either keeps the upgrade's stamp.
//   - STORED: DATA.contactPayments (in DEFAULT as []; an older copy of the data loads with an empty list) {id, contactId, dir 'in'|'out', date, time, amount, method, ref, note, the usual enteredBy / approvalStatus stamp, and voided / voidedBy / voidedAt}. One row each, so the sync stores a payment ONCE
//     (it is read as a 'keyed' list, like staffLoans). database_rules.json has no check on the fields of the depot's data, so no rules change. Contacts gain openingBalance, openingDate and (upgrade only) openingAt. The old 'balance' field is left where it is and no longer read (except by the upgrade). Clear All Data clears the list ("Contact Payments").
//   - SPEED: every balance comes from ONE pass over the books (_ctIndex), shared by all contacts and rebuilt only when a record list is a different array; a contact's balance is cached until its row or the records change. The list still never builds a contact's records (it reads the balances only).
//   - NOT CHANGED: the till (pos.html, sales.js, returns.js, shifts.js), what a sale or purchase record holds, the Receive and Issue forms, how a sale is marked paid, the Sales tab's "Outstanding credit" fold and Profit & Loss (they still read each entry's own status), search, filters, sort, the first 20 with View all, the phone and email checks, Call / WhatsApp / Email, archive and delete rules (except that payments count as records), database_rules.json.
//   - CODE: new block between the markers BEGIN / END CONTACT LEDGER (_ctRow, _ctIndex, _ctOpening, _ctCounts, _ctLedger, _ctBalOf, _ctWithOpening, withContactLedger) and BEGIN / END CONTACT PAYMENT (openContactPayment, saveContactPayment, cpVoidPay); migrateContactLedger() beside migrateLoginRoles (startup and the IndexedDB load); _cpRecords now reads the index;
//     _cpOvHtml, _cpStHtml (+ _cpLineHtml, _cpHowHtml, _cpPayBtn) rewritten; the form and saveContact; DEFAULT.contactPayments; WIPE_LABELS; _APPROVAL_CATS.ctPay and its Pending Approvals line; renderCashFlow; the User Guide's Contacts line. Tests: contacts_test.js (the old Statement and "credit owed" checks now say what the ledger does).
//   - KNOWN LIMITS: (1) UPDATE EVERY PHONE. A phone still on v0.5.0 saves a contact without the new fields; the row then reaches an updated phone without an opening and shows its old typed figure (counting no records) until that phone restarts and stamps it again, which moves the cut-off to that moment. (2) A sale that is edited to "paid" afterwards, AND a payment for it, count twice; the balance would then show the customer paid ahead.
//     (3) The Sales tab's credit fold and the Cash flow's "Outstanding credit" still show credit as given, not as collected. (4) No write-off: a debt that will not be paid is cleared by editing the opening balance (which is logged) or by a payment with a reference saying why. (5) A refund of money TO a customer (not a payment of theirs) is not a payment type here. (6) Payments for a supplier do not reach Cash out (see above).
//   - NOT CHECKED: on a phone (the installed Android app / Median, two phones syncing contacts and payments, an old and a new phone sharing a depot). Checked with contacts_test.js against the real index.html (the ledger maths, the upgrade, the opening rules, the till rows, approvals, void, the form, the page, the cash flow source).
// Previous version: v0.5.0 (2026-12-17) — Contacts step 7: slim list rows and a contact page with Overview, Transactions, Statement and Notes (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: each row carried a heading, up to seven detail lines, four buttons and the Call row, so a screen held only a few contacts. A row now shows what you scan for (name, type, phone, balance) and the rest is one tap away.
//   - ROWS: one slim line per contact: the name, a quiet type chip (and Archived), the phone, and the balance with "owes you" or "you owe" (or "No balance"), with a small arrow. The whole row is one button that opens the contact page. Everything the row used to carry moved to the page; the History box is gone (the Transactions tab replaces it).
//   - THE PAGE: a pop-up page like the Staff profile (Back arrow, X, the system Back button, Escape), headed by the name, type, and phone. Four tabs, each built only when it is opened:
//       Overview: the balance (with the word beside the colour), how many records are linked to the contact, Call / WhatsApp / Email (v0.4.7), the details (phone, email, address; a customer's price level; a supplier's contact person, category, payment terms, lead time, TPIN, rating; when it was added and archived; bank details are not shown), and Edit, Archive or Restore, Delete. Archive, Restore and Delete close the page first and then ask exactly what the list buttons asked (the Delete password included).
//       Transactions: a customer's sales or a supplier's purchases, from the main books and the commodity books, newest first: the item, quantity, date, value, whether it is Paid, Part paid or On credit (and Pending approval, Returned) and what is still unpaid. Rejected entries are left out. Totals on top. The newest 30 show first, then Show all. Till sales show here when the ledger rows carry the customer; if they do not, a line says how many till sales or refunds are linked.
//       Statement: what is still unpaid on credit, oldest first, with the date, value and what was paid, the total owed on those records and the balance saved on the contact beside it, as at today.
//       Notes: the contact's notes in a box, with Save notes. It writes the notes only and logs the same Edit line (Notes) as the form does.
//   - SEARCH: a global search result for a contact now opens its page (it opened the edit form).
//   - NOT CHANGED: the balances (still typed by hand; step 8 changes that), the Call, WhatsApp and Email links, the archive and delete rules and messages (v0.4.3), the phone and email checks (v0.4.4), the first 20 with View all, search, filters and sort, the add and edit form, Supplier performance, the till.
//   - CODE: new block between the markers BEGIN / END CONTACT PAGE (openContactPage, cpTab, cpAct, cpSaveNotes, _cpRecords and the tab builders); _ctRowHtml rewritten as one button; toggleCustHistory and _renderCustomerHistory removed (nothing else used them); CSS .ct-row, .ct-sub, .ct-go and the .ctx.cpg rules. Tests: contacts_test.js section 3f.
//   - KNOWN LIMIT: the Statement and Transactions read the records; the balance on the contact is still the typed figure, so the two can differ until step 8. Pop-up pages do not remember the tab when closed.
// Previous version: v0.4.9 (2026-12-17) — New-version box: a new version no longer reloads the app by itself; the person chooses Update now, and their work is saved first (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: in the Android app (Median) the page was replaced the moment a new version arrived, and in a browser a bar reloaded it on a tap, with no warning. A reload while a form was half filled threw the typing away.
//   - THE BOX: when this worker activates it posts NEW_VERSION (unchanged). index.html now answers it with the app's own box: "Update available", Later / Update now, the same in the Android app and in a browser. A message that names the version already on the screen (first install, or a page loaded fresh) opens nothing.
//   - NOT ON TOP OF TYPING: the box waits while a text box has the keyboard and while the app is in the background. Later closes it; it is offered again when the app is next brought to the front an hour or more later. Settings > Help & About > Check for updates opens it at once. While the app is open it also asks the browser to look for a new sw.js when it comes to the front, at most every 30 minutes.
//   - UPDATE NOW SAVES FIRST: the Books draft, the scanned-delivery and stocktake drafts and the tab trail are written; the cloud push that was waiting out its 2.5 s timer is sent now, and one already on its way is allowed to finish (8 s at most; offline or failing changes nothing, because every edit is already in localStorage and is sent after the update). A cover says "Saving your work" meanwhile.
//   - UNSAVED SCREENS: typed text, a drop-down choice or a tick in an open form page, that is not saved, stops the update: "Go back and save" (the box comes back by itself once the screen is clear) or "Update anyway". Update anyway keeps a copy of the typed text on this phone and shows it after the update (Copy / Done), and the tab that was open is opened again after sign-in. Passwords, PINs, codes, search and filter boxes, and the sign-in and recovery screens are never kept. A half-filled sign-up counts.
//   - NOT CHANGED: this worker's code (still skipWaiting + claim, so offline start and the caches behave as before), the data, the ledgers, the till (pos.html has no update box and picks the new version up when it is opened next), the Median load check (a page whose address has no current _mv stamp still reloads once, at load, before anything is typed).
//   - FIRST UPDATE: a phone still on v0.4.8 meets this release with its old code, so that one update happens the old way (Median reloads at once; a browser shows the bar). From v0.4.9 on, every update uses the box.
//   - CODE: index.html: new block "NEW VERSION DIALOG" (_upd, _updOffer, _updAsk, _updApply, _updFlush, the typed-field watch and the saved-text screen) in place of the two reload handlers; checkForUpdates() opens the same box.
// Previous version: v0.4.8 (2026-12-16) — Contacts step 6: the Contacts tab is restyled to match Staff, Inventory and Settings (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: the tab still had emoji icons, ALL-CAPS chips and labels and inline styles, while Staff, Inventory and Settings use line icons, sentence case and scoped classes.
//   - HEADER: the purple box is now the same slim header as Staff (.invx-hd): the users icon and "Contacts" on the left, the number of contacts on the right. The "Contacts" heading above the list is gone (the header says it), and the add button is "Add contact" in the same action bar as Staff's Clock in.
//   - SUMMARY: the Suppliers and Customers cards are quiet cards (no coloured edge, no capitals, no warning emoji): the count, the balance and, for customers, the credit owed.
//   - SUB-TABS: All, Suppliers, Customers, Supplier performance (was "Supplier Perf." with an emoji) and Archived, drawn like the Staff view buttons (44 px, green when selected). The ids are unchanged.
//   - ROWS: the type is a quiet chip with a word (Supplier, Customer, Archived) instead of a coloured ALL-CAPS badge. Phone, email, address, category, payment terms, contact person and rating use line icons instead of emoji (the rating reads "Rating 4 of 5" instead of stars). The buttons are Edit, History, Archive or Restore, and Delete, each with a line icon and a word. The balance still shows the amount with "owes you" or "you owe" beside the colour, or "No balance".
//   - EMPTY STATES: a sub-tab with no contacts shows an icon, "No contacts yet" (or "No suppliers yet", "No customers yet"), one line on what to do and an "Add contact" button, in place of the yellow note. The Add contact bar is left out then, so there is one button. A search or filter with no match shows the same kind of box with "Clear search and filters".
//   - NOT CHANGED: what the tab does: search, filters and sort (v0.4.6), the first 20 with View all (v0.4.5), the phone and email checks (v0.4.4), the archive and delete rules (v0.4.3), the Call, WhatsApp and Email buttons (v0.4.7), History, the balances, the till. The Supplier performance screen and the add/edit form keep their look (not part of this step).
//   - HELP TEXT: the User Guide and the first-run checklist now say "Add contact" and "Supplier performance", as the tab does.
//   - CODE: renderContacts, _ctRowHtml and _ctBodyHtml rewritten; new _ctEmptyHtml; new CSS under .ctx (which takes the same --db-* sizes as .stx); dbIc gets the icon star. The History box is now <div id="cust-hist-ID" class="ct-hist" style="display:none">; toggleCustHistory is unchanged. Tests: contacts_test.js section 3e.
//   - KNOWN LIMIT: each row still carries four buttons plus the Call row; step 7 slims the rows and moves them onto a contact page.
// Previous version: v0.4.7 (2026-12-16) — Contacts step 5: Call, WhatsApp and Email buttons on every contact card (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: a contact's phone number and email were plain text, so reaching a customer or supplier meant copying the number into the dialler or WhatsApp by hand.
//   - BUTTONS: one row under the contact's details with Call (opens the dialler), WhatsApp (opens a chat with that number) and Email (opens the mail app), each at least 44 px high with a line icon. A button shows only when the contact has what it needs: no usable phone, no Call or WhatsApp; no usable email, no Email; neither, no row. Archived contacts keep them.
//   - NUMBER CLEAN-UP: the same as the admin panel's payslip WhatsApp button (_prMsisdn): 0977 123 456, 977123456, 260977123456, 00260977123456 and +260 977 123 456 all open +260 977 123 456. A number from another country saved as +<digits> works too. A phone note that cannot be read as one number (two numbers, only text) shows no Call or WhatsApp button until it is edited and saved (the v0.4.4 check then tidies it).
//   - EMAIL: uses the v0.4.4 email check; an address that fails it shows no Email button.
//   - NOT CHANGED: the card layout and look (step 6 restyles it), the phone and email text on the card, History, archive and delete, search, filters and sort, the balances, the till, the CSV export.
//   - CODE: new block between the markers BEGIN / END CONTACT ACTIONS (_ctMsisdn, _ctPhoneLinks, _ctMailLink, _ctActHtml); _ctRowHtml adds one line; dbIc gets the icons call and mail; new CSS .ct-act and .ct-a. Tests: contacts_test.js section 3d.
//   - KNOWN LIMIT: WhatsApp opens the chat with no typed text (the reminder and statement messages come in step 9). The buttons open the phone's own dialler, WhatsApp and mail app; on a PC they open whatever the browser is set to use.
// Previous version: v0.4.6 (2026-12-16) — Contacts step 4: one toolbar on the Contacts tab with search (name, phone or email), balance filters (Owes me, I owe, No balance) and sorting (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: the tab had no search box, so a contact could only be found by scrolling (and, since v0.4.5, by tapping View all) or through the global search. A long list also could not be narrowed to the people who owe money.
//   - SEARCH: a box above the list. It looks at the name, the phone and the email of EVERY contact on the sub-tab, not only the 20 drawn, and the list changes as you type without the keyboard closing. Every word typed must be found, in any order: "mwansa 977" finds Mwansa Traders with the phone +260 977 123 456. Capitals do not matter. A phone is found however it is typed (0977 123, 977123, +260 977, 260977123456), because the digits are compared and a leading 0 is dropped; two or more digits are needed for that. A small x clears the box; the Enter key of the phone's keyboard closes the keyboard.
//   - FILTERS: three buttons under the search: Owes me (balance above 0), I owe (below 0) and No balance (0). Each shows how many contacts it holds after the search. Tap one to show only those, tap it again to show everyone. A button with 0 contacts is dimmed, so a tap never ends in an empty list.
//   - SORT: Name A to Z (as before), Name Z to A, Owes me most (the biggest amount owed to you first) and I owe most (the biggest amount you owe first); contacts with no balance come last in the two balance orders, equal balances by name.
//   - RESULT LINE: while a search or a filter is on, a line shows "3 of 41 contacts" with a Clear button (clears the search and the filter, keeps the sort). When nothing matches the list says so, with "Clear search and filters". The sort alone is not a filter, so it shows no line.
//   - VIEW ALL: works on the result. A new search, filter or sort starts again at the first 20 with "View all N" (the N is the number found). The tab buttons (All, Suppliers, Customers, Archived) keep the search and filter, so "owes me" can be checked on every sub-tab; their counts still show every contact of that sub-tab. The figures at the top still cover ALL contacts.
//   - KEPT: the search text, the filter and the sort stay while you move between tabs of the app and are not saved when the app is closed.
//   - NOT CHANGED: the contact card and its buttons, History, the archive and delete rules, the checks of v0.4.4, the balances, Supplier Perf. (no toolbar there), the global search, the till.
//   - CODE: in the block between BEGIN / END CONTACT LIST: _ctKeys, _ctTokDigits, _ctMatches, _ctBalKind, _ctView, _ctChipsHtml, _ctToolbarHtml, _ctSumHtml, _ctBodyHtml, _ctRefresh, _ctChange and the buttons' functions ctSearch, ctClearSearch, ctFilter, ctSort, ctClear; renderContacts draws the toolbar, the result line and #ct-body; ctToggleMore adds the rest of the RESULT; new globals CT_Q, CT_FILTER, CT_SORT next to CTAB and in the render memo key (_renderCacheKey); CSS .ct-tb, .ct-qx, .ct-fl, .ct-sum, .ct-clr, .ct-empty (the toolbar itself reuses .invx-tb, .sbx and .tb-per of the Inventory and Staff tabs). contacts_test.js has the new tests.
//   - KNOWN LIMIT: the toolbar is drawn like the old tab (emoji header, inline styles) until step 6 restyles the whole tab; the CSV export still exports all contacts (step 12 will make it follow the filter if you want that).
// Previous version: v0.4.5 (2026-12-16) — Contacts step 3: the Contacts tab opens faster: a customer's History is built only when History is tapped, and the list shows the first 20 contacts with a "View all" button (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: every time the tab drew, it built the purchase history of EVERY customer (one pass over all issue records per customer, so the work grew as customers x records) and drew every contact, all of it hidden until History was tapped. With a few hundred customers and a few thousand issue records this was the wait before the tab appeared, and again after every save or sync while the tab was open.
//   - HISTORY: the box under a customer is now empty until History is tapped; toggleCustHistory builds it then (it already did, so the up-front copy was never seen), and empties it again when History is closed. What the history shows is unchanged.
//   - THE LIST: the first 20 contacts of the sub-tab (All, Suppliers, Customers, Archived) are drawn, in the same order as before (by name). When there are more, a "View all N contacts" button (suppliers / customers / archived contacts on those sub-tabs) draws the rest below the 20 and becomes "Show fewer", which takes them out again and keeps the button in view. No button when there are 20 or fewer.
//   - VIEW ALL STAYS: it stays open while the data changes (a save, a sync, an archive), so a long list does not fold up under your thumb. It closes when you change sub-tab or open another tab, so the next visit starts fast again.
//   - SORT: the list is sorted with Intl.Collator (the same order as before, many times quicker than comparing names one by one with localeCompare).
//   - NOT CHANGED: the figures at the top (counts and balances still cover ALL contacts, not just the 20 shown), the contact card, Supplier Perf., the archive and delete rules, the checks of v0.4.4, what History shows, the till.
//   - CODE: new block before renderContacts (_ctCmp, _ctLists, _ctRowHtml, _ctNoun, ctToggleMore) between the markers BEGIN / END CONTACT LIST; renderContacts now draws from them; toggleCustHistory; the Contacts sub-tab click and showTab reset CT_SHOWALL; CSS .ct-more; new globals CT_PAGE (20) and CT_SHOWALL next to CTAB.
//   - KNOWN LIMIT: the global search and the Supplier Perf. sub-tab are not paged (Supplier Perf. already drew only suppliers). Search inside the tab comes in step 4.
// Previous version: v0.4.4 (2026-12-16) — Contacts step 2: the contact form tidies the phone, checks the email and warns about a duplicate before saving (index.html, sw.js; NO new file; NO data change for contacts already saved; NO rules change; pos.html unchanged)
//   - WHY: only the name was checked, so a contact could be saved with a phone like "ask for John" or "0977-12", an email without a dot, or as a second copy of someone already there. Phones were saved exactly as typed (0977..., 977..., +260 977..., 260977...), so the same person looked like four numbers, and the Call and WhatsApp buttons (a later step) and any search by number need one format.
//   - PHONE: on Save (and when the box is left) a Zambian number is written as +260 977 123 456. It is accepted as 0977123456, 977123456, 260977123456, 00260977123456, +260977123456, +260 0977 123 456 (the extra 0 is dropped) with spaces, dots, dashes or brackets in it, and landlines (0211 123456). A number from another country must start with + (or 00) and its country code, and is saved as +<digits> (8 to 15 digits). Anything else is refused with a plain message, the box is outlined red and the cursor goes into it: letters, a + in the middle, a Zambian number with the wrong number of digits, too few or too many digits.
//   - EMAIL: trimmed and saved in lower case. Refused when it has a space, not exactly one @, an empty or dotted-wrongly name part (.a@, a..b@), a domain without a dot or with an empty or dashed-at-the-edge part, or a last part that is not letters (at least 2). Plain, stricter than before; the same message style as the phone.
//   - DUPLICATES: before a NEW contact is saved the app looks for another contact (archived ones too) with the same name and type (ignoring capitals and extra spaces) or the same phone (any type, compared by digits so +260 977 123 456 and 0977123456 are the same). If there is one, a box lists up to 3 of them with the reason and asks "Save anyway" or "Go back" (Go back keeps the form open). When EDITING, only a duplicate created by what was just changed is asked about, so an old contact that already shares a number is not nagged at every save. A save that went ahead after the question says "saved after a duplicate warning" in the audit log. A second tap on Save while the question is open does nothing.
//   - OLD CONTACTS: a phone or email saved before this version that does not pass (for example a note typed in the phone box) is kept exactly as it is while it is left unchanged, so such a contact can still be edited in other ways. Typing a new value makes it pass the checks. Nothing is rewritten in the background: a saved phone is only tidied when that contact is next saved.
//   - ISSUE FORM: the "new customer" quick-add on Issue Item uses the same phone check and format (a bad number stops it with the message); it still selects an existing customer of the same name instead of making a second one.
//   - CODE: new block before openContactForm (_ctPhoneTidy, _ctEmailTidy, _ctNameKey, _ctPhoneDigits, _ctFindDuplicates, _ctDupsToWarn, _ctDupMessage, _ctMark, _ctTidyField); saveContact is now async; the phone and email boxes in openContactForm (text boxes with a phone and an email keyboard, tidy on blur); giSaveNewCustomer; CSS .fi.ci-bad and .ci-hint. The checks sit between the markers BEGIN / END CONTACT CHECKS so a test can read them.
//   - NOT CHANGED: the till (pos.html), the contact limit, the balance, CSV export, the archive rules of v0.4.3, database_rules.json, contacts already saved, the audit log wording for fields (phone and email values are still never copied into it).
//   - KNOWN LIMITS: a number is judged by its length and country code, not by whether the network exists (a Zambian number that starts 0 and has 10 digits passes, whatever its prefix). Email is checked for shape, not for whether the mailbox exists. A name is compared as typed apart from capitals and spaces, so "Mwansa Ltd" and "Mwansa Limited" are not seen as the same.
// Previous version: v0.4.3 (2026-12-16) — Contacts step 1: a contact that has been used is archived, not deleted; the audit log records contact changes (index.html, pos.html, sw.js; NO new file; NO data change for existing contacts; NO rules change)
//   - WHY: Delete asked only for the Admin password and removed the contact even when receives, issues or till sales still pointed at it (the records keep the id and name but the link was gone), and a contact's balance vanished with it. Nothing about adding or editing a contact was written to the audit log.
//   - ARCHIVE: a contact card has a new Archive button. An archived contact (c.archived, archivedAt, archivedBy) leaves the Contacts lists, the supplier and customer counts, the balances on top, the global search, the Books insert list and every Supplier / Customer drop-down, the till's included (pos.html). Its card, records and balance are kept. A new Archived tab (only shown when there is one) lists them with Restore and Delete. Restore asks first when an active contact of the same type and name already exists. Admin only; needs the Starter plan's Add & Edit Contacts.
//   - DELETE: only for a contact with no records and no balance. Otherwise a box says what is in the way (for example "3 records (2 received, 1 issued) and a balance") and offers Archive instead. The check runs again after the password box so a record added meanwhile is not orphaned. An archived contact that has records cannot be deleted at all. Delete still needs the Admin password and the Growth plan (Contact Delete & Export).
//   - OLD RECORDS: the edit forms of a received or issued record (and the bulk-edit rows) still list the record's own contact when it is archived, so saving the record does not clear the link. The customer quick-add on the Issue form no longer picks an archived namesake silently; it says to restore it.
//   - AUDIT LOG: CREATE, EDIT (field names only; a name or type change shows old to new; phone, email and bank details are never copied into the log), EDIT on "Contact balance" (before to after, or the opening balance), ARCHIVE, RESTORE, DELETE; the viewer colours ARCHIVE amber and RESTORE green. The quick-add customer line now says CREATE (it said ADD).
//   - ALSO FIXED: editing a contact used to drop its createdAt and lastOrderDate; it now keeps them. New contacts get createdAt. The contacts CSV has a Status column (Active / Archived).
//   - CODE: new block before renderContacts (_pickContacts, _contactUsage, _contactWhy, _contactChanges, _ctBal, archiveContact, restoreContact, deleteContact, _doArchiveContact); renderContacts, saveContact; the Supplier / Customer pickers; pos.html: the supplier and customer lists.
//   - NOT CHANGED: the contact limit (archived contacts still count towards it); contacts already saved (none is archived); database_rules.json; the contact form.
//   - KNOWN LIMIT: the "has records" check reads what this phone holds. Till days the ledger keeps only as totals (older than the days kept receipt by receipt) carry no customer, so a customer whose only sales are that old can still be deleted; their receipts keep the name.
// Previous version: v0.4.2 (2026-12-16) — sign-up asks for the owner's name and phone, so the operator can follow up (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: sign-up only collected an email. The Privacy Policy already says the contact person's name and phone are given at sign-up, and the admin panel (mdm-admin.html) reads contactName and contactPhone from licenseContacts for follow-up calls and WhatsApp.
//   - WHAT: sign-up step 2 has two new required boxes, "Your name" and "Phone / WhatsApp", above the Email box (the phone takes digits, spaces and + ( ) - . and must have 7 to 15 digits). They are saved with the email in licenseContacts/<id> (contactName, contactPhone): the same create-only, operator-only write as before.
//   - RULES: database_rules.json already allows both fields on that node (200 and 40 characters); NOT changed.
//   - CODE: new _suContactCheck before signupFinish; signupFinish reads the two boxes, checks them after the password and before the email, and adds them to the licenseContacts write.
//   - NOT CHANGED: accounts made before this version (their name and phone only arrive with a subscription application); extra shops (they still save only the email); the Terms and Privacy Policy text (they already describe a contact name and phone).
// Previous version: v0.4.1 (2026-12-16) — the floating full-screen button no longer covers the Close button of a pop-up (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: the round full-screen button is fixed at the top right of every screen (z-index 5000), so it sat on top of the Close (X) button of the More actions sheet and of every pop-up page.
//   - FIX: the button hides while a pop-up page (#modal-ovl, the More actions sheet included), the global search, the book editor or the first-run screen is open, and comes back when it closes. A small observer watches those four screens; the button gets the class .gfs-off.
//   - FULL SCREEN IS NOT LOST: the ☰ menu still has Full Screen, and the button shows again on every normal screen.
//   - NOT CHANGED: the button's look and place on normal screens (it still sits near the top-right of the page header).
// Previous version: v0.4.0 (2026-12-16) — Dashboard: Inventory balances, Commodities overview, Till shifts, Recent activity and Books (Recent documents) show the first 5 and a "View all" button (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: with many items or commodities the dashboard became a very long scroll.
//   - INVENTORY BALANCES: the first 5 rows show (same order as before). Below the table, "View all N items" opens the rest in the same table and turns into "Show fewer". Nothing changes when there are 5 or fewer items (no button).
//   - COMMODITIES OVERVIEW: the first 5 commodity cards show, then "View all N commodities" / "Show fewer", the same way.
//   - TILL SHIFTS (Till today card): the shifts open right now show 5 at a time, then "View all N shifts" / "Show fewer".
//   - RECENT ACTIVITY: 5 entries show (it showed 8); "View all N entries" opens the latest 30 ("View latest 30" when there are more than 30, so the whole history is never drawn on the dashboard).
//   - BOOKS (Recent documents card): 5 documents show (it showed 4); "View all N documents" opens the rest (latest 30). The "All →" button in the card heading still opens the Books tab.
//   - HOW: one function, dbToggleMore(btn), and one button helper, _dbMoreBtn(rows,label,cls); the extra rows / cards are marked .db-xr and hidden until it is tapped. New CSS: .db-more, .db-more.out, .db-xr[hidden], .db-tbl.open. The list closes again when the dashboard redraws.
//   - NOT CHANGED: the alerts card (own View all), the figures, the statuses, any other tab.
// Previous version: v0.3.254 (2026-12-15) — the ☰ menu's Upload to Cloud and Download from Cloud work again, and open the password box when the cloud login has expired (index.html, sw.js; NO new file; NO data change; NO rules change; pos.html unchanged)
//   - WHY: both buttons did nothing. The menu called tabCloudUpload / tabCloudDownload with a stand-in event that had only stopPropagation, and the first line of each called evt.preventDefault() on it, which threw before anything else ran. Upload also showed "Data uploaded to cloud" even when the sync had failed (doFbSync answers false, it does not throw). Neither button ever offered the password box.
//   - EXPIRED CLOUD LOGIN: when the sync pill would read "Tap to reconnect" or "Tap to connect", tapping Upload to Cloud or Download from Cloud opens the Reconnect Cloud Sync password box at once, before any network call. After the right password the same button carries on by itself (the upload runs; the download goes on to its "Replace local data?" question). The box also opens if the real try fails with a refused login. A try that follows a password never opens the box a second time, so a refusal a password cannot fix shows the usual toast and does not loop. "Not authorized" (a good login the rules refuse) keeps its own details box.
//   - HONEST RESULT: Upload says "Data uploaded to cloud" only when the sync really finished; otherwise it shows the real reason, or the password box. Both buttons show a short "Uploading to cloud…" / "Checking the cloud copy…" line, because the menu has already closed by then.
//   - DOWNLOAD: swapping the phone's data for the cloud copy now runs inside the sync queue and stamps item ids, the same as Settings → Data & Backup → Download from Cloud (it did neither), and a failed download is flagged like the Settings button does.
//   - SMALL: reconnectCloudSync(resume) takes an optional function to run after the password is accepted; the menu buttons no longer pass a stand-in event; the guide's Cloud backup text mentions the password question.
//   - NOT CHANGED: the Settings → Data & Backup buttons, the sync pill, the sync engine, database_rules.json, pos.html.
// Previous version: v0.3.253 (2026-12-15) — driver and vehicle details on every Receive and Issue entry (index.html, sw.js; NO new file; NO rules change expected; pos.html unchanged)
//   - WHAT: a "Driver & vehicle (optional)" fold on Receive Item, Issue Item (the internal form, and the sale form where the Till is not available), Receive and Issue of a commodity, Multi Receive, Multi Issue and Scan Receive, and on the Edit form of each. Five optional fields: driver name, driver phone, driver NRC / licence no., vehicle reg. no., vehicle type. The fold opens by itself when the entry already has something in it.
//   - WHERE IT IS KEPT: inside the same generalInventory / generalIssued / commodityReceived / commodityIssued rows (driverName, driverPhone, driverId, vehicleReg, vehicleType; the names the Transport log already uses). No new node. Old entries simply have none of the five and show nothing.
//   - MULTI RECEIVE / MULTI ISSUE: one driver and vehicle per transaction, copied to every line it saves. Kept while the item picker is open. SCAN RECEIVE: kept in the unsaved-delivery draft on the phone.
//   - SHOWN: a small line (person icon + driver and phone, truck icon + vehicle) under the item in the Received and Issued lists, in the confirm box before saving, and in the audit log. The NRC / licence number is kept and exported but not shown in the lists.
//   - EXPORTS: the four CSV exports (Inventory Received, Inventory Issued, commodity Received, commodity Issued) have five new columns at the end.
//   - NOT CHANGED: the commodity Issue "Transporter" box stays (still required); Till sales (pos.html) and receipts have no driver or vehicle; the Transport log is separate and untouched.
// Previous version: v0.3.252 (2026-12-14) — the phone's Back button no longer closes the installed app from any screen (index.html, pos.html, sw.js; NO new file; NO data change; NO rules change)
//   - WHY: Back could still close the app in three ways. (1) On the Dashboard, the start page, the blocked screen and the loading screen a second press within 2 s left for real. (2) Since v0.3.250 the app's own question / message box (appConfirm, appPrompt, appAlert, and askYes in the till) was invisible to Back: the press closed the pop-up behind the box, or on the Dashboard started the exit. The browser's own boxes took Back themselves. (3) The guard was put back AFTER the press had been answered, and answering can redraw a whole tab, so a second quick press on a slow phone found no guard and closed the app.
//   - ROOT SCREENS (index.html): in the installed app Back on the Dashboard, the start page, the blocked screen and the loading screen only shows "Back stays in the app. Use the Home button to leave." (the loading screen: "Still loading. Back stays in the app."). There is no exit window any more. The phone's Home button or the app switcher leaves the app.
//   - WHERE THIS APPLIES: window.mdmBackStays() in the page head. True in the installed app (display-mode standalone or minimal-ui, full screen without the in-app full-screen button, iOS standalone, the Google Play app (?src=play), or a first page whose referrer is android-app://). In an ordinary browser tab it is false and "Press back again to exit" stays, so a visitor of the website is never trapped. MDM_BACK_NEVER_EXITS in the same script: 'app' (default), 'always' (browser tabs too), false (the behaviour before v0.3.252).
//   - QUESTION BOX: Back answers the open box the way Escape does (Cancel / No / nothing typed): _appdBack() in index.html, yBack() in the till. In the till it comes first, even over the lock screen.
//   - GUARD FIRST (index.html, installed app): the guard is pushed before the press is answered.
//   - AN ENTRY THAT IS NOT OURS (index.html, installed app): a press that lands on a history entry with no state used to be ignored and left no guard behind, so the next press left. It is now answered like any other press.
//   - LIMIT (unchanged): Chrome ignores history entries a page adds before any touch, so a Back pressed before the screen was touched even once (right after the app opens, or after a page change such as the till) can still close the app. One tap anywhere puts the guard on.
//   - NOT CHANGED: the till already never left the app by Back (the first press says what the second does; a Cashier is told to use Log out).
// Previous version: v0.3.251 (2026-12-14) — the loading screen no longer lists file names, and Back no longer closes the app while it is loading (index.html, pos.html, sw.js)
//   - LOADING SCREEN (index.html): after 6 s the spinner keeps turning and the words are "Maybe still loading…" plus "Nothing you entered has been deleted." The names of the files still missing are written to the browser console only ("Boot: still waiting for ..."), never on the screen. Try again / Clear saved app files stay. A real start-up error still shows its message, because that is a crash and not a slow download.
//   - "COULD NOT FINISH LOADING" PAGE (index.html and pos.html): the "Missing: ..." line is gone from the screen (console only).
//   - BACK WHILE LOADING (index.html): the Back guard used to be set up by the main script, which sits behind five downloads, so on a weak signal Back closed the app. The boot screen now places the same guard on the first tap or key press. The first Back shows "Press back again to leave the app" and holds for 2 s; a second press leaves. The main popstate handler stands aside while the boot screen is up (window.__bootUp) and takes over after __bootOk().
//   - LIMIT: Chrome ignores history entries a page adds before any touch, so if Back is pressed before the screen was touched even once, nothing can hold it.
//   - NOT CHANGED: the till (pos.html) has no boot screen; its Back behaviour is as in v0.3.250.
// Previous version: v0.3.250 (2026-12-12) — the step-16 leftovers done: NO MORE BROWSER POP-UP BOXES anywhere (index.html and the till), focus back to the opener, non-text contrast, focus rings, accessibility tree, phones, two-phone sync of the history (index.html, pos.html, sw.js; NO new file; NO data change; NO rules change)
//   - WHY: the step-16 notes listed what was not done or not checked. This version does the part that can be done and checked from a desktop browser, and says below what still cannot.
//   - NO MORE BROWSER POP-UP BOXES. In index.html 183 alert(), 63 confirm() and 3 prompt() are gone (27 alert() were already gone from Books in v0.3.249); in pos.html (the till) 7 confirm(). They are replaced by:
//     appConfirm(text,{title,yes,no,danger}) -> Promise<true|false>, appPrompt(text,{value,placeholder,multiline,readonly,ok,noCancel}) -> Promise<text|null>, appAlert(text), and in the till askYes(text,{yes,no,danger}).
//     A question is a box (role alertdialog, aria-modal, named, described) ABOVE every pop-up (the form that asked is untouched when it closes), with Cancel / Confirm; the focus is held inside (Tab goes round), Escape answers Cancel, a key held down (repeat)
//     never presses a button, no other key handler of the page sees the keys, the focus goes back to what had it (not into a text box: that would pop the phone's keyboard up), two questions at once are asked one after the other. A deletion / discard /
//     overwrite / write-off question (its words say so) has a red button and starts with the focus on Cancel; the others start on the button that goes ahead. A message (appAlert) on a screen is a TOAST (tap it to put it away; it is announced); a long
//     message, a message with several lines, and ANY message while a pop-up form is open is a box with OK (a toast would sit behind the form: the toast is under the pop-up layer). The Books _beSay uses the same rule (in v0.3.249 it was always a toast).
//     If the page's window.confirm / alert / prompt has been REPLACED (an older test file that stubs them, or an app that wraps the page) that replacement is used, so such tests keep working. In the till the box is above the lock screen (the lock screen's
//     own "Log out" asks) and an open question is answered "no" and closed when the till LOCKS or LOGS OUT.
//   - HOW (so it can be audited): 62 functions are now async (the ones that ask, and the 4 delete functions that use the answer of _confirmLinkedStockDelete, which they now await). Checked with a parser, not by eye: no confirm used event / this
//     after the question; no caller used the return value of one of them except those four; every caller that runs more code right after the call was read (all either run no more code, or ask only when a flag is off, so they still finish at once:
//     openScanReceive from the till, _srClose(true), _stClose(true)); one call sits in a try/catch (_tillSrStart: openScanReceive in the till skips its question, so it is still synchronous). A failure after a question is now an unhandled promise rejection
//     rather than a thrown error (nothing in the code relied on catching it).
//   - CHANGED ON PURPOSE: (1) "Reject this entry" and "Reject this stocktake" asked for a reason with prompt(), and Cancel rejected anyway; Cancel now backs out and the button says Reject / Reject all. (2) Three messages told the person which BROWSER button to press
//     ("OK = continue it / Cancel = delete it", "Cancel to stay here, OK to go to Clock Out"); they are reworded and the buttons say what they do (Continue it / Delete it; Go to Clock Out / Stay here). (3) The reorder list's "copy this list" fallback is a box
//     with the text selected and a Done button (it was prompt()). (4) A question always has two named buttons, not the browser's OK / Cancel.
//   - FOCUS BACK TO THE OPENER for every pop-up (before, only Staff pop-ups): the rename box, the table box, the delete question, a version preview now give the focus back to the button that opened them (checked by keyboard). Every pop-up that has a title
//     is a named, modal DIALOG for a screen reader (role, aria-modal, aria-labelledby), and its focus starts on the box itself, not in a text box.
//   - NON-TEXT CONTRAST. The step-16 text check did not measure field edges or icons. Measured now (over 100 fields and over 150 icon buttons, 14 screens, light and dark): icons were fine; field edges were not: the search box, the three list selects, the editor's selects
//     and boxes were 1.1 to 2:1. A new token --field-edge (dark #6B7F99, light #7B8999: at least 3:1 on every surface) is used for the Books fields (list search and selects, the editor's selects and boxes, the link / table / rename boxes, the title and the formula
//     bar, which now have a visible bottom edge) and for the new question box. The print-preview window's Paper / Orientation selects were #bbb (1.8:1): #767676. The .fi look of every OTHER form in the app is unchanged (the same fix would touch the whole app).
//   - KEYBOARD FOCUS RING. Tabbing through the Books screens (about 150 controls, both themes) found three controls with no ring: the document title, the formula bar and every sheet cell (outline:none; a cell only changed its fill). All three now show the ring.
//     The formula bar's box was 20 px high (a finger target should be 24 px or more): 28 px.
//   - THE BROWSER'S ACCESSIBILITY TREE (not my own check of names): read on 15 screens: more than 1000 interactive items, none without a name; the sheet's cells are in the tree as A1, B2...; the Share, History, preview, table, link and rename boxes are named, modal dialogs; a
//     question is an alert dialog; the toast is a polite live region; the table box's message line is an alert region. The preview was NOT a dialog (no role): fixed above. The print-preview window: every control is named, the page has a language and a title, all its text is 4.5:1.
//   - PHONES (desktop Chromium with touch: Pixel 7, a 360x640 Android, an iPhone 13-sized profile, Pixel 7 landscape): no Books screen is wider than the phone; every control is at least 24 x 24 px; menu rows and box buttons are 44 px or more high; History > a version > Restore > a question
//     answered by TAPS works on all four. NOT the iPhone's Safari engine or Android's own browser: only the sizes, the touch events and the user agent.
//   - TWO PHONES SYNCING THE HISTORY, with the app's own merge code (_fbCanon, _fbMerge, _fbApplyTake, _fbPlan) and a simulated cloud, following the app's own pull-then-push cycle: a second phone gets the document and its 5 versions; both phones edit the SAME saved state offline and each keeps a
//     version of it; after both sync they hold the same rows, the edit conflict is settled by the app's existing rule, and the next Save clears the duplicate and the oldest version and every deletion reaches the other phone and does not come back; a third phone gets the same 5.
//     FOUND AND FIXED: the same saved state kept by two phones was LISTED TWICE (two rows with the same time). History now lists a state once (the row made first) and the next version-making Save deletes the extra row (_bvOf, _bvPlus).
//     KNOWN LIMIT, shown by the test: the edit that LOST the conflict is not kept as a version anywhere (versions keep the states a Save replaced, not the states a sync replaced).
//   - WHAT THE HISTORY COSTS (measured): a busy depot of 40 documents of 25 KB (20 with a 90 KB picture) saved 8 times keeps 33 versions = 1.91 MB, because the 2 MB cap binds (about one version per large document; ordinary invoices and letters of 1 to 3 KB keep all 5);
//     the data on that phone goes from 0.96 to 2.87 MB; writing it to the phone's storage took 14 ms here. A typical Save (20 KB document, 5 versions) sends 39 KB (the document + one version row); with the history inside the document it would send 118 KB every Save.
//     A NEW phone's first sync reads up to 1.91 MB of history: about 195 s at 10 KB/s, 39 s at 50 KB/s. With the phone's storage full (this browser's localStorage fills at about 4 MB) saving does not fail: the whole data, history included, is kept in IndexedDB, and
//     the next start uses the newer IndexedDB copy.
//   - USER GUIDE: the paragraph on messages now says what they look like (toast, box with OK, question with Cancel / Confirm, Escape, the cursor goes back).
//   - TESTS (all in this folder; run_books_tests.js runs the lot): test_dialogs.js (82 checks: the three boxes in index.html and askYes in pos.html, keys, focus, stacking over a form, queueing, light and dark, real converted flows, no pop-up box opened in the whole run),
//     test_books17.js (79 checks: sections above), test_books16.js (97), test_books15.js (89), test_books14.js (98). In test_dialogs.js and test_books17.js a real browser pop-up box of any kind during the run fails it (Playwright's dialog event; nothing is stubbed to hide one).
//   - NOT DONE / NOT CHECKED, said plainly: (1) A REAL PHONE, the installed Android app / Median, Safari, Firefox, TalkBack, VoiceOver, NVDA: only Chromium on a desktop was available; names, roles and live regions were read from its accessibility tree, nothing was heard. (2) test_books1.js to
//     test_books13.js were not at hand and were NOT run: any that looks for an alert() / prompt() (or stubs confirm to say yes) must be checked: stubbed confirm / alert / prompt still work (see above), but a test that WAITS for a browser pop-up will not see one. (3) Of the 63 converted questions and 3 prompts in index.html, 6 flows were exercised end to end (deleteBudget, promoDelete, removeStaffPhoto, _confirmLinkedStockDelete; the prompts of rejectEntry and of the reorder list's copy box); the other 59 were checked only by the parser rules above and by loading the page with no error: use each once.
//     Of the 7 in pos.html only the box itself was exercised, not the till's flows (Log out, Close shift, Clear sale, Discard held sale, Save delivery): sign in to the till and try each once. (4) Outside this version's reach: forms in the rest of the app still use the older .fi look (3:1 not checked there).
//   - Ships on top of v0.3.249 (index.html + pos.html + sw.js).
//
// Previous version: v0.3.249 (2026-12-11) — Books step 16: keyboard (Ctrl+S, Escape), messages instead of pop-up boxes, the insert-table boxes, accessibility, light / dark theme, User Guide (index.html, sw.js; NO new file; NO data change)
//   - WHY: the last step of the Books plan: make it usable from a keyboard and a screen reader, make it read well in both themes, stop using the browser's pop-up boxes, and leave the work tested and written down.
//   - CTRL+S (Command+S on a Mac) SAVES the open document, whether the cursor is in the page, the title box, a cell or the formula bar. The browser's own "Save page as" is always stopped while the editor is open; with a question or a menu showing
//     nothing is saved behind it; a locked document says why it cannot be saved; holding the keys down saves once; Ctrl+Shift+S and Ctrl+Alt+S are left alone; with no document open the key is the browser's. The Save button says "Save (Ctrl+S)"
//     and Undo / Redo carry aria-keyshortcuts. Already there and now tested: Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z (Word and sheet), Ctrl+F (find, Word), Ctrl+D (fill down, sheet).
//   - ESCAPE closes the Books boxes the app did not close (the link, table, rename and new-number boxes, a version preview, the customer picker, the delete question) and answers the editor's "Save changes?" question "Keep editing" (as the phone's
//     Back does). A box the app locks open stays. NOT DONE: focus does not return to the button that opened a box (it does for a menu).
//   - NO MORE POP-UP BOXES. All 27 alert() calls in Books are now toasts (_beSay: 6 seconds), and the 4 prompt() calls of Insert table are gone. alert() and prompt() are browser pop-ups that some phones and installed apps never show, that stop the whole
//     app, and that a screen reader meets without warning. THE TOAST IS NOW ANNOUNCED: #update-toast has role="status" aria-live="polite" (this is the app's one toast element, so every toast in the app is announced, not only Books').
//   - INSERT TABLE asks in a box of the app (Word: Rows and Columns; sheet: Data rows and Columns), with the same look as the link box: whole numbers only, a message in the box when one is wrong (the box stays open), Enter inserts, Cancel or Escape
//     closes it, Undo takes the table out. NEW LIMITS (before, any number was taken and a huge one froze the page): Word 1-100 rows and 1-12 columns; sheet 1-500 data rows and 1-26 columns.
//   - ACCESSIBILITY (checked screen by screen, see below): the editor's back arrow was just "←": named "Back to Books"; the title box, the formula bar and the rename box have names; EVERY SHEET CELL is named by its place (A1, B3...); the editor's
//     question has aria-describedby. Nothing was found without a name on the 25 screens checked after the fixes.
//   - LIGHT AND DARK THEME: the 25 Books screens were measured for the contrast of every piece of text, in both themes. ONE REAL FAULT, in the dark theme and also in the History preview: a TABLE IN A WORD PAGE took the app's table look: its text was the dark
//     theme's pale grey on the WHITE page (1.2 to 1, unreadable) and its header cells were muted, UPPERCASE, letter-spaced and on one line (in both themes; the PDF and Word file never had that look, so the editor did not match its own output). The page
//     now gives its tables the page's own ink and ordinary headers (.be-word-area and .bv-pv table th / td; a colour set on the text itself still wins). After the fix every screen reaches 4.5 to 1 (3 to 1 for large text) in both themes.
//   - USER GUIDE: the Books section has new paragraphs for Sharing (step 14), History (step 15) and the keyboard and Insert table (this step), and no longer says Share is only "a file or text through the share sheet".
//   - CODE: _beSay; _beTableAsk / _beTableApply / _beTableDo / _beSheetTableDo (beInsertTable and beInsertSheetTable now open the box); the Ctrl+S and Escape handlers beside the other Books keyboard code; BE_TBL_* limits; CSS for tables in the page and
//     the preview; aria-label on 6 elements and every sheet cell; role=status on the toast.
//   - NOT CHANGED: what is stored or synced, who can do what, the edit window, Send, Share, Download, History, templates, the engine, sheet.js, ooxml.js, pos.html, gate.js, database_rules.json.
//   - TESTS: test_books16.js (97 checks) is new; run_books_tests.js runs every test_books*.js in the folder and says which pass. test_books15.js had one check changed (a read-only Restore now answers with a message, not an alert).
//     ANY EARLIER test_books*.js THAT LOOKS FOR AN alert() OR A prompt() (a read-only account, a locked or missing document, Insert table) WILL FAIL NOW: change it to look for the toast / the box. These were not at hand, so they were NOT run.
//   - LIMITS / NOT CHECKED: (1) on a phone: the installed Android app / Median, a real screen reader (TalkBack, VoiceOver, NVDA): names, roles and the live toast were checked in the page, not heard. (2) The contrast check measures text against its
//     background colour; it does not measure icons, borders or a background picture. (3) The sheet's 702-column maximum is unchanged; only the template table is limited to 26. (4) The preview windows of Print PDF are separate pages and were not part of
//     this check. (5) Pop-up boxes elsewhere in the app (outside Books) are untouched.
//   - Ships on top of v0.3.248 (index.html + sw.js). THIS COMPLETES THE BOOKS PLAN (steps 1 to 16).
//
// Previous version: v0.3.248 (2026-12-10) — Books step 15: version history (the last 5 saved states of a document, who saved each and when, a preview, Restore) (index.html, sw.js; NO new file; NO database_rules.json change; ONE new list in the depot's data: bookVersions)
//   - WHY: a Save replaced the document for good. A paragraph deleted by mistake, a table overwritten, a price list saved over: gone, unless the person had downloaded a copy. Nothing showed who last changed a document or let them go back.
//   - WHAT IS KEPT. When a Save CHANGES THE CONTENT of a document, the state it replaces (what was saved before) is kept as a VERSION: who saved it (updatedBy), when (updatedAt), the name it had, and its content (Word: the cleaned HTML; sheet: the cells with
//     empty rows and columns cut off, and their formatting). The text copy of a Word document is not stored (it is worked out from the page). Nothing is kept for: a rename on its own, a Save with no change, a state with nothing in it, a state over 1 MB
//     (the Save says "the version it replaced was too big to keep"). A new version is kept at most once every 20 minutes per document (BE_VER_GAP_MS), so a morning of Saves is ONE step back, not twelve; a Save right after a RESTORE always keeps the state
//     it replaces, so a restore can always be taken back.
//   - LIMITS (constants at the top of the new block): BE_VER_KEEP = 5 versions per document; BE_VER_DOC_BYTES = 1 MB for all the versions of one document; BE_VER_TOTAL_BYTES = 2 MB for the whole depot. Over a limit the OLDEST go first; the newest version of
//     a document and the one just made are the last to go (so a depot with many documents can lose the older versions of another document to make room: the 2 MB is shared). The same state is never kept twice (two phones saving the same change).
//   - WHERE IT IS STORED. A new list, DATA.bookVersions (in DEFAULT as []; an older copy of the data loads with an empty list). One row per version, with an id (bv_<ms>_<n>): the sync (delta sync v2) stores a list of rows with ids ONE ROW EACH, so a version is
//     written to the cloud ONCE and never sent again, and the document's own row stays as small as before (the sync sends a row whole whenever it changes; versions inside the document would have made every Save send all of them). Checked: _fbCanon reads the
//     list as 'keyed'. database_rules.json has no check on the fields of the depot's data, so no rules change. The size gate of step 3 (2 MB per document) counts the document only, not its history. Clear All Data rebuilds the data from DEFAULT, so the history is
//     cleared with the documents (its contents are not copied into the audit log, which keeps 2000 lines). Deleting a document deletes its versions in the same update. The Depot Assistant is given the documents only, never the history.
//   - THE HISTORY BUTTON (🕘 History, in the editor next to Share) lists "Now: saved <when> by <who>" and the earlier versions, newest first, each with when, who saved it, its size and its first words. A version opens as a PREVIEW (the words, or a table of what
//     the cells showed, with formulas worked out and Kwacha / percent / date formats; the first 40 rows and 12 columns). The preview is cleaned like every document before it reaches the page (scripts, event handlers and javascript: links are removed), and a
//     version whose id is odd is neither listed nor openable (its id goes into a button). History opens only from the editor of a document this login can open, so another login's documents and history are not reachable from the app.
//   - RESTORE (button in the preview): the version is put on the screen as an UNSAVED change (the title stays as it is; a rename is not undone). The person looks at it, then Saves it or leaves without saving. Undo brings back the text that was there (Word: the
//     editor's Undo; sheet: Undo), unsaved changes included. If there are unsaved changes the preview says that Restore replaces them. The Save that follows logs EDIT "Edited "<n>" (restored the version of <when> saved by <who>)". A read-only account sees
//     the preview and no Restore; a document PAST ITS EDIT WINDOW (locked) cannot be restored over: its preview has "Make a copy of it" instead, which makes a new document from the version (Copy of <name>, owned by this login, with a fresh window and no
//     history of its own; a numbered document gets the next number, as Make a copy always did). beMakeCopy has a third, optional argument for this (the content to copy).
//   - FIXED, a miss of step 14: v0.3.247 said Share "works on a PC", but _beApplyLock (step 4) still HID the editor's Share button on any device with no share sheet, so on a PC the button was not there (the row menu of the list had Share; the editor did not).
//     It is now always shown. test_books14.js did not catch it because it clicked the button by code; test_books15.js checks the button's own display on a device with no share sheet.
//   - CODE: new block "VERSION HISTORY" before DELETE (BE_VER_*, _bvWhen, _bvBlank, _bvMake, _bvOf, _bvFind, _bvDue, _bvPlus, _bvExcerpt, beHistoryFlow, _bvPreviewHtml, bvShow, bvRestore, bvCopy); saveBookFromEditor keeps the version in the SAME updateData as the
//     document; _beDoDelete removes the versions; _beHtmlToText (the line-by-line text of a page, taken out of _beShareBits and used again here); the History button and its CSS (.bv-*); DEFAULT.bookVersions; _beApplyLock (Share always shown).
//   - NOT CHANGED: what a document record holds (no field added), who can open / edit / delete / send / share a document, the edit window, Send, Share, Download, the size gate, templates, the engine, sheet.js, ooxml.js, pos.html, gate.js, database_rules.json.
//   - LIMITS: (1) A version is made only by a Save that changes the content. The state between two Saves, and every Save inside the same 20 minutes, is not kept (the draft on this phone covers unsaved work). (2) Only the last 5 versions, and only while they fit in
//     1 MB for the document and 2 MB for the depot: a document with big pictures keeps fewer, or none (it is told). (3) The whole history lives in the depot's data, so it is on every phone of the depot and counts in the phone's storage (up to 2 MB more than
//     before) and in a first sync of a new phone. (4) Versions made on two phones are both kept (until the limit); there is no merging of text between them. (5) A document someone deleted on another phone takes its versions with it when that deletion arrives.
//     (6) The User Guide was not changed (its Books paragraph was not found by search; add one line about History there). (7) A PDF / Word / Excel file of an OLD version is not offered: Restore it (or Make a copy of it) and then Download.
//   - NOT CHECKED: on a phone (the installed Android app / Median, a real sync of the new list between two phones, how the 2 MB of history affects the phone's storage and a first sync on a weak signal). Checked in a real desktop Chromium with test_books15.js
//     (89 checks, the real index.html, the real editor, Save, History, preview, Restore and Undo, a sheet, a locked document, read-only, another login's document, odd ids, a version carrying scripts, deleting a document, the limits, the Share button without a
//     share sheet) and screenshots at 390 px wide; test_books14.js (98 checks) was re-run and passes. test_books11.js, test_books12.js and test_books13.js were NOT run (not at hand): run them. test_books15.js is not part of the app and is not precached.
//   - Ships on top of v0.3.247 (index.html + sw.js).
//
// Previous version: v0.3.247 (2026-12-09) — Books step 14: Share (print preview first, the real Word / Excel file, WhatsApp, email, the share sheet) (index.html, sw.js; NO new file; NO rules change)
//   - WHY: Share could only hand over a web page (.html) for a document and a CSV for a sheet, or the bare words, and only on a phone that has a share sheet. Nothing let the person look at the pages first, and the real files of step 13 could not be shared.
//   - SHARE now opens a menu (the same kind as Download), from the editor AND from the row menu of the list (new row: Share). LOOK FIRST: PRINT PREVIEW, the first row. It is the preview Download > PDF opens: the pages with the letterhead, the paper
//     and the page numbers; its button "Share to WhatsApp / Social" sends the pages as a PDF (made on the phone). A sheet previews from the open sheet only, as Download > PDF does, so the list's Share has no preview row for a sheet. SEND AS:
//     WORD FILE (.docx) / EXCEL FILE (.xlsx): the real file of step 13, handed to the phone's share sheet (WhatsApp, email, Drive, Bluetooth...). A phone lets a page open its share sheet only straight after a tap; if making the file took too long,
//     a "Ready to share" screen (file name and size) asks for one more tap, with "Save to this phone instead". A device with no share sheet for files saves the file to Downloads and says to attach it. WHATSAPP (text): the words in a message
//     (the title in bold). EMAIL (text): the words in an email with the title as the subject. OTHER APPS (text): the phone share sheet with the words (only on a device that has one). The Share button no longer says "not available" on a PC:
//     the preview, the file (saved), WhatsApp and Email all work there.
//   - THE TEXT: a Word document's own text with the company line at the end when the letterhead is on (as before); a sheet is one line per row, cells separated by " | ", each cell as it SHOWS (a formula's worked-out result, Kwacha, percent and
//     date formats, an error as its code) from the saved copy, empty rows and columns at the end dropped. A table in a Word document gives " | " between cells. A document with no stored text (a template, a copy sent before step 4) used to run all its
//     paragraphs together on one line; it now gives a line for each heading, paragraph, list item, table row and line break.
//   - WHATSAPP AND EMAIL PUT THE TEXT IN A LINK, which cannot carry a file and has a size limit: the text is cut at a line when over 3000 (WhatsApp) or 1800 (email body) encoded characters, ends with "…", and the person is told to share the file to
//     send all of it. A half of an emoji is never left at the cut. The title cannot break the bold (a * in it is dropped).
//   - SAME RULES AS BEFORE: a login sees and shares only its own documents; a Staff login has no Books; Share saves the open document first, and shares the SAVED copy (so what is sent is what is in Books); a document past its edit window can still be
//     shared. The audit log (SHARE) says what happened: "Shared ... with the phone share sheet as text / as a file (Invoice.docx)", "Opened WhatsApp with the text of ...", "Opened an email with the text of ...", "Saved ... to attach (no share sheet
//     for files here)". For WhatsApp and email it says OPENED: the app is opened with the words in it, and nothing can tell whether the person then sent it. Closing the share sheet is silent and is not logged.
//   - CODE: the part of Download that makes the Word / Excel file is now _bkMakeOffice (Download calls it, so do Share); Download's behaviour, file names and messages are the same. The old "As a file" (an .html / .csv) is gone from Share; _beShareBits
//     is kept (its text is still used).
//   - NOT CHANGED: the Download menu, Send to another login, the editor, templates, the engine, sheet.js, ooxml.js, pos.html, database_rules.json, anything stored or synced.
//   - LIMITS: WhatsApp and email carry text only (a file goes through the Word / Excel row, where the person picks the app). A PDF from the preview is the pages as a picture (the text in it cannot be selected or searched; Print / Save PDF in the
//     preview gives a PDF with real text). Share does not choose a WhatsApp contact or an email address: the app asks. The sheet's PDF needs the open sheet.
//   - NOT CHECKED: on a phone: the real share sheet, the WhatsApp and mail apps opening from the links, the installed Android app and the Median app (a wa.me / mailto link may open differently in a webview), Safari on an iPhone. Checked in a real desktop
//     Chromium with test_books14.js (98 checks: the real index.html, the menu for a Word document and a sheet from the editor and from the list, the real preview window and its "Share to WhatsApp / Social" making a real PDF, a file shared and saved,
//     a tap that went stale, closing the share sheet, two quick taps, ooxml.js missing, cutting a long text, emoji, another login's document, a Staff login), with the phone parts (the share sheet, opening a link) replaced by recorders so nothing is
//     really sent. test_books11.js, test_books12.js and test_books13.js were NOT run for this step (they were not at hand): run them, because Download's file-making code was moved into _bkMakeOffice. test_books14.js is not part of the app and is not precached.
//   - Ships on top of v0.3.246 (index.html + sw.js).
//
// Previous version: v0.3.246 (2026-12-06) — Books step 13: real Word (.docx) and Excel (.xlsx) downloads, and the file names (index.html, sw.js and the NEW file ooxml.js; sheet.js has one addition; NO rules change)
//   - WHY: a Word document could only be downloaded as a PDF and a sheet only as a CSV, and the names were wrong: the saved name still carries ".docx" or ".csv", so the file Save as PDF suggested was "Invoice.docx" with a PDF inside.
//   - NEW FILE ooxml.js: writes Office files here on the phone (a small zip writer plus the Word and Excel XML), shared like sheet.js. UPLOAD IT next to index.html. If it is missing the app still starts; Word file and Excel file say
//     "the file writer (ooxml.js) did not load" and PDF and CSV still work. It is a "soft" precache file with the same offline rule in the fetch handler below. It needs sheet.js for a sheet (the figures, dates and formulas).
//   - DOWNLOAD now asks which kind of file (a menu, like the other Books menus): a Word document gives WORD FILE (.docx) or PDF; a sheet gives EXCEL FILE (.xlsx), PDF (from the open sheet, with its filter if one is on) or CSV (plain text, values and
//     formulas as typed, exactly as before). From the Books list a sheet offers Excel and CSV (a PDF of a sheet needs the sheet open). Print PDF on a Word document goes straight to the PDF.
//   - THE WORD FILE: paragraphs, headings 1 to 3 (Word heading styles) and 4 to 6, bold, italic, underline, strike, subscript, superscript, font, size, colour, highlight, alignment (left, centre, right, justified), indents, quotations, code blocks,
//     rules, page breaks, bullet lists and numbered lists (nested, each list restarts, "start" and a, A, i, I types), links (web, mail and phone addresses only: never javascript: or a file path), pictures (png, jpeg, gif; webp is turned into png
//     because Word cannot read webp; each picture is stored once even if used twice; wider than the page is shrunk to fit), tables (borders, cell shading, column widths, header row that repeats on every page, columns across, rows down, a table inside
//     a cell). The look is the editor's: Times New Roman 14 pt with 1.8 line spacing. The LETTERHEAD is the header of the first page (logo, or the initials on the brand colour when there is no logo; company, place, address, phone; a line in the
//     brand colour), and the footer is the Books footer with "Page X of Y" on every page. Paper size (A4 or A5), orientation and whether the letterhead is on come from the page setup of step 7. Scripts, styles, frames and unsafe pictures in a
//     document are ignored (the text of a script is never written). The title and the login are in the file properties.
//   - THE EXCEL FILE: numbers are numbers; dates (yyyy-mm-dd) are real dates; FORMULAS ARE REAL FORMULAS with their worked-out result stored beside them (so a viewer that does not recalculate shows the right figures, and Excel recalculates when it
//     opens the file); errors are error values; TRUE/FALSE are booleans. Kwacha, Number, Percent and Date formats, bold, alignment, fill, borders, column widths and the frozen row all come across. Two things are made explicit so that Excel works a
//     formula the way the sheet does: AVG is written AVERAGE, and VLOOKUP with three arguments is written with FALSE (the sheet matches exactly; Excel's default is approximate). A formula the sheet cannot read is written as the text it is (Excel
//     would refuse the whole file for it). 007, a phone number such as 0977123456 and any number of more than 15 digits stay text (Excel would drop the zeros or round the digits). A date typed into a Kwacha, Number or Percent cell stays text.
//     A filter is not exported (the file holds every row). The sheet's name is the document's name.
//   - THE FILE NAME is the document's name WITHOUT the ".docx" or ".csv" the saved name carries (also when it is there twice), with the characters a phone or computer refuses (/ \ : * ? " < > | and control characters) turned into spaces, cut to 80
//     characters, and the extension of the file that is really made: Invoice.docx, Prices.xlsx, Prices.csv, and the name Save as PDF suggests (no ".docx" or ".csv" in it). A document with no usable name is "Document" or "Spreadsheet". The saved name
//     itself is not changed. The rule is in index.html as well as in ooxml.js, so the names are right even when ooxml.js is missing (a test keeps the two the same).
//   - sheet.js: one addition, Sheet.toExcel(formula): the formula as an Excel file must hold it, or null when the sheet cannot read it. Nothing else in sheet.js changed, so pos.html is not touched.
//   - NOT CHANGED: the CSV text, Share, the Print PDF of a sheet (it keeps its page setup, filter and letterhead), the Word editor, templates, the engine, pos.html, database_rules.json, anything stored or synced.
//   - LIMITS: the files are not compressed (a zip made without compression: every Office program opens it; the XML is small, a picture is as big as it was). The Word file keeps what the editor can make and nothing more (no comments, no tracked
//     changes); fonts are the ones named in the document (Times New Roman by default), so a phone or computer without a font shows its nearest. Column widths in a Word table are as set in the document, or shared equally. Excel draws the "thin" line
//     for every border. A sheet's PDF is made from the open sheet only. Excel opens the file and recalculates it, so a TODAY() figure is today's date in Excel, not the day it was downloaded.
//   - NOT CHECKED: in Microsoft Word and Microsoft Excel themselves, on a phone (the download itself in the installed Android app, and in Safari on an iPhone), in the Median app. Checked in a real desktop Chromium with test_books13.js (164 checks:
//     the zip and every part of the files looked inside; every relationship, picture, list, table, letterhead and footer; hostile and odd documents; the real Download menu in the real index.html, once with ooxml.js missing) and, with other
//     tools, the same kinds of files were opened in LibreOffice, the Word files were checked with the Word schema validator, and the Excel formulas were recalculated in LibreOffice and compared with the sheet's own figures (28 of 28 readable
//     formulas agreed). test_books11.js (304) and test_books12.js (338) still pass. test_books13.js is not part of the app and is not precached.
//   - Ships on top of v0.3.245 (index.html + sw.js + the new ooxml.js + sheet.js).
//
// Previous version: v0.3.245 (2026-12-06) — Settings step 15: a search box at the top of the Settings menu (index.html, sw.js; NO rules change)
//   - WHY: the menu is now ten pages (admin) holding about thirty sections, and finding "where do I change the logo" meant opening pages to look.
//   - ON THE PAGE: a search box under the "Settings" title. While there is text in it the menu is hidden and a list of matches shows instead: the pages whose name or line matches, and the sections inside the pages (their title, their grey line and a few words people use).
//       Typing "print" gives Printer first. "logo" gives Branding, "timeout" Staff & records policy, "currency" Display preferences. A word matches the start of a word, every word typed must match, and a page or section whose own name starts with the word comes first, then names that contain it, then lines and keywords that have the whole word, then those that only start with it (so "logo" finds Branding before "logout").
//       Tapping a page opens it. Tapping a section opens its page and scrolls to the section (below the sticky bar of step 6). Enter opens the first match, Escape or the x clears the box, and an empty box brings the menu back. Nothing found says so and suggests a shorter word.
//       Opening a page, or coming back to the Settings tab, starts with an empty box. The text is kept if the menu redraws while you type (a sync, a save), but the keyboard may close.
//   - WHO SEES WHAT: the search uses the same list of pages the menu is drawn from (_stgxCats), so it never offers a page the menu does not show: My Sites only where sites are on, Till rules only for an Admin or Manager, and the Staff list for everyone else.
//       The Admin's "Login history" result is the all-accounts one.
//   - HOW (index.html): _STGX_KEYWORDS, _stgxCats, _stgxWords, _stgxSearch, _stgxResultsHtml, stgxSearchInput, stgxSearchClear, stgxSearchKey and stgxGo above _renderSettingsMenu; the menu draws the box, the results and a wrapper (#stgx-main) round the account card, groups and footer;
//       two variables next to SETTINGS_VIEW; openSettingsCategory and the tab switch clear the box; CSS .stgx-sb, .stgx-sx, .stgx-nores and .stgx .sh{scroll-margin-top}. The pages and the section cards are unchanged; the page list of the menu is now one function instead of a line in the menu.
//   - KNOWN LIMIT: the section list is the static one (SETTINGS_CATS match + _STGX_SECTIONS), not what the page really draws. A result can point at a section that is not shown at that moment (Install on this phone once installed, Danger zone while the account is suspended):
//       the page then opens at its top. The keywords are mine (a lexicon in _STGX_KEYWORDS): add a word there if people look for a section by a name it does not have.
//   - TESTS (run in a sandbox, not shipped): the real search functions against the real page lists, for the Admin and for Staff, with sites on and off: ranking (print, password, recovery, currency, logo, timeout, team, login history, several words), no duplicate Printer row, a page the person does not have is never offered,
//       typing, clearing and Enter, the menu drawn with and without a query, the query escaped, opening a result clears the box and scrolls to the right section (and not for the first one), and every section in a page list has words and a line. Every script block still parses.
//   - NOT CHECKED: on a phone or in a browser (the look of the box and the result rows, the keyboard, the scroll under the sticky bar, a 360px screen, light and dark).
//   - STILL TO DO in the Settings list: 10, 12, 16, 17.
//   - Ships on top of v0.3.244 (index.html + sw.js; pos.html is unchanged).
//
// Previous version: v0.3.244 (2026-12-05) — Settings step 14: a one-line footer, and App info (version, last sync, Check for updates) in Help & About (index.html, sw.js; NO rules change)
//   - WHY: the footer ("Shop Inventory & Sales Manager \u00b7 \u00a9 ... \u00b7 General Purpose Business Management Software") wrapped badly on a phone. It was also showing under the LAST section of whichever page the generator ended with \u2014 on Data & Backup, under the
//       Danger zone \u2014 because the page filter's rule for dropping it looked for a plain "&" and the browser writes "&amp;". And nothing in Settings said which version a phone runs, or let anyone ask for a newer one.
//   - FOOTER: one line, "\u00a9 2026 NEXLITE DIGITAL SOLUTIONS LIMITED" (the year follows the date; linked to the website; 15px; balanced over two even lines on a very narrow phone rather than one long and one short). It is at the bottom of the Settings menu
//       and of Help & About, and nowhere else. The two page generators no longer carry a footer, so Data & Backup ends with the Danger zone (step 13) and nothing under it.
//   - APP INFO (Settings > Help & About, the last section, for every role): VERSION (SW_VERSION); LAST CLOUD SYNC ("today 09:14", "yesterday 18:02", a date, or "Not yet"), which follows every sync through the same call that moves the account card's dot;
//       and a CHECK FOR UPDATES button with its message under it. One more section title and line: "App info \u2014 Version, last sync and updates".
//   - CHECK FOR UPDATES: it asks the server which version it ships by reading sw.js (the file the browser itself compares to know there is an update): fetched from the network with the cache off, a changing query, and a 12 second limit
//       (the service worker passes sw.js straight through). The answer is one of:
//         no signal \u2014 "No internet. Connect and try again."; the server cannot be reached, answers an error, or hangs \u2014 "Could not check for updates. Check your internet and try again."; a file that names no version \u2014 "Could not read the latest version.";
//         the same version, or the server's is OLDER than this phone's \u2014 "You have the latest version" (with the version);
//         a NEWER one \u2014 in the Android app (Median): its page cache is cleared and the new page is loaded after 0.7 seconds, stamped with the NEW version so it does not reload twice ("Version vX found. Updating\u2026");
//         in a browser or installed web app: the service worker is asked to update, and the message says to tap the bar that appears at the top (the existing "New version available" bar, from the existing updatefound handler).
//       A version that is not numbers and differs from this phone's counts as newer. While it runs the button reads "Checking\u2026" and a second tap does nothing; a failure frees the button at once.
//   - NOT CHANGED: the sign-in and landing screens' own footers (the landing one still says "General Purpose Business Management Software"); the header menu's version and sync lines; the update machinery itself (updatefound, NEW_VERSION, medianUpdateCheck).
//   - TESTS (run in a sandbox, not shipped): the real _stgxVerCmp, checkForUpdates, _stgxSyncRefresh, _stgxFooter, _renderAppInfoCard, and the real _renderSettingsCategoryPage and filter for Admin and staff. Update check: offline, a failing network, a 404, a file with no version,
//       the same version, an older server, a newer one in a browser (the update is asked for once), with no service worker support or registration, a newer one in the Android app (cache cleared, page changed after 0.7 s with the new stamp, a second tap ignored),
//       a hanging request cut off at 12 seconds. Pages: Help & About ends with App info then the footer (once), Data & Backup ends with the Danger zone and no footer, no other page has a footer; neither generator holds the long footer (the check fails when it is put back).
//       Every script block still parses.
//   - NOT CHECKED: on a phone. The real update was not run: the Android app's page change, and the browser's service worker finding the new sw.js and raising the bar, were only exercised through stand-ins. The look of the footer and the App info rows
//       (text-wrap: balance needs a recent Chrome or WebView; an older one just wraps) was not seen, light or dark.
//   - STILL TO DO in the Settings list: steps 10, 12, 15, 16 and 17.
//   - Ships on top of v0.3.243 (index.html + sw.js).
//
// Previous version: v0.3.243 (2026-12-05) — Settings step 13: a separate danger zone, and a company name that really has to be typed to delete the account (index.html, sw.js; NO rules change)
//   - WHY: "Delete My Account" sat in My Account right beside Suspend (a reversible action), and "Clear all data" hid as a small link at the bottom of the Data Management card under its own little "Danger zone" label.
//       The confirm step also had a gap: it asked for the company name, but a company with no name was "matched" by typing nothing, and the Delete Forever button was never switched off.
//   - ON THE PAGE (Settings > Data & Backup): the last section is now DANGER ZONE, a card with a red outline: one short warning ("These actions are permanent and cannot be undone. Export a backup first."), then two rows. Each row has
//       a bold name, one line saying what it does, and an outline red button (a destructive action is never the solid green one):
//         CLEAR ALL DATA \u2014 removes stock, staff, payroll, books and other business records; till sales and the audit log are kept (what clearAll() does).
//         DELETE ACCOUNT \u2014 removes the company from this phone and from the cloud, with no way back; a company that has till records is closed through support, because the database rules keep those (what the flow already did, after four steps).
//       The small link under Data Management is gone, so there is one danger zone, not two. MY ACCOUNT now holds only Suspend (with one line: it locks the app for everyone until an Admin reactivates it, nothing is deleted) or, when the
//       account is suspended, Reactivate. Section lines: "Danger zone \u2014 Actions that cannot be undone"; "My account \u2014 Pause this account, or turn it back on".
//       Same rules as before: Admin only; a suspended account is not offered Delete (it never was) but is still offered Clear all data.
//   - THE CONFIRM STEP (deleteAccountStep3 and 4): the four steps, the admin password, the till-records check and the wipe are unchanged. What changed:
//       1. A company with NO name is asked to type the word DELETE. Before, an empty name was "typed" by typing nothing and the step passed.
//       2. Delete Forever is off until what is typed matches (checked as you type), and the red message goes away when it matches. Step 4 checks again, so nothing else can carry on.
//       3. Capitals, spaces at the ends and doubled spaces do not matter (the name is shown in capitals, as before); the keyboard starts in capitals.
//       4. The first dialog told people to export from "Settings \u2192 Export JSON", which is not there any more. It now says Settings \u2192 Data & Backup \u2192 Export Backup.
//   - HOW (index.html): CSS .stgx-dz, .stgx-dzw, .stgx-dzr, .stgx-dzt, .stgx-dzd, .stgx-dzb (next to the save-feedback rules, scoped to .stgx). _renderAdminSettings: the danger link leaves Data Management, Delete leaves My Account, and the Danger Zone
//       card follows My Account. SETTINGS_CATS data-backup also matches "Danger Zone"; _STGX_SECTIONS has its words and line, and the new line for My Account. New: _delConfirmName, _delConfirmTyped, deleteAccountCheck.
//   - NOT CHANGED: the Privacy Policy (section 7) still says an Admin deletes the account "under Settings \u2192 Data & Backup \u2192 My Account"; the button is now in Danger zone on the same page. That text is yours to word (it carries a "last updated" date),
//       so it was left alone. The page footer line still shows under the last section of Data & Backup, as it did under My Account: the filter's footer rule looks for a plain "&" and the browser writes "&amp;", so it never matches. Step 14 reworks the footer.
//   - TESTS (run in a sandbox, not shipped): the real confirm functions against stand-ins (a name with odd spacing, three kinds of empty name, a name with HTML in it, wrong text, right text, the message clearing); the real Data Management and My Account / Danger Zone
//       markup through the real page filter for Data & Backup, normal and suspended: titles in order, the danger zone the last section, one Delete and one Clear button and both inside it, My account without Delete, a manager never given the zone.
//       The title list was compared with the titles the Settings code really draws (30 and 30). The step 8 title tests pass again. Every script block still parses.
//   - NOT CHECKED: on a phone or in a browser (the red outline and the buttons were not seen, light or dark); a real account deletion (nothing was deleted: no cloud here).
//   - STILL TO DO in the Settings list: steps 10, 12 and 14 to 17.
//   - Ships on top of v0.3.242 (index.html + sw.js).
//
// Previous version: v0.3.242 (2026-12-05) — Settings step 11: clear save feedback in every card (index.html, sw.js; NO rules change)
//   - WHY: a save is meant to say what happened, and in the Settings cards it often did not. Every save calls updateData(), which re-renders the page, and eight of the handlers (shift hours, leave entitlement, stock tolerance,
//       the two edit windows, auto-logout, role timeouts, accent colour) held the message box in a variable from BEFORE the save: by the time they wrote "set to 8 hours" that box was gone from the page, so the person saw nothing.
//       In the longer cards (password, recovery PIN, manager PIN, discounts, wholesale, company details, recovery email) the message box sat at the TOP of the card, off screen once you had scrolled down to the Save button.
//       Company details and the recovery email said "saved" in a toast, the rest inline, in six different wordings.
//   - WHAT: one way, everywhere. After a save: a green "Saved ✓" line directly under the Save button, with a grey second line only where there is something to know (the currency note, the discount and wholesale summaries, "Keep it somewhere safe").
//       It clears itself after 6 seconds. A failure is a red line in the same place. A field that is wrong (a PIN that is too short, passwords that do not match, a company name left empty, a discount above the limit, an email that is not one)
//       gets its message directly under that field, the field is outlined in red, the first wrong field takes the cursor, and the message goes away as soon as the person types in it.
//       A button that is working (the password and PIN checks, the exchange-rate fetch) is greyed out and says what it is doing ("Updating…", "Saving…", "Removing…") until it is done, so it cannot be tapped twice.
//       The exchange rate update has its own message, under its own button, instead of writing into the currency one above the box.
//   - HOW (index.html): _fbOk, _fbErr, _fbInfo, _fbField, _fbBusy (+ _fbClear, _fbFieldsClear) just above saveCurrencySetting; the slot (an empty div whose id ends in -msg) and the field are looked up BY ID at the moment of writing, never held across a save.
//       Rewritten to use them: saveCurrencySetting, updateExchangeRateNow, saveShiftHours, handleBrandLogoUpload, saveBrandColor, saveLeaveEntitlement, saveStockTolerance, saveEditWindow, saveStaffEditWindow, saveAutoLogout, savePerRoleTimeout,
//       saveRecoveryPin, saveCompanyDetails, saveManagerPin, removeManagerPin, setTillExitPin, saveTillDiscounts, saveWholesaleSettings, saveMyEmail, changePw. The slots of the seven long cards moved under their buttons. CSS: .stgx-fb, .stgx-fe, .stgx-bad, .stgx-busy.
//       Nothing that is saved, checked or logged changed; only what is said, and where. _mpinMsg, _tdMsg and _twlMsg are gone (no caller left). Not scoped to .stgx: the same cards run in the Staff tab and the set-up screens and get the same look.
//   - SMALL CHANGES TO KNOW: "Select a currency" and the other checks now sit under their field; saving the currency you already have says so instead of clearing silently; "Passwords do not match" is now under Confirm password,
//       an empty new password says "Enter a new password", and the length check comes before the match check; Company details and the recovery email no longer use a toast for "saved" (the verify pop-up for an unverified email is as before).
//   - NOT CHANGED, ON PURPOSE: switches and choices that apply the moment they are touched (theme, text size, dashboard widgets, printer, stay signed in) show their effect and say nothing; the printer test, the fingerprint set-up and the account deletion keep their own
//       messages (they are actions, not saves); the pop-ups (Add user, Promotions, Roles) keep their own. The long hint paragraphs are step 16.
//   - TESTS (run in a sandbox, not shipped): the helpers and all 20 handlers were run against a small stand-in page. Checked: the message is written to the page that exists AFTER the save (the slot is replaced by a re-render in between), each wrong field gets its own message under it and the first one takes focus,
//       typing in a marked field clears it, a failing check saves nothing, a busy button is disabled and comes back, success clears earlier errors, the text is escaped, and every slot is under the button of its card. Every script block still parses.
//   - NOT CHECKED: on a phone or in a browser (the look of the new lines, light and dark, a 360px phone; the cursor jumping to a wrong field and the keyboard opening). The Staff tab and set-up screens were not opened. Step 10 is not in this version.
//   - STILL TO DO in the Settings list: 10, 12 to 17.
//   - Ships on top of v0.3.241 (index.html + sw.js; pos.html is unchanged).
//
// Previous version: v0.3.241 (2026-12-05) — Settings step 9: one pattern for the buttons of every card, no emoji on them (index.html, sw.js; NO rules change)
//   - WHY: the buttons in the Settings cards carried emoji, used three greens (solid .bg, the accent .ba, and a plain button), and ranged from small 38px buttons to 48px ones, so no two cards looked alike.
//   - ON THE PAGES: no emoji on any Settings button: 42 buttons carrying 35 different labels (Remove Logo, Show All Widgets, Save Recovery PIN, Export Backup, Test Connection, Set Up Fingerprint, Install App ... ), the three theme buttons (Dark / Auto / Light, and "Appearance" without the palette),
//       and the words the code writes back onto a button while it works ("Syncing…", "Downloading…", "Testing…", "Setting up…"). Back to main depot and Add a site (My Sites and the switcher) lose their arrow and plus. The words, capitals and what each button does are unchanged, so the guide's names for them stay true.
//       The main action of a card is solid green and every other action is an outline: Update password and Install app were the accent colour (.ba), now solid green; Update exchange rate was a plain button, now an outline;
//       Export backup (Data management) and Upload to cloud (Cloud data protection) are now the green main button of their card, with Restore backup and Download from cloud as outlines. A destructive button stays red.
//       Every button in a Settings card is at least 48px tall at the body text size. A small action inside a row (Open a site, an offer's Switch, Edit and Delete) is 44px (.stgx-s).
//   - HOW: CSS .stgx .card .btn and .stgx .card .btn.stgx-s next to the step 8 rules; the label strings in the card generators; the four functions that write a label back (forceFbSync, forceCloudRestore, testFirebaseConnection, bioSetupAndRefresh).
//       Scoped to .stgx: the same cards also appear in the Staff tab and the set-up screens, which keep their button sizes (they do lose the emoji, because the words are the card's).
//   - NOT CHANGED, ON PURPOSE: a card that holds several settings, each saved on its own (Display preferences, Staff & records policy), keeps one Save beside each field. One button row at the bottom would have to save settings the person did not touch,
//       and the currency Save converts every stored figure. The paragraphs that open several cards and the small grey hints (11 to 17px) are step 16; the logo and colour controls and the text-size Reset are step 10; "Delete My Account" and the other account buttons are step 13.
//       Emoji that are not on a button stay: the lock after Branding and Cloud data protection's cloud (step 12), the dashboard widget icons, the tick and cross in result lines and toasts, and pop-up titles ("Export Audit Log").
//   - TESTS (run in a sandbox, not shipped): the buttons of the 16 Settings card generators before and after: same count, every one keeps its handler, none keeps an emoji or symbol, the words match, and only the intended classes changed; at most one solid green button in each single-purpose card;
//       the script that writes labels back no longer writes an emoji; the CSS is balanced and present once; index and sw.js carry the same version; every script block parses.
//   - NOT CHECKED: on a phone or in a browser: the look (the 48px height, a Save beside a taller field, light and dark) was not seen. The Staff tab and set-up screens were not opened.
//   - STILL TO DO in the Settings list: steps 10 to 17.
//   - Ships on top of v0.3.240 (index.html + sw.js; pos.html is unchanged).
//
// Previous version: v0.3.240 (2026-12-05) — Settings step 8: section titles in sentence case, each with one grey line under it (index.html, sw.js; NO rules change)
//   - WHY: the titles inside a Settings page were 15px capitals with wide letter-spacing, in the same grey as the text under them, so they shouted and did not stand out from it.
//   - ON THE PAGES: a title is now sentence case ("Change password", "Role permissions", "Staff & records policy"; an acronym keeps its capitals: "Manager PIN", "Recovery PIN"), 17px bold in the strong text colour,
//       with ONE grey line (15px) under it that says what the section is for ("Set a new password for an account", "Unlocks the till when a cashier steps away", "Automatic backup to the cloud").
//       All 29 titles a Settings page can show have one (28 sections, and "Login history \u2014 all accounts" next to "Login history", each with its own line). A line is about 45 characters or fewer, so it fits one line on a 360px phone.
//       An emoji or lock beside a title stays where it is ("\u2601\ufe0f Cloud data protection", "Branding \ud83d\udd12"): the lock becomes a Pro badge in step 12.
//   - HOW: CSS .stgx .sh and .stgx-sd, next to the sub-page bar rules. _STGX_SECTIONS maps a title as the generator writes it to its sentence-case words and its line; _stgxDressTitle / _stgxDressIn apply it.
//       _filterSettingsHtmlByCategory dresses every title it keeps (a title of its own, and the two titles inside the Plan card's wrapper). The Plan card repaints itself when the licence status or a price changes without going through
//       the filter, so that repaint dresses its titles again; dressing twice never adds a second line.
//       It is done when a page is built, by the words of the title, so no card's markup or logic changed, the matching of titles to pages still uses the titles as written, and a title that is not in the list is left as it was.
//       The CSS is scoped to .stgx: the same cards also appear in the Staff tab and the set-up screens (the Change Password card, for one), and there a title keeps its old look.
//   - NOT CHANGED: every card's contents; the page menu and bar (steps 1 to 7); field labels inside the cards (.fl) are still capitals; several cards still open with their own paragraph under the new line (Manager PIN, Till discounts,
//       Wholesale prices, Promotions, Dashboard Widgets, Recovery PIN and others). Tidying those is step 9. The guide and other texts name pages and sections by the old Title Case ("Settings > Till rules > Manager PIN"); the page names
//       are unchanged, and a section title now reads in sentence case ("Display preferences" where the text says "Display Preferences"), which is the same words.
//   - TESTS (run in a sandbox, not shipped): the real _filterSettingsHtmlByCategory, _stgxDressTitle and _stgxDressIn on a stand-in DOM, with a page built like the generators' (every title followed by its card, the Plan wrapper with two titles,
//       an emoji title, the footer): every admin and staff page shows only its own titles, each in sentence case with exactly one line right after it and before its card; the two login history titles get different lines;
//       an unknown title is left alone; dressing twice adds nothing; the footer is still dropped. The list was compared with the titles the Settings generators really write (29 and 29, none missing, none extra). Every script block still parses.
//   - NOT CHECKED: on a phone or in a browser: the stand-in DOM is not the browser's own, and the look (sizes, spacing, light and dark) was not seen. A line under a title is the one place a long title in a large text size could wrap.
//   - STILL TO DO in the Settings list: steps 9 to 17.
//   - Ships on top of v0.3.239 (index.html + sw.js; pos.html is unchanged).
//
// Previous version: v0.3.239 (2026-12-05) — Settings step 7: "Account & Security" is split into Sign-in, Team and Till rules (index.html, pos.html, sw.js; NO rules change)
//   - WHY: Account & Security held eleven sections on one page: how you sign in, who else can and what they may do, and the till's own safeguards, all in a row. Now each is a page of its own.
//   - ADMIN MENU: Account: Sign-in, Team, My Sites. Business: Company & Billing, Till rules, Promotions. This device: Appearance, Printer. Data & support: Data & Backup, Help & About.
//       Sign-in = Change Password, Recovery PIN, Recovery Email, Fingerprint Login, Stay Signed In.   Team = User Accounts, Role Permissions, Login History (all accounts).   Till rules = Manager PIN, Till discounts, Wholesale prices.
//       Each row shows its state: Sign-in "Fingerprint: On · Stay signed in: 30 days" (as before), Team "3 user accounts" (or "Only your account so far"), Till rules "Manager PIN: Set · Discounts: On · Wholesale: Off".
//   - STAFF MENU (Manager, Cashier, Staff), the same split: Preferences and Printer as before, then Sign-in (Change Password, Recovery Email, Fingerprint Login, Stay Signed In and Login History, which for them is their own last three sign-ins),
//       Till rules (Manager PIN: shown only to a person who can hold a PIN, so an Admin or Manager; a Cashier or Staff login never sees an empty page) and Help & About (the four help sections that sat in "Account & Help").
//       There is no Team page for them: they have no user accounts or permissions to manage.
//   - ORDER ON THE PAGES: a page shows its sections in the order of _renderAdminSettings, so three include lines were moved (no section's markup changed) to give Sign-in: Change Password, Recovery PIN, Recovery Email, Fingerprint Login, Stay Signed In
//       and Team: User Accounts, Role Permissions, Login History. Before the move the Team page would have opened with the long all-accounts login list and Sign-in with Fingerprint Login. Every other page keeps its order.
//   - HOW: SETTINGS_CATS (two entries become three, staff list rebuilt); new optional `when` on a category, honoured by _renderSettingsMenu (row hidden) and _renderSettingsCategoryPage (a stale page opens the menu); _STG_LEGACY_CATS maps the old ids
//       'account-security' and 'account-help' to 'sign-in', so a Settings view restored from before this update, or an old link, opens a real page; _stgxStatus gets 'team' and 'till-rules' and drops the two old ids.
//   - EVERY TEXT THAT NAMES A PAGE WAS UPDATED: the guide's steps (protect the admin login, create logins, set the Manager PIN and till rules, change your password, when someone leaves, contact support) and its "Open ..." buttons (set_account is now "Open Sign-in";
//       new set_team and set_till), the recovery messages on the login screen (Recovery Email, Recovery PIN), the first-run line about adding users, the "ask your Admin to link it" message, the Login History comment, and in pos.html the three help lines that said
//       "Settings > Till discounts / Wholesale prices / Manager PIN" (now "Settings > Till rules > ..."). Contact & Support is now "Settings → Help & About" for Admin, Manager and Staff alike (it was Account & Help for the last two).
//   - NOT CHANGED: the markup and logic of every section, every other page's contents, Settings steps 1 to 6, the all-sites report, licences, gate.js, sales.js, shifts.js, returns.js, database_rules.json.
//   - TESTS: test_settings7.js (the three pages and the staff pages against the sections the app really builds, every section on exactly one page, the order, the guards, the old ids, the menu and the status lines for each role, that no text names a page that no longer exists,
//       version stamps, that every script block still parses).
//   - NOT CHECKED: on a phone, and with the real page filter in a browser: the filter's logic is untouched and the tests ran it on a stand-in DOM.
//   - STILL TO DO in the Settings list: steps 8 to 17.
//   - Ships on top of v0.3.238 (index.html + pos.html + sw.js).
//
// Previous version: v0.3.238 (2026-12-05) — Settings step 6: the sub-page bar (index.html, sw.js; NO rules change)
//   - WHY: a Settings page opened with a plain "←" and a title that scrolled away with the page, so on a long page (Account & Security) the way back was a long scroll up.
//   - ON THE PAGE: the top row of every Settings sub-page is now a bar that stays at the top while the page scrolls. It holds a 44px back button (the action sheet's .am-x, with a new "back" line icon in dbIc)
//     and the page name as plain text (no icon, no emoji). The button does exactly what the old arrow did (backToSettingsMenu: one step of the phone's Back, see v0.3.212). The bar is edge to edge and covers what scrolls under it.
//   - A page always opens at its top: openSettingsCategory scrolls to the top after drawing, as well as render(true) does.
//   - HOW (index.html): _renderSettingsCategoryPage (markup), .stgx-bar / .stgx-back / .stgx-bt (CSS, in the v0.3.226 Settings block), dbIc('back'), openSettingsCategory.
//     The bar's side margins (-16px) cancel .content's side padding (16px). If that padding changes, change them to match.
//   - NOT CHANGED: the Settings menu and its rows, the section cards, the Back button and gesture, pos.html, gate.js, database_rules.json.
//   - NOT CHECKED: in a real browser, on a phone or in the installed Android app (no browser was available). The page function was run against stand-ins and every script block still parses.
//   - Ships on top of v0.3.237 (index.html + sw.js).
//
// Previous version: v0.3.237 (2026-12-05) — All-sites report, step 16: failure, offline and staleness; and switching depots with no signal checked and hardened (index.html, sw.js; NO rules change)
//   - WHY (report): a depot that could not be read only said why. This step lets you try it again, says how old the figures are, and says plainly what the report cannot see.
//   - ON THE PAGE (Report: all sites):
//       1. A depot that failed keeps its own row, with the reason and a RETRY button. It reads only that depot, for the same period, and leaves the others as they are. With two or more failed depots there is also RETRY ALL (three at a time, like the first read).
//          A 401 or 403 still reads "No access: this sign-in is not a member of this site" (this phone's sign-in is not an Admin of that site); Retry asks again but will not change the answer until the membership does.
//       2. NO INTERNET: the report reads every depot but the open one from the cloud. With no signal a line at the top says so and that only the depot open on this phone is in the figures; it follows the connection (online / offline events) while the page is open.
//       3. "AS OF": the line under the title now ends with the time the figures were read (HH:MM, with the date when it is not today). Every result carries readAt; the page says "as of" the OLDEST read among the depots that were read,
//          so no figure is older than the time shown (a retry does not make the others look newer). A REFRESH button reads everything again.
//       4. NOT UPLOADED: a note says sales a till has taken but not yet uploaded are not in the cloud, so they are not in that site's figures, except those waiting on this phone (the open depot is read from the phone).
//          One wording (_SITE_RPT_NOTE_SCOPE, _SITE_RPT_NOTE_PHONE) serves the page and the exports.
//       5. While anything is being read (the first read, a retry, retry all), Retry, Refresh and the CSV / PDF buttons wait. A retry belongs to the read it started in: a new period, a refresh, a switch or closing the page drops its answer.
//          The exports now say "As of" (the same oldest read) instead of "Figures read".
//   - HOW (index.html): siteReportRun stamps readAt on each result. New: siteReportBusy, siteReportAsOf, _srAsOfText, siteReportRefresh, siteReportRetryMany (retry, retry all), and a connection listener that repaints the page. _sitesReportFigHtml draws the line, banner, buttons and notes.
//   - SWITCHING WITH NO SIGNAL (built in v0.3.223, now checked): the real switch functions were run with the internet off against a stand-in for the phone's storage. Main to site, site to main, what was typed at a site with no signal
//     still there on the next visit, a weak signal (online but every request fails: opens from the copy), and no copy at all (stays where you are, still signed in, with the message "not on this phone yet") all behave. Nothing is read from the cloud with no signal.
//   - FOUND AND FIXED: a copy of a depot downloaded in the background (siteSnapRefreshOthers, or the download a switch makes) remembered only the Firebase session that was confirmed. A phone started with NO signal can have no Firebase session at all
//     (the Firebase scripts are not kept by the service worker), and then a copy that had never been visited could not be opened: "not on this phone yet", although it was. siteSnapAllows already accepted the remembered LOGIN (depot:username)
//     as the second key; siteSnapSaveFetched now writes it too. Copies already on a phone get it from the next refresh with signal (one tiny read, no download). A different login on the same phone is still not let in.
//   - NOT CHANGED: a depot still needs to have been opened or listed once with signal (the copy is made 6 seconds after you sign in, or when the switcher opens). With a WEAK signal (the phone thinks it is online) the switch waits for the
//     sync's own time limits before it uses the copy; it is not cut short because a sync that is still running while the depot is swapped could write to the wrong depot. Rules, sync, licences, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json.
//   - NOT CHECKED: on a phone or in the installed Android app, with a real IndexedDB, or with a real weak signal. The report code and the switch code were run against sample data and stand-ins (retry, retry all, a retry overtaken by a new read,
//     a closed page, offline, as-of with a retry, both layouts; main to site and back with and without the Firebase session, an old copy upgraded, another login refused) and every script block still parses.
//   - Ships on top of v0.3.235 (index.html + sw.js). v0.3.236 (exports, below) is part of this release.
//
// Previous version: v0.3.236 (2026-12-05) — All-sites report, step 15: exports (index.html, sw.js; NO rules change)
//   - WHY: the report could only be read on screen. Two buttons at the bottom of the page, next to Close: CSV and PDF.
//   - CSV: a real file (like the item list's; _csvDownload() only opens a table as a PDF, so it was not used). Needs export_csv (Growth and up). One list of tables, the same as the page but not folded:
//     Sites (one row per depot, with plan and a Note column for a depot that was not read or is incomplete, and a Total row), Paid by way of payment, Cash control, Shifts still open (all of them), Top items (all of them), By day (newest first).
//     Numbers are plain (1830.00, no thousands marks) so a spreadsheet reads them as numbers. A cell that starts with = + - @ is written with a ' in front, because item, cashier and depot names come from the sites.
//     File name: <company>_All_Sites_Report_<from>_to_<to>_<today>.csv.
//   - PDF: through _getBrandedHeader and _pdfPrint, A4 landscape (the Sites table has ten columns). Needs export_pdf_summary (Growth and up). The same tables plus a Totals line at the top; the item list stops at 50 and says so (the CSV has them all);
//     a Note column that is empty all the way down is left out. Every name from data goes through esc(); the print title goes through _beSafeTitle.
//   - Both are made from ONE model (siteReportExportModel) worked out from siteReportSnapshot(), so the file, the printout and the page cannot disagree. They wait until every depot has answered and need at least one depot read.
//     They carry the period, "as of", how many depots were read, the depots that are not in the totals and why, and the two notes about what the figures do not include.
//   - Without the plan, the upgrade prompt opens (as for every export). It replaces the report page, so a Free-plan owner who taps Maybe Later reopens the report from My Sites.
//   - NOT CHECKED: the printout was not rendered in a browser (only its HTML was checked: escaping, landscape, totals rows, column alignment, the item cap); on a phone, the download and the print dialog.
//
// Previous version: v0.3.235 (2026-12-04) — Books step 12: a stronger spreadsheet engine (index.html, pos.html, sw.js and the NEW file sheet.js; NO rules change)
//   - WHY: the sheet's formulas were worked out by a text-replace trick that could not nest functions, gave a blank for most mistakes and knew eight functions. And a sheet had no undo, no copy and paste, no sort, no filter and no totals.
//   - NEW FILE sheet.js: the spreadsheet engine, shared like gate.js and sales.js. UPLOAD IT next to index.html and pos.html. It reads a formula with a real parser (no eval, no Function) and is the ONLY place formulas are worked out, so the
//     Books editor and the till's Documents reader show the same figures. It also holds how a number or date LOOKS in a cell with a format (moved here from index.html so the till can use it). If it is missing the app still starts: a sheet says
//     "the spreadsheet part (sheet.js) did not load" and does not open (other Books documents are not affected), and the till shows a sheet's cells as typed. It is a "soft" precache file like barcode.js and has the same offline rule in the fetch handler below.
//   - FORMULAS: + - * / ^ % & = <> < > <= >=, cells A1 and $A$1, ranges A1:C5, numbers, "text", TRUE and FALSE, nested functions. Functions: SUM, AVERAGE (AVG), MIN, MAX, COUNT, COUNTA, ROUND, ABS, IF and now IFERROR, SUMIF, COUNTIF, VLOOKUP, TODAY.
//     * SUMIF(range, criteria, [sum range]) and COUNTIF(range, criteria): criteria like "Maize", "Ma*" (wildcards * and ?), ">100", "<>Maize", "" (blank), ">="&B1; words are not case sensitive.
//     * VLOOKUP(what to find, table, column number, [FALSE]): EXACT match unless TRUE is given as the fourth argument (a deliberate difference from Excel, whose default is approximate: on an unsorted list that gives a wrong answer without warning).
//     * TODAY() is today's date on this phone (not UTC). A date cell holds 'yyyy-mm-dd' and counts as a date NUMBER in sums, comparisons, lookups and arithmetic: =TODAY()-D2 is the days since D2, =D2+30 is 30 days later, =IF(D2<TODAY(),"Late","ok").
//       A cell typed as =TODAY() or =TODAY()+30 takes the Date format by itself (as in Excel); a formula result that is a day number shows as a date in a Date cell.
//     * ERRORS ARE REAL VALUES that travel through formulas and show in red with their meaning on press-and-hold or hover: #DIV/0! divided by zero, #REF! a cell that does not exist, #NAME? a function the sheet does not know, #VALUE! words where a number is needed,
//       #N/A a lookup found nothing, #CIRC! a formula that depends on itself, #ERROR! a formula that cannot be read, #NUM! a number too big. IFERROR(formula, "words") shows your words instead. Changes from before: AVERAGE of nothing is #DIV/0! (it was 0),
//       a cell that points at itself is #CIRC! (it was 0), a comparison shows TRUE or FALSE (it was 1 or 0 in the till, "true" in Books), and the old blank results are gone.
//   - EDITOR (index.html): two new buttons at the start of the sheet toolbar, Undo and Redo (Ctrl+Z, Ctrl+Y; the last 60 steps; typing in a cell is one step; formatting, widths, the frozen row, added rows and columns, paste, fill, sort and totals are all steps;
//     not saved with the document, empty each time a sheet opens), and two menus before Table:
//     * EDIT: Copy, Paste, Fill down (Ctrl+D), Fill right. A copied cell brings its formula and its formatting; a formula that moves keeps pointing the way Excel does (=B2*C2 two rows down is =B4*C4, $B$1 stays, a reference pushed off the sheet is #REF!).
//       One copied cell fills the whole chosen block. Ctrl+C and Ctrl+V on a block also use the phone's clipboard (tab-separated text), so cells paste into and out of other apps (cells from another app paste as values, tidied for a Kwacha, Percent or Date cell).
//       A sheet grows to hold a paste (to row 2000 and column AZ). Some text chosen inside a cell is copied as text by the browser, as before.
//     * DATA: Sort A to Z and Z to A (whole rows move together, formulas move with their row and keep pointing at their own row, formatting moves too; numbers and dates first, then words, errors and blanks always last; row 1 stays on top when it is
//       frozen or holds only words; with several rows chosen only those rows are sorted, by the column of the cell with the cursor), Filter (column, "is / is not / contains / does not contain / is greater than / is less than / is blank / is not blank", a value,
//       a second filter narrows the first; it only HIDES rows on the screen, a bar says "Showing 2 of 5 rows where ..." with Clear filter, it is never saved and never changes the document), Clear filter, and Totals row (a "Total" label and a =SUM under every column
//       of numbers, bold with a line above and the column's own number format; run again it refreshes that row). Print PDF prints only the rows a filter shows and says so under the heading.
//     * While a filter is on, Paste, Fill and Sort are refused with words, so that no hidden row is changed by mistake.
//   - FIXED ON THE WAY (found by the tests): taking a cell with the cursor in it out of the page makes the browser run its blur, which would write that cell's OLD text into the NEW grid. Anything that rebuilds the grid (paste, fill, sort, undo, totals,
//     opening another document while a cell still has the cursor) now leaves the cell first (so typing is committed and tidied), then rebuilds, with the old cell's blur silenced.
//   - pos.html: the Documents reader works a sheet out with sheet.js (so SUMIF, COUNTIF, VLOOKUP, TODAY, IFERROR, $A$1 and & work there too), shows the number formats a sheet was saved with (Number, Kwacha, Percent, Date), shows an error as its code with its meaning on
//     press-and-hold, and shows TRUE/FALSE. The till's old evaluator is gone.
//   - NOT CHANGED: the Word editor, templates, Insert table, formatting and widths of step 11, CSV download and Share (the CSV keeps formulas as typed, as before, so a spreadsheet program works them out when it opens the file), gate.js, sales.js, shifts.js, returns.js,
//     database_rules.json, anything stored or synced: a sheet is saved exactly as before (gridData and gridFmt); the filter, the clipboard and the undo history are never saved. Sheets saved earlier open as before.
//   - LIMITS: a sort moves a formula with its row, so a formula that points at ANOTHER row of the sorted block changes meaning (Excel behaves the same). A filter is not saved and is not re-applied by itself when a cell is edited (Clear filter and filter again).
//     Totals do not skip rows a filter hides. Pasting from another app on a phone is by press-and-hold in a cell (there is no clipboard button that reads the phone's clipboard); copying inside the app works with the Edit menu. Fill copies (it does not continue a
//     series such as 1, 2, 3). Only these functions exist: a formula with any other name shows #NAME?.
//   - NOT CHECKED: on a phone (real touch for Select range, the on-screen keyboard with the new menus, press-and-hold paste), in Safari, iPhone or Firefox, or in the installed Android app. Checked in a real desktop Chromium with test_books12.js (338 checks: the
//     engine on its own with about 190 formulas, the real editor code driven with the real mouse and keyboard, the real index.html started offline with the real editor, once with sheet.js missing, and the till's reader from pos.html) and test_books11.js (304 checks,
//     updated for the shared engine). test_books11.js and test_books12.js are not part of the app and are not precached.
//   - Ships on top of v0.3.234 (index.html + pos.html + sw.js + the new sheet.js).
//
// Previous version: v0.3.234 (2026-12-03) — The ready-made job roles are MANAGER, CASHIER and STAFF (index.html, sw.js; NO rules change)
//   - WHAT THE OWNER SEES: an extra shop (and a depot made at sign-up) starts with three job roles to tick in Register Staff: MANAGER (Login type Manager), CASHIER (Login type Cashier; not in the Play build) and STAFF (Login type Staff).
//     v0.3.232 gave an extra shop the first two; this adds STAFF as the third.
//   - HOW: withLoginRoles() (the one function that offers them: sign-up, siteCreate, the in-place switch, doLogin's switching branch, the load-time migration) now also offers STAFF, with a fixed id (role_default_staff), no tasks, no rate, Login type Staff.
//     STAFF has its OWN "offered once" flag, loginRolesStaffDone (new in DEFAULT), because loginRolesDone is already true on every depot that was offered the first two.
//   - WHO GETS STAFF: a depot that has never been offered roles gets all three together, in this order (MANAGER, CASHIER, STAFF; the topmost ticked role is a person's main role, so Manager still outranks Staff in the list).
//     A depot that already had the first two gets STAFF later ONLY if it is an extra shop (its data carries parentSite): shops opened under v0.3.232 get it the next time they are opened or loaded.
//     The main depots that were set up before this version are NOT touched: they keep the roles they have, and an Admin can add a STAFF role there by hand in Roles & rates. (Say if you want it added to those too: it is one condition in withLoginRoles.)
//   - THE EXISTING RULES STILL HOLD: a role with that name (any capitals) or that id is kept exactly as it is, Login type included, and nothing is added next to it; the roles are offered once, so a role the Admin deletes does not come back;
//     two phones that add them separately end up with one of each after a sync; _v is not bumped (the next real write sends them).
//   - NOT CHANGED: staff, logins, licences, the all-sites report, switching, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json (a data key like loginRolesStaffDone needs no rule: depots/<id>/data has only read and write rules).
//   - TESTS: test_siteroles234.js (withLoginRoles over every case: new depot, Play build, placeholder id, a shop that already had two, a main depot that already had two, existing roles by name and by id, a deleted role, run twice; the real siteCreate seed with stubs;
//     the real siteSwapLocalDepot; the load-time migration; each change taken out in turn to prove a test notices; version stamps; that every script block still parses).
//     A test written for v0.3.232 that expects exactly two roles in a new shop must now expect three.
//   - Ships on top of v0.3.233 (index.html + sw.js).
//
// Previous version: v0.3.233 (2026-12-03) — All-sites report, step 14: the layout (index.html, sw.js; NO rules change)
//   - WHY: steps 11 to 13 read each depot and work out the figures, but the page still only listed the depots. This step draws the figures.
//   - ON THE PAGE (Report: all sites, under the period buttons):
//       1. One line saying how many depots were read (while reading: "Reading 2 of 4 depots"), and the currency. If a depot could not be read, a warning says the totals leave it out.
//       2. Five totals cards: Sales (receipts), Revenue (after voids and refunds), Paid, Credit owed, Voids and refunds (value and number).
//       3. Sites: one row per depot (main depot first) with Sales, Revenue, Paid, Credit owed, Voids and refunds, its Share of the total revenue and its Plan chip, then a Total row. The chip comes from SITE_STATUS (refreshSiteStatuses,
//          called when the page opens) and reads like the My Sites card ("Growth · 12 days left", "Trial · 5 days left", "View-only", "Not found"). A depot that could not be read keeps its row, with dashes and the reason under its name.
//          On a phone each depot is a card (the same cells), on a wide screen it is a table.
//       4. Paid by way of payment (Cash, MTN Money, Airtel Money, Card: money taken less money handed back, with a bar for each one's part).
//       5. Cash control (the figures of step 13): per depot the shifts closed, the cash difference (a minus = short; when a short and an over cancel out both are shown), forced closes and shifts still open, with a total; then the shifts still open, longest first
//          (till, cashier, depot, when opened, float, how long ago; amber after a day), eight at a time. Notes appear when open shifts could not be checked or a shift listed as open may already be closed.
//       6. Top items merged by name over the depots (ten, "Show all N items" for the rest) and By day (the newest fourteen days, "Show all N days"), each with a bar.
//       7. A note that till sales and voids/refunds only are counted: priced Issue Item rows of the main app are in no depot's figures, so the open depot can show a little less than its own Sales History (step 12's promise).
//   - HOW (index.html): _sitesReportFigHtml() draws everything from siteReportSnapshot() and changes nothing; it replaces _sitesReportDepotsHtml(), and _sitesReportStatusPaint() now repaints #sites-report-fig each time a depot answers.
//     Names from data (depot, item, cashier, till) go through esc(). Colours are the design tokens only (no hex). The page is wrapped in .srx, which joins .invx and .stx for the iv-* classes and the dashboard's five text sizes and two radii
//     (the iv-* rules and the --db-* tokens were extended with .srx; the new iv-cards, iv-card, iv-wide / iv-narrow, iv-kv, iv-list, iv-bar and iv-tot classes are scoped to .srx), so no other screen changes.
//   - CREDIT OWED is shown as 0 or more, like Sales History and Books do (a return can clear a customer's balance from an earlier period).
//   - NOT CHANGED: what is read and how (steps 11 and 13), the figures (step 12), the period, who may open the report, switching, login, licences, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json.
//   - STILL TO DO: exports (15) and Retry / "as of" / the not-uploaded note (16).
//   - NOT CHECKED: the page was not opened in a browser; the layout code was run against sample data (hand-worked totals, shares, cash control, empty period, still reading, all depots failing, long lists) and every script block still parses.
//   - Ships on top of v0.3.232 (index.html + sw.js).
//
// Previous version: v0.3.232 (2026-12-03) — Extra shops start with the job roles MANAGER and CASHIER (index.html, sw.js; NO rules change)
//   - WHY: a depot made at sign-up is offered the ready-made job roles MANAGER and CASHIER (v0.3.176), so Add staff has them to tick and Create login gives the matching sign-in level. An extra shop did not have them: it was built from the empty defaults, so its owner started with no roles at all.
//   - WHAT: a new extra shop now starts with the same two roles as any depot: MANAGER (Login type Manager) and CASHIER (Login type Cashier; not offered in the Play build). They are ordinary job roles: no tasks, no rate, and they can be renamed, edited or deleted in Roles & rates.
//   - HOW (index.html): siteCreate passes the new shop's data through withLoginRoles() before it is saved, the same function the sign-up uses (same fixed ids role_default_manager / role_default_cashier, same "done once" flag loginRolesDone, so a role the shop's Admin deletes never comes back).
//   - SHOPS MADE BEFORE THIS VERSION: they get the two roles once, the first time they are opened: when the main depot's owner switches to them (siteSwapLocalDepot) or when they are opened from the sign-in screen (the switchingDepot branch of doLogin). A shop already loaded at start gets them from migrateLoginRoles as before.
//     A role with the same name (any capitals) or the same id that the shop already has is kept exactly as it is, Login type included. Nothing else in the shop's data is changed.
//   - NOT CHANGED: the main depot (it already has them), what the roles mean, Add staff, Create login, the sign-in rules, the all-sites report, licences, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, anything else stored or synced.
//   - TESTS: test_siteroles.js (the real siteCreate run against a fake cloud: the saved data of a new shop has one MANAGER and one CASHIER with the right ids and Login types, loginRolesDone is set, the rest of the shop's data is as before, the Play build leaves out CASHIER; the real withLoginRoles on an old shop, on one that already has the roles or its own role with the same name, and run twice; the two opening paths; version stamps; every script block still parses).
//   - Ships on top of v0.3.231 (index.html + sw.js).
//
// Previous version: v0.3.231 (2026-12-03) — All-sites report, step 13: cash control, and the report also reads open shifts (index.html, sw.js; NO rules change)
//   - WHY: the owner wants, per site, how the cash counts went (shifts closed, how far out, forced closes) and any shift still open, so a forgotten till or a short drawer shows up without opening each site.
//   - READS ONE MORE KIND: depots/<id>/shifts (the open records), through Shifts.fromCloud('open', ...), the same check the till uses. A shift is STILL OPEN when it has an open record and no close record with the same shiftId. Nothing is imported; same paging, caps and failure handling as step 11.
//   - NOT TIED TO THE PERIOD: "still open" is a statement about now, so a shift forgotten yesterday shows on a "today" report. The cloud is searched for opens made in the last 62 days (SITE_RPT_OPEN_DAYS); an older open shift is not looked for.
//     The closes are read from the earlier of that look-back (less a one-day margin, in case a close reached the server before its open) and the period's start, in ONE read: the caller keeps the closes dated inside the period for the figures and matches every close
//     read against the opens, so a shift opened in the period and closed after it is not wrongly called open.
//   - THE OPEN DEPOT is read from the phone: Shifts.shiftsOf(_shiftEv), the open ones, whatever their date (the phone knows all of its own, so nothing is hidden there; the 62 days apply to the cloud only).
//   - FAILS ON ITS OWN, like the closes: closes unreadable -> closes null AND openShifts null (without the closes nobody can say which opens are still open, so the opens are not even requested); opens unreadable -> openShifts null, closes still there.
//     The depot still counts as read. closesWhy / opensWhy say why. A read that stops early is flagged in `partial` (partial.closes / partial.opens) and the figures say `opensUnsure`.
//   - THE RESULT OF A DEPOT gains openShifts (open records still open, oldest first, or null) and opensWhy. closes keeps its meaning (the closes dated inside the period). Steps 11 and 12 read nothing new from it.
//   - THE FIGURES (siteReportCash(result, now), siteReportCashTotals(list), pure like step 12): closes { n, forced, off (closed with a cash difference), variance (counted - expected added up, negative = short), short, over };
//     open [{ shiftId, till, cashier, cashierRole, at, date, time, float, ageMin }]; openN; opensUnsure. A net variance of 0 can hide a short and an over cancelling out, so both are given. Totals add the depots whose closes were read (read / unread)
//     and list every open shift with its depot's name, oldest first (openUnread = depots whose open shifts could not be told). siteReportSnapshot() now also returns cash (the totals) and a cash figure on every row.
//   - ON THE PAGE: only the line under each depot changes: "... · 5 shift closes · 1 shift still open" (nothing when none). The cash control block itself goes in with the layout (step 14).
//   - NOT CHANGED: the period, who may open the report, switching, login, licences, the figures of step 12 (compared before and after on the same records), pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json
//     (every member may already read shifts and shiftCloses, and createdAt is indexed on both).
//   - TESTS: test_sitesreport13.js (a fake database that orders like Firebase; open and close pairs, a close after the period, a close that reached the server before its open, a shift opened before the period, one outside the 62 days, invalid records; the query starts;
//     each failure on its own; the phone's own open shifts; a hand-worked cash control; the totals; the snapshot; the status line; step 12's figures unchanged; version stamps; that every script block still parses).
//   - CHANGED CHECK IN test_sitesreport11.js: "only sales, returns and shiftCloses are read" is now also shifts, by design.
//   - STILL TO DO: the layout (14), exports (15), Retry / "as of" / the not-uploaded note (16).
//   - Ships on top of v0.3.230 (index.html + sw.js).
//
// Previous version: v0.3.230 (2026-12-03) — All-sites report, step 12: add up what was read (index.html, sw.js; NO rules change)
//   - WHY: step 11 reads each depot's till records and counts them. Before the page can show anything, the report has to turn those records into figures: sales, returns, money taken, credit owed, per way of paying, per day, per item.
//   - NO VISIBLE CHANGE: nothing on the page uses the figures yet; the layout is step 14. This step is the sums, held to the standard "a depot's row equals what its own Sales History shows for the same days".
//   - SAME CODE AS SALES HISTORY AND BOOKS: siteReportFigures(result) turns a depot's records into the same { k:'sale'|'ret', r } documents _salesDocs() builds and adds them with _salesSum(), so n, revenue, paid and credit are computed by the code Sales History uses.
//     The days are exactly the ones Sales History would show (the window of step 10 is filterPeriod's). The open depot's older days arrive as day digests and count as the sales they stand for, exactly as in Sales History.
//   - ONE DIFFERENCE, KEPT ON PURPOSE: the main app's own priced Issue Item rows (DATA.generalIssued) are in no depot's figures. They are not in the till ledger, and a site's are in its data blob, which the report does not read. Counting them for the open depot only would make it look bigger than the sites.
//     So every depot, the open one too, is till sales and voids/refunds only, and the open depot's row can be a little lower than its own Sales History if it has Issue Item rows with a price. The layout step should say so on the page.
//   - WHAT A FIGURES OBJECT HOLDS (siteReportFigures): n receipts, retN voids and refunds, sold (value of the receipts), returned (value of the voids/refunds), rev = sold - returned, paid = money taken less money handed back, credit = still owed, refunded = money handed back;
//     methods = paid / refunded / net for Cash, MTN Money, Airtel Money and Card (the till's names and order; the nets add up to paid, `unsplit` would show any difference and is 0 for every record the till accepts);
//     days = the same per day, oldest first; items = [name, net sales] biggest first; bad (records the till would refuse, left out by step 11), partial / incomplete (a kind of record stopped early). Always rev = paid + credit. null for a depot that was not read.
//   - TOTALS (siteReportTotals(list of figures)): the same figures added over the depots that were read; methods and days merged, items merged by name (biggest first, then A to Z). Money is added as whole cents, so a total is exactly the sum of its rows (no 0.1 + 0.2 dust).
//   - ONE CALL FOR THE PAGE (siteReportSnapshot(state)): a row per depot in report order { depot, result, figures }, the totals, and read / of / waiting / failed[{ installId, name, why }], so the layout can say "totals cover 3 of 4 depots (1 could not be read)".
//   - HOW (index.html, sites block, after siteReportRun): SITE_RPT_METHODS, _siteR2, siteReportFigures, siteReportTotals, siteReportSnapshot. Nothing existing was edited. Pure: no request, nothing stored.
//   - NOT CHANGED: step 11's reading, the period, who may open the report, switching, login, licences, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, anything stored or synced.
//   - TESTS: test_sitesreport12.js (records built and checked with the real sales.js and returns.js validate; a hand-worked depot; digests; 300 random depots against the invariants rev = paid + credit, the method nets = paid, the days and items = the totals;
//     each period against Sales History's own filterPeriod + _salesSum at several clock times and plan limits; failed and partial depots; totals, merging and rounding; the snapshot; version stamps; that every script block still parses).
//   - STILL TO DO: cash control from the shift closes (13), the layout (14), exports (15), Retry / "as of" / the not-uploaded note (16).
//   - Ships on top of v0.3.229 (index.html + sw.js).
//
// Previous version: v0.3.229 (2026-12-03) — All-sites report, step 11: read each site's till records from the cloud (index.html, sw.js; NO rules change)
//   - WHY: the report needs each depot's sales, returns and shift closes for the chosen period before it can add anything up.
//   - WHAT: when the All sites report opens, and each time the period changes, the page now reads the period for every depot. Under each depot's name it says what came back, e.g. "142 sales · 3 returns · 5 shift closes", or why that depot could not be read
//     ("No access: this sign-in is not a member of this site", "No internet", "Took too long to read"). Counts only: the totals and the layout are the next steps.
//   - READ, NOT IMPORTED: the records come straight from depots/<id>/sales, returns and shiftCloses, are checked with Sales.fromCloud / Returns.fromCloud / Shifts.fromCloud (a record the till would refuse is left out and counted), kept in memory for the report and dropped.
//     pull() is NOT used: it would copy each site's whole history into this phone's IndexedDB and mix it into the main depot's ledger.
//   - THE QUERY: the database index is createdAt (upload time), not the sale date. So: createdAt >= first day of the period minus 1 day, no end bound (a sale can upload days after it was taken), 300 records a page like pull(), the last record of a page dropped when the next page repeats it,
//     then each record is kept only if its own `date` is inside the period. The one-day margin is safe because the till refuses to sell when the phone clock is 6 hours or more off. A request the network drops is tried once more.
//   - THE OPEN DEPOT is read from the phone, not the cloud: _SALE_LIST, _RET_LIST and the close records in _shiftEv already hold what this phone has, including records not uploaded yet. Its older days are the ledger's day digests, counted by the sales each stands for.
//   - SHAPE OF A RESULT (index.html, sites block): siteReportLoad(w, onDepot) -> { run, stale, w, at, results[] } in the order of siteReportDepots(); each result is { installId, name, role, current, ok, source:'cloud'|'phone', sales[], returns[], closes[]|null, closesWhy, bad, outside, pages, partial{} }
//     or { ok:false, why:'denied'|'noauth'|'network'|'timeout'|'error' }. Sales and returns must both be read for a depot to count as read; shift closes are optional (a failure leaves closes:null and closesWhy). The page keeps the last read in SITE_RPT_STATE.
//   - LIMITS (named in the code): three depots at a time (SITE_RPT_PARALLEL), at most 60 requests (18 000 records) per kind per depot (SITE_RPT_MAX_PAGES) and 60 seconds per depot (SITE_RPT_DEPOT_MS). A kind that stops early is flagged in `partial` and the row says "incomplete"; nothing is dropped silently.
//     A full page whose records all share one createdAt cannot move on: flagged 'stalled' (pull() just stops there).
//   - STALE READS: a new period, closing the page, signing out or switching depot makes a read in flight stale: it stops asking and its answers are not shown. siteReportReset() empties what the page holds; sign-out and the in-place depot switch call it.
//     "Closing the page" is checked with siteReportPageOpen(): closeModal() only hides the overlay and leaves the report's HTML in place, so the page counts as open only while the overlay is showing and still holds the report. A read that finishes after the page was closed keeps nothing.
//   - NOT CHANGED: who may open the report, the depot list, the period logic, switching, login, licences, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json (every member may already read sales, returns and shiftCloses, and createdAt is indexed on all three), anything stored or synced.
//   - TESTS: test_sitesreport11.js (paging and boundary duplicates against a fake database that orders like Firebase, the window filter and the 1-day margin, late uploads, invalid records, every failure and its `why`, optional closes, the caps, the open depot from the phone, three at a time, stale runs, the status line, version stamps, that every script block still parses).
//   - STILL TO DO: the figures, the layout, exports, and Retry / "as of" / the not-uploaded note (steps 12 to 16 of the list).
//   - Ships on top of v0.3.228 (index.html + sw.js).
//
// Previous version: v0.3.228 (2026-12-03) — All-sites report, step 10: choose the period (index.html, sw.js; NO rules change)
//   - WHY: the report has to know which days to add up before it reads any site.
//   - WHAT: the All sites report page now starts with the same period buttons as the Dashboard and Staff tabs: Daily, Weekly, Monthly, Yearly and Range (with the From and To pickers). There is no "All": it would read every site's whole history.
//     Under the buttons one line says what is covered, e.g. "This month · 01 Dec 2026 – 31 Dec 2026". It opens on Monthly. No figures yet.
//   - SAME DAYS AS SALES HISTORY: the window follows filterPeriod(), which each site's own Sales History uses, so a day is inside it exactly when Sales History would show it. Weekly is today and the 6 days before (the line says "Last 7 days").
//     Weekly and an open-ended range stop at today. A range needs a From date; the To date is optional and means today. A From date after the To date, or a range with no From date, shows a message and is not read.
//   - PLAN LIMIT: the plan's history limit (Free 30 days, Starter 90, higher plans none; the number _historyClamp uses) moves the start up when it cuts the window, and the line says so ("Your plan keeps the last 90 days of history, so the report starts on ...").
//     A period that is wholly older than the plan keeps says nothing can be shown. The limit is the main depot's plan, as a site on a smaller plan would show less in its own Sales History.
//   - HOW (index.html): PERIOD.sitesRpt ('monthly') and DATE_RANGE.sitesRpt added; in the sites block: SITE_RPT_TAB / SITE_RPT_PERIODS / SITE_RPT_LABEL, siteReportPeriodInit(), siteReportWindow(now) (pure, returns { period, label, from, to, state, capDays, capFrom, trimmed, today });
//     screens: _sitesReportWindowText, _sitesReportPeriodHtml, _sitesReportPaint (redraws only #sites-report-period); openSitesReport shows the block. setPeriod and setDateRange repaint just the report for this tab and do not call render() on the screen behind it.
//   - FOUND, NOT CHANGED: _periodBounds('weekly') starts 7 days back (8 days counting today) while filterPeriod's weekly is 7 days. Salary proration and anything using _periodBounds for Weekly differ from the lists by one day. Left alone: not part of this feature.
//   - NOT CHANGED: who may open the report, the depot list, switching, login, licences, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, anything stored or synced. The page still reads nothing from the cloud.
//   - TESTS: test_sitesreport10.js (every period against the real filterPeriod and _historyClamp over many clock times, the plan limits, ranges, the buttons, the repaint, setPeriod / setDateRange for this tab and the others, version stamps, that every script block still parses); tests 8 and 9 still pass.
//   - STILL TO DO: reading each site's sales, the figures, the layout, exports and error handling (steps 11 to 16 of the list). The PDF print period (step 15) is where openDateRangeModal fits; it is a pop-up that would replace this page.
//   - Ships on top of v0.3.227 (index.html + sw.js).
//
// Previous version: v0.3.227 (2026-12-03) — All-sites report, step 9: the page lists the depots it covers (index.html, sw.js; NO rules change)
//   - WHY: before any figures, the report needs to know exactly WHICH depots it adds up: the main depot and every site, each once, main first.
//   - WHAT: the All sites report page now shows one row per depot under its introduction: the main depot (🏢, "main depot · you are here") and then each site (🏬, "site") in the order they were added. No figures yet.
//   - HOW (index.html): new siteReportDepots() in the sites block (right after siteDirectory): it takes siteDirectory(), keeps each installId once, drops entries with no id, gives a blank name 'Main depot' / 'Site', keeps the main depot first,
//     and returns only { installId, name, role, current } (the site owners' login names are left out). New _sitesReportDepotsHtml(depots) draws the rows (names go through esc()); openSitesReport uses both and counts the sites from the list.
//   - NOT CHANGED: who may open the report (step 8), switching, login, licences, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, anything stored or synced. The page still reads nothing from the cloud.
//   - TESTS: test_sitesreport9.js (the list for every shape of site list, names with markup, order, the page rows, version stamps, that every script block still parses); test_sitesreport8.js still passes (its page and version checks were widened to follow this step).
//   - STILL TO DO: the period, reading each site's sales, the figures, the layout, exports and error handling (steps 10 to 16 of the list).
//   - Ships on top of v0.3.226 (index.html + sw.js).
//
// Previous version: v0.3.226 (2026-12-03) — All-sites report, step 8: who may open it and where the button is (index.html, sw.js; NO rules change)
//   - WHY: the main owner wants one report across the main depot and every site. This is the first step: the way in. The figures come in the next steps.
//   - WHAT: Settings > My Sites and the Switch depot page each get a "Report: all sites" button, under the list of depots. It opens a full page called "All sites report".
//     For now the page says what it will hold (sales, returns, money taken, credit owed, per site) and shows no figures yet; its body is #sites-report-body, where the next steps put them.
//   - WHO: only the main depot's Admin, and only when there is at least one site (siteReportAllowed). A site's own Admin, staff and a depot with no sites never see the button, and openSitesReport checks the rule again when it runs.
//   - HOW (index.html): new siteReportAllowed(), _siteReportBtn(top) (next to _siteAdminOnly), openSitesReport() (before siteSwitchTo); the button is added in _mySitesInner (main-depot branch only) and _siteSwitcherInner.
//   - NOT CHANGED: switching, login, the licence checks, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, anything stored or synced. The page reads and writes nothing yet.
//   - TESTS: test_sitesreport8.js (the access rule for every kind of person and depot, the two buttons, the page, version stamps, that every script block still parses); not part of the app and not precached.
//   - STILL TO DO: the site list, the period, reading each site's sales, the figures, the layout, exports and error handling (steps 9 to 16 of the list).
//   - Ships on top of v0.3.225 (index.html + sw.js).
//
// Previous version: v0.3.225 (2026-12-02) — Item names: add several items at once, one admin password for all (index.html, sw.js; NO rules change)
//   - WHY: General > Item names took one name at a time and asked for the admin password after every one.
//   - WHAT: the add box is now a few lines tall. Type one name per line (or pick items already recorded in stock; each pick is added to the box) and tap "+ Add N items": the password is asked once and every name is added together.
//     Blank lines are ignored; names already in the list and repeats in the box are skipped; if the plan's item limit leaves room for fewer than typed, it asks before adding the first ones that fit.
//     The button and the note under the box show how many will be added and what will be skipped. A toast says how many were added.
//   - HOW (index.html): addInvItem now reads the whole box (new helpers _invNamesParse, _invNamesPlan, _invNamesHint, _invNamesPick, _invNamesRoomNote), checks the batch, calls requireAdminPassword once, plans again on the live data when the password is confirmed, and adds all items in one updateData.
//   - NOT CHANGED: Import CSV, Details, the item list, caps, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json.
//   - Ships on top of v0.3.224 (index.html + sw.js).
//
// Previous version: v0.3.224 (2026-12-02) — Books step 11: cell formatting in the spreadsheet (index.html, sw.js; NO rules change)
//   - WHY: every cell of a sheet looked the same: no bold heading, no money that reads as money, no lines, no colour, no wider column, nothing to keep the heading in view.
//   - WHAT: the sheet toolbar now has, after + Row and + Col: Bold; Align left, centre, right; Fill colour (the ten pale colours of the Word highlight, or No fill); Clear (takes bold, alignment, fill, lines and format off the chosen cells);
//     Borders (All, Outside, Bottom, Top, No border); Format (General, Number, Kwacha, Percent, Date); Width (Narrow 70, Normal 120, Wide 180, Extra wide 260, Automatic, in px); Freeze row 1; Select range; then Table and Calc as before.
//     * CHOOSING CELLS: tap a cell; tap a column letter, a row number or the empty corner (a column, a row, everything; Enter or Space works on them too); Shift+click on a PC; or tap a cell, press Select range and tap the opposite corner (a phone).
//       The block is tinted with one line round the outside, the reference box says B2:D5, and Bold and the alignments say whether they are on (aria-pressed) for the first cell.
//     * NUMBER FORMATS change only how a cell LOOKS. Number 1,234.50; Kwacha K1,234.50 (-K50.00); Percent 25.00% (the cell holds 0.25); Date 01 Dec 2026 (the cell holds 2026-12-01). A formula result takes the format too. Numbers and dates sit on the right
//       unless an alignment is chosen. What is typed into a formatted cell is tidied when the cursor leaves it, and only if it was typed (passing through a cell changes nothing): K1,200 or 1,200 -> 1200; in Percent 25 or 25% -> 0.25 (as in Excel,
//       a number from 1 up means percent; 0.25 is already a fraction); in Date 1/12/2026, 1.12.26 or 1 Dec 2026 -> 2026-12-01, day first. A comma that is not a thousands comma (1,5), a date that does not exist (31/02) and words are left as typed.
//       While a cell is being edited it shows what it holds. Save never copies the shown text back over what a cell holds.
//     * WIDTHS: the Width menu, or drag the edge of a column letter (mouse, finger or pen; 40 to 600 px). The first time a width is set every column is fixed at the width it has at that moment, so only the chosen column changes. Automatic on every column
//       gives back the old self-sizing grid. A sheet with no width set is laid out exactly as before.
//     * FREEZE ROW 1: row 1 stays just under the letters row when the sheet is scrolled, and repeats at the top of every page in Print PDF. The grid now scrolls inside its own box on the screen (so the letters row stays at the top too).
//     * PRINT PDF draws the sheet as it looks: bold, alignment, fill, lines, number formats, column widths (colours print: print-color-adjust). A row with only a fill or lines still prints. DOWNLOAD (.csv) and Share hold the VALUES only,
//       as before: a CSV cannot carry formatting (the real .xlsx of step 13 will).
//     * SAVED as a new field next to gridData: gridFmt = {v:1, cells:{"row,col":{b, al, bg, bd, nf}}, cw:{col:px}, fz:1}. A sheet with no formatting has no gridFmt at all and is byte for byte what it was. Changing only the formatting counts as a change
//       (Unsaved, the draft on the phone, "Edited" in the audit log); a copy and a sent copy carry it; the size under the title counts it; a new row keeps the number format and alignment of the row above (not fill, bold or lines).
//     * Text on a filled cell is dark in the light and the dark theme. Column letters, row numbers and the corner are buttons with names; every new toolbar button has a name and a tooltip.
//   - HOW (index.html): the block "CELL FORMATTING" holds the saved shape, _bsClean (rebuilds gridFmt wherever it comes in: opening, a draft, a copy, a sent copy; only the keys and values above, a colour only as #rrggbb, a width 40 to 600, at most 20000 cells;
//     the styles written into the page are built from those checked pieces, never from the stored text), _bsApply (one pure function for every choice), the display and typing rules, the selection and the buttons. _renderGrid, _beGridFocus / _beGridBlur,
//     _refreshFormulaCells, beAddRow / beAddCol, _beSnapshot, the draft code, _beSameBody, _beEstimateBytes, booksRecSize, the copy and send code, saveBookFromEditor and printBookPDF use it. The User Guide's Books text has a paragraph for it.
//   - NOT CHANGED: the Word editor, templates, Insert table (writes its cells without formatting), the formula engine, pos.html (the till's Documents reader shows a sheet's values without the looks), gate.js, sales.js, shifts.js, returns.js,
//     database_rules.json, anything stored or synced apart from the new gridFmt field. Sheets saved earlier open as before.
//   - LIMITS: a format applies to the rows that exist when it is applied (a whole column = its rows now; a later row gets only the number format and alignment of the row above). There is no undo yet (Books step 12): Bold and Freeze toggle, Clear and
//     No fill / No border / General take the rest off. A width set on a phone is kept on a PC (the columns were fixed at the phone's widths). Kwacha is always "K" (the depot currency setting is not used). Percent: 1 typed means 1%, as in Excel.
//   - NOT CHECKED: on a phone (real touch for Select range and for dragging a column edge, the on-screen keyboard, the pop-up pages and Back button for the menus), in Safari, iPhone or Firefox, or in the installed Android app. Checked in a real desktop
//     Chromium with test_books11.js (303 checks: the formatting code cut out of index.html and run on its own; the real grid code driven with the real mouse and keyboard, with stand-ins for _amShow and openDialog; and the real index.html started offline
//     with the real editor: new sheet, format, Save, close, reopen, CSV download, copy, bad stored formatting, draft and Restore, a template, size, Clear, Word document, light and dark screens). barcode.js was not in the folder for that run.
//     test_books11.js is not part of the app and is not precached.
//   - Ships on top of v0.3.223 (index.html + sw.js; pos.html stays as it was).
//
// Previous version: v0.3.223 (2026-12-02) — Switching between depots (extra sites) now works with no internet too (index.html, sw.js; NO rules change)
//   - The phone keeps a saved copy of every other depot (opened or listed while there was signal) in its own storage. With no signal the switch swaps the working depot for that copy, the same swap the online switch makes.
//   - The depot you leave is kept on the phone and uploads the next time you open it with signal. A copy that holds waiting changes is never replaced by the cloud's version, and it wins when the depot is opened; the sync then merges the two.
//   - Who may open a copy with no signal: only a person the cloud already confirmed as an admin of that depot (remembered), so no one gets in who would not get in online. A paid site keeps its plan with no signal (its signed licence is saved with the copy).
//   - The switcher and My Sites say, for each depot, "ready without internet", "not on this phone yet" or "changes waiting to upload". sw.js was at v0.3.221 while index.html was v0.3.222; both are v0.3.223 now.
// Previous version: v0.3.221 (2026-12-02) — Shorter sign-up: no Province, no Confirm password, no Currency, no Tip box or long hints, and no setup checklist pop-up after sign-in (index.html, sw.js; NO rules change)
//   - Step 1: the Province / State field is gone (Settings → Company info still has it).
//   - Step 2: Confirm password is gone, replaced by a show-password eye on the Password field. Currency is no longer asked: it follows the country chosen on step 1 (Zambia gives ZMW; a country whose currency is not in the list gets USD) and is changed in Settings → Display Preferences.
//     The Tip box and the grey hints under Email and Currency are gone.
//   - The Setup Checklist screen no longer opens by itself after the first sign-in. It is still there from ☰ menu → Setup Checklist, the two Settings buttons and the guide; the "Don't Show Again" button is gone because nothing pops up any more.
// Previous version: v0.3.220 (2026-12-02) — Deleting the account in the app now shows in the admin app (index.html, sw.js, mdm-admin.html, database_rules.json: RULES CHANGE, publish database_rules.json first)
//   - WHY: the app's Delete My Account removed depots/<id> and usernames/*, but the admin app lists companies from licenses/<id> (plus licenseContacts and subscriptionRequests), which the rules let only the operator change.
//     So a deleted company stayed in the admin list for ever, still marked Trial or Active.
//   - WHAT: before the cloud data is removed, the app writes a small note, deletedAccounts/<id> = { deletedAt, source:'app' } (new node: the owner may write it, only the operator may read it). The admin app reads the notes,
//     checks depots/<id>/authorizedUids is really gone, and shows that card as DELETED BY OWNER (last in the list, no activate / renew / suspend, not counted in the totals or the pending count).
//     One button, Remove record, clears licenses, licenseContacts, subscriptionRequests and the note. The licence record is kept until the operator removes it (accounting).
//   - If the rules are not published yet the note fails quietly and the deletion still works; the admin app then behaves as before.
// Previous version: v0.3.216 (2026-12-01) — Books step 10: the full Word toolbar (index.html, sw.js)
//   - WHY: the Word editor's toolbar had bold / italic / underline, three alignments drawn as ⬛ ≡ ⬜, two lists, a table, a four-step Size list and a Style list. No undo, no font, no colours, no link, no picture, no page break,
//     nothing to change a table once it was in, no find, and no button had a name a screen reader could read.
//   - WHAT: the toolbar is now: Undo and Redo; Bold, Italic, Underline; Text colour and Highlight colour (a box of named swatches, plus Automatic / No highlight); four alignments with line icons (left, centre, right, justify); Bullet and
//     Numbered list; Font (Times New Roman, Arial, Georgia, Verdana, Courier New, Trebuchet MS), Size in points (8 to 48) and Style; Link; Picture or logo; Page break; Table; the Totals and Insert buttons of steps 8 and 9; and Find.
//     * Every button and list has a text name (aria-label) and a tooltip, the toolbar is a labelled toolbar, and Bold, Italic, Underline, the alignments, the lists and Link say whether they are on (aria-pressed) for the text at the cursor.
//       The Font and Size lists show the font and size at the cursor. On a phone the toolbar is one row that scrolls sideways (everyday buttons first, the wide lists after); from 900 px wide it wraps.
//     * UNDO / REDO are the editor's own (up to 60 steps, about 12 MB): the browser's undo cannot follow the table tools, point sizes and the live-data inserts of step 9, which change the page with the DOM. Ctrl+Z, Ctrl+Y,
//       Ctrl+Shift+Z and the browser's own Undo (beforeinput) all go to it, so there is one history. Typing is one step per pause; a button is one step. A step is put back through _beCleanHtml.
//     * LINK: a box asking for the address (and the words to show when nothing is selected). A web address gets https://, an email address mailto:, a phone number tel:. Only http, https, mailto and tel are accepted (_beSafeUrl);
//       anything else is refused in the box. Inside a link the same button edits it, with a Remove link button.
//     * PICTURE OR LOGO: one menu. A picture from the phone goes through the existing step 3 code (shrunk, size-checked, kept inside the document). The company logo (Settings > Company Information) is inserted the same way.
//     * PAGE BREAK: an empty block after the block the cursor is in, drawn as a dashed line labelled Page break; when printed or saved as PDF it starts a new sheet and the line itself does not print. Not inside a table (said, not done).
//     * TABLE button = a menu: Insert a table (as before), and with the cursor in a table: add row above / below, delete row, add column left / right, delete column, header row on / off, delete table. The last row, the last column
//       and Delete table all remove the table and leave a paragraph to type in. A row added below the header is a plain body row.
//     * FIND: opens under the toolbar (the button, or Ctrl+F on a PC). Case does not matter, a match never runs across two paragraphs, the count is said in words ("2 of 5", "No matches"), Enter / Shift+Enter go on / back, Escape or
//       Back closes it and leaves the cursor on the last match. The matches are marked with the browser's highlight feature, so the document's HTML is not touched. It works on a locked document too.
//     * Word PDF: text colour and highlight now print (print-color-adjust), the page-break line does not.
//   - HOW (index.html): _beWordToolbar() and the new block "WORD COMMANDS AND THE FULL TOOLBAR" replace beCmd / beHeading and the old toolbar markup in _openEditorScreen; _beMarkDirty() also notes the page for undo; the find bar is
//     one element under #be-toolbar; Insert a table keeps its question boxes but puts the cursor back and is one undo step. Everything the toolbar writes is made to survive _beCleanHtml: a font is a font-family style (the cleaner drops
//     <font face>), a size is a pt style (it does not keep xxx-large; the browser's seven sizes are turned into pt), colours are colour styles. The only HTML the new code writes into the page is cleaner output or an empty paragraph.
//   - NOT CHANGED: the spreadsheet (its toolbar is exactly as it was), saving, the audit log, the size limit, the cleaner itself, the Insert menu, Totals, templates, pos.html, gate.js, sales.js, shifts.js, returns.js,
//     database_rules.json, anything stored or synced. Documents saved earlier open as before; an older <font size> in one is turned into the same size in points the first time a size is chosen.
//   - STILL TO DO (Books step 16): Ctrl+S, toasts in place of the question boxes (Insert a table still asks Rows / Columns with prompt(), and alert() is still used elsewhere), and a name on the editor's back arrow.
//   - NOT CHECKED: on a phone (touch, the on-screen keyboard, the real pop-up pages and Back button for the colour, link, picture and table boxes), in Safari, iPhone or Firefox, or in the installed Android app. Checked in a real desktop
//     Chromium with test_books10.js (121 checks, using the real code cut out of index.html and the real keyboard: names on every control, every command surviving the cleaner and being stable under it, links including javascript: and
//     data: refused, page breaks and a PDF with three sheets, every table operation, undo / redo / Ctrl+Z / the browser Undo, find, a locked document, the logo, the file chooser). The menus and boxes were drawn with stand-ins for
//     _amShow and openDialog. test_books10.js is not part of the app and is not precached.
//   - Ships on top of v0.3.215 (index.html + sw.js; pos.html stays as it was).
//
// Previous version: v0.3.215 (2026-12-01) — On Android every Install button downloads app.apk (index.html, sw.js)
//   - WHY: the Install buttons gave a browser home-screen install. The Android app is the file app.apk in the same folder as the app, and the person wants every Install button to give that one.
//   - WHAT: on an Android phone the landing page's Install app buttons (hero, top bar, \"Install it like an app\" section) and Settings > Install on This Phone all download app.apk, then a box tells the person
//     to open the file, allow installs from the browser if Android asks, and tap Install, with a Tap here to download again link. Settings shows the button on Android even when Chrome has offered no install box.
//     PC and iPhone are unchanged (the browser's own install box, or the steps for that browser). The wording of the Android line in the landing page section and the two notes now says download, not home screen.
//   - NOT OFFERED: inside the app itself (Median, or any Android WebView, which carries \"; wv)\" in its user agent), in Play mode (?src=play), and once the app is installed (standalone). The Play version never points out of Play.
//   - HOW: _canOfferApk() / _apkDownload() / _apkUrl() in index.html (next to the landing install code); lpInstallApp() and triggerAppInstall() call _apkDownload() first on Android; _refreshInstallButton() and
//     _refreshLandingInstall() follow it. The link is app.apk next to the page (same folder), a plain download link, so the phone shows its own download bar. sw.js now lets any .apk request go straight to the network:
//     before, a download started by a tap counted as a page load, so the file would have been copied into the cache and, on a slow signal, the app shell could have been saved in its place.
//   - NOT CHANGED: manifest.json, the icons, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, the precache list (app.apk is NOT precached), anything stored or synced, the PC / iPhone install.
//   - NOT CHECKED: on a phone. The new functions were run against stubs (Android Chrome, Android WebView, Play mode, installed, iPhone, PC) and both files were syntax-checked. Not seen: Android's \"Install unknown apps\" screen,
//     Chrome's \"this type of file can harm your device\" warning, or Play Protect on app.apk. app.apk itself is not changed by this version; a new APK has to be signed with the same key as the old one to install over it.
//   - Ships on top of v0.3.214 (index.html + sw.js; pos.html as there). Note: this header has no entry for v0.3.213 or v0.3.214.
//
// Previous version: v0.3.212 (2026-12-01) — Back also retraces sub-tabs and Settings pages, and the trail survives a trip to the till (index.html, sw.js)
//   - WHY: v0.3.211 left two things out. A change of sub-tab inside a tab (Staff > Logs > Payments > Leave) was not a step, so one press jumped past all of them; and the trail was lost when the person went to the till
//     and came back (or the app reloaded for an update), which always opened the Dashboard.
//   - WHAT (sub-tabs): every change of view inside a tab is now a step, in the order it was made: the sub-tab of Staff, Contacts, Inventory (General) and Commodities, the commodity picked on Commodities, and the
//     Settings menu > a Settings page. Back puts back the view and how far down the page the person was. Settings pages are ordinary steps now: Back from a Settings page goes up to the Settings menu, the next
//     press goes to the step before that. The arrow inside a Settings page undoes the step into the page, so the phone's Back after it does not walk back into the page. A value a draw settles by itself (the first
//     commodity being picked when none is chosen) is not a step, and two changes made by code in the same breath (open Settings and then a Settings page) count as one.
//   - WHAT (till and reload): the trail is saved when the page is left (the till through the existing hand-off, or any reload) and read back once when the same person is signed in again. Coming back from the till
//     (and after an update reload) now returns to the tab and view that was open, trail intact, instead of the Dashboard. Dropped by logout, by a different login, and after 12 hours (the till session length);
//     a login that may not open the saved tab lands on the Dashboard. A closed app still starts at the Dashboard. _BK_RESUME = false in index.html puts back "coming back always opens the Dashboard".
//   - HOW: render() notes a change of view before it draws and takes the drawn view as the baseline afterwards (two lines in render()); showTab() still records tab changes. The trail is capped at 100 steps.
//   - NOT CHANGED: pos.html, sales.js, shifts.js, returns.js, gate.js, database_rules.json, anything stored or synced. Filters (Books search / type / sort, the staff log and role filters, periods and date ranges) are
//     not views and are not steps. Pop-ups, search, the menu and the book editor still close first, as before.
//   - NOT CHECKED: on a phone or in the installed Android app, or the real till round trip (pos.html was not changed and not run). Checked by running the real showTab(), backToSettingsMenu() and trail functions
//     against stubs, with render()'s two hooks checked in the source (33 checks: the order of presses across tabs and sub-tabs, no exit from a non-Dashboard tab, repeat visits, the commodity default, scroll,
//     the Settings arrow, Staff and Cashier logins, the 100-step cap, and saving / resuming / dropping the trail). test_tabtrail.js is not part of the app and is not precached.
//   - Ships on top of v0.3.211 (index.html + sw.js; pos.html stays as it was in v0.3.210).
//
// Previous version: v0.3.211 (2026-12-01) — The phone's Back button retraces the main tabs one by one (index.html, sw.js)
//   - WHY: Back on any tab other than the Dashboard jumped straight to the Dashboard, so Dashboard > Inventory > Sales > Staff skipped Sales and Inventory on the way back.
//   - WHAT: Back now goes to the tab visited just before the one on screen: Staff > Sales > Inventory > Dashboard, one press each. Only on the Dashboard does \"Press back again to exit\" apply; from every
//     other tab Back never leaves the app (if nothing is recorded behind a tab, for example after a restored session, it goes to the Dashboard). Every tab left is a step, including one visited before
//     (Inventory > Sales > Inventory > Sales takes four presses); showing the same tab again (a refresh, a sub-tab, a data change) is not a step. Opening the Dashboard clears the trail, since the Dashboard
//     is home. The trail also holds where the person was inside each tab (its sub-tab, the commodity, the Settings page) and how far down the page, and Back puts both back. Pop-ups, search, the menu, the book
//     editor and a Settings sub-page still close first, as before; a Settings sub-page steps back to the Settings menu, and the next press goes to the tab before Settings.
//   - HOW: showTab() records the tab it is leaving (index.html, TAB TRAIL next to the Back-button handler). It is kept in memory, nothing is added to the browser history, it is cleared on logout, and it holds at most 60 steps.
//     Sub-tabs inside one tab (Staff > Payments > Leave) are not steps of their own.
//   - NOT CHANGED: pos.html (the till keeps its own Back handling), sales.js, shifts.js, returns.js, gate.js, database_rules.json, anything that is stored or synced. The trail is not kept when the app is closed, or when
//     the person goes to the till and comes back to the main app (that starts at the Dashboard).
//   - NOT CHECKED: on a phone or in the installed Android app. Checked by running the real showTab() and the new trail functions against stubs (16 checks: order of presses, no exit from a non-Dashboard tab,
//     repeat visits, sub-tab / commodity / Settings page / scroll restored, the header-menu way of opening a tab, Staff and Cashier logins, the 60-step cap, logout). test_tabtrail.js is not part of the app and is not precached.
//   - Ships on top of v0.3.210 (index.html + sw.js; pos.html stays as it was in v0.3.210).
//
// Previous version: v0.3.210 (2026-12-01) — Staff profile PDF includes the person's till sales (index.html, sw.js)
//   - WHY: v0.3.209 put the sales in the on-screen profile but left them out of "Download profile PDF".
//   - WHAT: the PDF has a "Sales" section after Task Breakdown: the number of sales, total sold, what is still owed on credit, the voids and refunds the person made, then every sale with the items sold
//     (date and time, receipt number, quantity x name with the line total, total, status and customer). It covers the period picked in the profile's Sales fold (30 days if the fold was never opened),
//     and the most recent 100 sales when there are more. The section is left out when the profile has no linked login; if reading the sales fails, the rest of the PDF still prints. Same rules as the fold
//     (Admin only here, as the PDF always was; not in the Play version). The sales are read by the one function the fold now also uses (_spSalesFetch).
//   - NOT CHANGED: pos.html, sales.js, shifts.js, returns.js, gate.js, database_rules.json, anything that is stored or synced.
//   - NOT CHECKED: the printed page itself on a phone (the section was checked as built HTML with sample sales: the periods, the escaping, the no-login case).
//   - Ships on top of v0.3.209 (index.html + sw.js; pos.html stays as it was in v0.3.209).
//
// Previous version: v0.3.209 (2026-12-01) — Till: My sales names the items sold; sales also show in the staff profile (pos.html, index.html, sw.js)
//   - WHY: a row in My sales said only "3 items", so a cashier could not see WHAT was sold without opening the shift's X report. And a person's own sales were nowhere in their profile.
//   - WHAT (My sales, pos.html): every sale in the list now shows the items sold, one line each: quantity (and unit) x name, with the line total, then the status (Paid, Part paid, On credit) and the customer.
//     Nothing else in My sales changed (the span picker, the totals, the day headings). The How-to-use text and the Shop Assistant's answer about My sales no longer say that the rows show only a count.
//   - WHAT (profile, index.html): a "Sales" fold in the staff profile lists the till sales rung up by that person, with the items sold on each sale. Period buttons: Today, 7 days, 30 days (the one it opens on), All.
//     It shows the number of sales, the total sold, what is still owed on credit, the voids and refunds the person made, and a heading per day. A sale belongs to the profile when it carries the profile's id (cashierStaffId);
//     a sale without one is matched by the cashier's username against the logins linked to the profile. The sales are read from the phone's own store (_sales().each), so older days are listed receipt by receipt too;
//     nothing is read until the fold is opened. Shown to an Admin or Manager on any profile and to a login on its OWN profile (a Cashier reaches it from the till's Profile button, where the fold opens by itself); a Staff login
//     looking at someone beneath it does not see it; not shown in the Play version. A profile with no linked login says so instead of listing nothing.
//   - NOT CHANGED: sales.js, shifts.js, returns.js, gate.js, database_rules.json, anything that is stored or synced. The "Download profile PDF" does not include the sales.
//   - NOT CHECKED: on a phone or the Android 6 terminal, or against a live depot. Checked in headless Chromium with sample sales: which sales match a profile, the four periods, the access rules, and the My sales rows.
//   - Ships on top of v0.3.208 (index.html + pos.html + sw.js).
//
// Previous version: v0.3.208 (2026-12-01) — Light and dark themes redone as one colour system, the till on the same palette (index.html, pos.html, sw.js)
//   - WHY: light mode had real faults: secondary text was too pale (3.5:1 on white), the green buttons (+ Receive, Clock in, + Word, + Add Contact) put near-black text on dark green, the Customer / Supplier badges,
//     the cloud-sync badge, the account and danger panels, the licence pop-up and the report headers were hard-coded for dark, and the pricing cards' white-tinted border vanished on white. Auto mode also missed some of the light rules.
//     Dark mode had five smaller faults (blue, purple and red a little dim on the card colours; the ⋯ button). Colours were also written in three duplicated blocks plus about 25 per-screen patches that each used a different palette.
//   - WHAT: ONE token set at the top of the stylesheet (DESIGN TOKENS, then LIGHT THEME). Accent as text (--green --amber --red --blue --purple), solid fill + the text on it (--*-fill, --on-*), tinted panel + outline (--*-soft, --*-line),
//     plus --border-strong, --hover, --focus-ring, three shadows and --movl-bg. Every text/background pair is at least 4.5:1 on --bg, --surface and --surface2. Light = cool grey page, white cards, deep slate ink, hairline + soft shadow, solid
//     fills (no gradients, no glow). Dark keeps the same navy base; its accents are a little brighter. applyTheme() and a small script in <head> now always set <html data-theme> to the EFFECTIVE theme (Auto included) before the first paint,
//     so Auto behaves exactly like a chosen theme; body.light is kept in step for the older selectors. The 25 per-screen colour patches are gone. The dark-only panels built in JavaScript now use the tokens (the helpers _fillOf / _onOf give any accent its
//     fill and its text). Also: the Appearance switch row wraps instead of overlapping its label; plain links use the theme blue; the neutral pill buttons (bell, sites) and the red 🗑 buttons got proper backgrounds; the "fx" label in the sheet editor is readable.
//     pos.html (the till): the same palette and the same rules (its neon green is now the app's green), outlines that show on white, a soft shadow on tiles and cards, theme-aware scrims, and a disabled tile dimmed by colour, not by opacity
//     (its "No price / Not priced yet" text was 2:1). Only plain CSS custom properties are used in pos.html, so the older terminal WebView needs nothing new.
//   - New rule for every screen from now on: never write a hex or rgba colour in a rule or an inline style; use the tokens (comment at the top of the stylesheet).
//   - NOT CHANGED: sales.js, shifts.js, returns.js, gate.js, database_rules.json, anything that is stored or synced. Print and PDF windows (receipts, payslips, statements, ID cards, contracts, Books documents), the camera scanner screens and the
//     recovery tool keep their own fixed colours on purpose: they are paper or always dark.
//   - NOT CHECKED: opened on a phone or the Android 6 terminal. Checked in headless Chromium at 412 px, both themes, with sample data: the contrast of every visible text (0 failures on 56 screens of index.html: tabs, every sub-tab, every Settings
//     page, the main pop-ups and forms, Books editors, the sign-in, recovery, pricing and sign-up screens; 0 on 13 states of the till), and the light and dark screens were looked at. In dark mode the Word editor's text is measured as a failure by
//     that check (1 of 56 screens) but it is dark text on a white page, as the screenshot shows. Not looked at: the screens that need a live Firebase session, a wide desktop window, text sizes other than the default, the camera screens, and printed output.
//   - Ships on top of v0.3.207 (index.html + pos.html + sw.js).
//
// Previous version: v0.3.207 (2026-12-01) — Till: My sales covers any span of days; the shift upload message says which records are refused (pos.html, sales.js, shifts.js, index.html, sw.js)
//   - WHY (My sales): it listed today only. A cashier, who has no main app, could not look back at yesterday or last week.
//   - WHAT (My sales): it still opens on today. Quick buttons (Today, Yesterday, 7 days, 30 days, This month, All) and From / To dates pick any span. The totals cover the whole span (sales, total sold, collected by method, still owed, voids and refunds);
//     the list is newest first with a heading per day (count and total), 100 rows at a time with Show more. The span is read from the phone's own store with the new LEDGER.each (sales.js), so every sale is listed as rung up, even on days older than the ledger's hot days
//     (SALES_ALL holds those only as day totals); nothing is kept in memory but this login's own sales. Own sales only, as before. The Shop Assistant's "today" answers (mineToday) and the Shift block (shown only when the span includes today) are unchanged.
//   - WHAT (shift upload): Shifts.push (shifts.js) also returns which KINDS of record the database refused (open, close, audit) and the first id of each. The pill now reads, for example, "Sales: shift upload problem (HTTP_401 · audit log)"; the ids are in the browser console.
//     Nothing about what is uploaded, in what order, or how a refused record is retried has changed. NOT changed: database_rules.json, gate.js, returns.js, the sync code in index.html.
//   - NOT CHECKED: opened on a phone or the Android 6 terminal. Checked in Node: LEDGER.each on a span of old and new days (both ends included, other cashiers left out), the My sales screen against a stand-in page (today, Yesterday, 30 days, All with paging, dates typed the wrong way round),
//     and Shifts.push reporting the refused kinds. The 401 itself is the database refusing a record; the message only names the kind, it does not cure it (see the reply that came with this version).
//   - Ships on top of v0.3.206 (pos.html + sales.js + shifts.js + index.html + sw.js).
//
// Previous version: v0.3.206 (2026-11-30) — Till: read-only Documents screen (pos.html, index.html, sw.js)
//   - WHY: reading a document sent to a cashier meant leaving the till for Books. A cashier has no main app, so the till now shows documents itself.
//   - WHAT: the Books button of v0.3.205 is now Documents (Admin, Manager, Cashier; "N new" for copies sent to this login and not opened). It opens a read-only list of this login's own documents and the copies sent to it, as on this phone, and a reader:
//     Word documents (cleaned with the same allow-list as Books, links shown as plain text) and sheets (formulas worked out by a small safe evaluator, no eval: + - * / ^ %, comparisons, SUM AVERAGE MIN MAX COUNT COUNTA ROUND ABS IF; checked against the Books engine, see NOT CHECKED).
//     "Open Books in main app" (making, editing, sending) is a button in the list and the reader. Profile still opens in the main app. NEW is kept on this phone only (mdm_tillseen_*); the till still writes nothing to DATA.
//   - NOT CHECKED: opened on a phone or the Android 6 terminal; the reader screen was not looked at. The evaluator matched the Books engine on 15 sample formulas; it differs on purpose for % (works here), division by zero (#DIV/0!), a cell that refers to itself (#CIRC) and an unknown function (the formula text).
//   - Ships on top of v0.3.205 (pos.html + index.html + sw.js).
//
// Previous version: v0.3.205 (2026-11-30) — Till: Profile and Books buttons, a Back to till button on the main-app side (pos.html, index.html, sw.js)
//   - WHY: the till had no way to a login's staff profile, to Books, or to a document sent to it (a cashier's till has no Main app button at all).
//   - WHAT: pos.html header gets Profile (every role) and Books (Admin, Manager, Cashier; shows "N new" for documents sent to this login and not opened, counted from this phone's copy of the data).
//     Both leave the till the way Main app does (exitGuard, manager PIN when the shift needs it) and set mdm_till_go. index.html (_tillHandoffOnce > _tillGoStart) opens the Books tab or the login's own staff profile and keeps a Back to till button on screen.
//   - NOT CHECKED: opened on a phone or the Android 6 terminal. The "N new" count only moves when the main app last synced (the till does not download documents); Books syncs when it opens.
//   - Ships on top of v0.3.204 (pos.html + index.html + sw.js).
//
// Previous version: v0.3.204 (2026-11-30) — Books step 9: live data and merge fields, a new Insert button in the Word editor (index.html, sw.js)
//   - WHY: a document could only hold what was typed. The company name, a customer's details, the stock, the sales and the staff all had to be retyped, and the step 8 templates left their customer box empty on purpose
//     ("merge fields are step 9").
//   - WHAT: a new button ⊕ INSERT in the Word toolbar (aria-label "Insert from the app") opens a menu; what is chosen goes in at the cursor.
//       FIELDS: Company name, Company address, Company phone (Settings > Company Information; a field that is not set says so and inserts nothing), Today's date (written like the templates write it), and Customer or supplier
//         (a pop-up page over Contacts, A to Z, with a search box that finds a name or a phone number).
//       TABLES: Stock balances (every item A to Z with its unit and the stock figure of the Stock tab, genStock), Low stock (the dashboard's own list, _lowStockList: a minimum above 0 and stock at or below it, emptiest first),
//         Staff list (active staff: name, role, phone), Staff list, everyone (adds Status: Active, Suspended, Resigned, Terminated), and Sales summary for Today, Last 7 days, This month, Last month, This year or All time
//         (number of sales, sales after voids and refunds, paid, still owed on credit, and the top 10 items). Every table has a title, "As at 30 Nov 2026, 14:05", a numbered first column and an empty line after it to carry on typing.
//   - IT IS TEXT, NOT A LINK: a field is plain text; a table is an ordinary Word table made of the tags and style properties _beCleanHtml keeps, with every value escaped and the whole table cleaned once more as it goes in
//     (the rule for a paste). Nothing stays connected to the app: the figures are the ones at the moment of the tap and the table says when. To refresh one, delete it and insert it again.
//   - CUSTOMER BOX: choosing a customer or supplier fills a box the document already has: an EMPTY Customer / Name / To / Client line with an EMPTY Address line under it (and a Phone or Tel line when there is one). The box with the
//     cursor in it is used first, otherwise the first one. The invoice (Bill to), quotation (Prepared for), delivery note (Deliver to), purchase order (Supplier first; Deliver to when the cursor is in it) and the business letter and
//     payment reminder (To / Address) have one. A signature box (Name, Signature, Date: no Address line) is never taken for one, and a box that is already filled is never overwritten. With no empty box, the name, address and phone
//     go in at the cursor, one line each, and the toast says that is what happened. A customer's or supplier's balance is never inserted. A contact with no address or phone fills the name and leaves those lines empty.
//   - WHO: the fields and the contact picker are for every login that can use Books; a CASHIER gets customers only (the till already lists them for him). The stock, sales and staff tables are for the ADMIN and the MANAGER only, the
//     logins that see the Stock, Sales History and Staff tabs; the functions check this again at the moment of the tap, so a Cashier cannot reach them by another way. The sales summary also needs the plan's daily_sales feature, like
//     Sales History (a plan without it shows one locked row that asks to upgrade). The staff list shows names, roles, phones and status, never pay, NRC numbers or contracts. A locked document, a spreadsheet or a closed editor opens no menu.
//   - THE CURSOR: the position in the text is kept when the menu opens and put back when something is chosen, because tapping a button moves the focus. If that position is gone (the text was replaced) the thing goes at the end.
//   - SIZE: a table is cut at 300 rows, and the cut is written under the table ("Showing the first 300 of 412 items.") and in the toast; the document's 2 MB limit is checked before anything goes in, as for a paste.
//   - SALES CODE MOVED, NOT CHANGED: renderGenSales held the code that lists the sales documents and adds them up inside itself. It now lives in two top-level functions, _salesDocs() and _salesSum(list), and renderGenSales calls them,
//     so Sales History and the Books summary use the SAME code and can never show different figures. _salesSum also returns items (every item with its sales, biggest first); top is still items[0]. The code is the old code, line for line.
//     The periods follow the app: Last 7 days is today and the six days before it (the app's "weekly"), the plan's history limit (_historyClamp) is applied, and the table says so when it left something out.
//   - POP-UPS (v0.3.199 and v0.3.200): the menu goes through _amShow, a small dialog as every row menu is; the contact picker goes through openModal, so it is a full page with a Back arrow and its title in the top bar, and the phone's
//     Back button closes it. _MODAL_AS_PAGE = false makes the picker a small dialog and it still works.
//   - NOT CHANGED: what a document stores, saving, drafts, the edit window, owner and audit lines, Send, Share, Print, the cleaner, the templates, numbering, Σ Totals, the spreadsheet editor, the list screen. Inserting makes the document
//     Unsaved like typing does; the audit line is the usual "Edited" at Save. NOTHING new is stored: no field, no counter, no database path.
//   - LIMITS: (1) a table is a snapshot (see above). (2) The stock table has quantities only: no prices and no stock value. (3) The sales summary has the six periods above; there is no free date range. (4) A document with a staff list
//     or a sales summary in it can be SENT (Send) to another login, which is the Books rule for any document: whoever receives it sees what it holds. (5) The picker lists the first 300 contacts and then relies on the search.
//     (6) A box is recognised by its labels (Customer / Name / To / Client, Address, Phone / Tel, each followed by a colon); a box laid out some other way gets the details at the cursor instead.
//   - TESTS: test_books9.js (154 checks; the real cleaner, templates, menu and pop-up code and the new block cut out of index.html and run in headless Chromium through 'playwright', with the clock fixed to 30 Nov 2026 10:00): the files
//     (versions, the button and its label, renderGenSales calling the shared functions, the Help paragraph); the moved sales code against the old code on 300 random sets and the old document list; the menu for Admin, Manager,
//     data_entry, Cashier, a plan without daily_sales, a locked document, a spreadsheet and a closed editor; each field (set, not set, markup, no room, locked meanwhile); stock balances (names, units, A to Z, decimals, markup,
//     the 300 cut, empty, no room, a failure); low stock; the sales summary for every period against fixed ledgers (receipts, refunds, Issue Item rows, overlay rows, the history limit, markup, no sales, a plan without the feature, a Cashier);
//     the ranges over a year end and a short February; the staff list (active, everyone, statuses, no pay, markup, empty, 320 people); the customer picker (who is listed, search, Back arrow, page and dialog) and the box filling in
//     all seven Word templates, with the cursor in a box, in a signature box, in a plain document, a hand-made box, a filled box, a contact with nothing but a name, markup in every field and a Cashier; the cursor kept across the
//     menu; and that the cleaner, the templates, Σ Totals and the editor's save, open and draft code are byte for byte what they were, with only renderGenSales and _openEditorScreen changed outside the new block.
//   - NOT CHECKED: opened on a phone; the real pop-up page and Back-button interplay (the pop-up code was cut out of v0.3.203 and run, the Back-button guard was not); the cursor being kept when a real phone keyboard closes; the
//     real stock, ledger and staff data of a depot (fixed sets were used); a real printed PDF of a document holding these tables. renderGenSales itself was not run in a browser: the code it uses was compared with the old code instead.
//   - Ships on top of v0.3.203 (index.html + sw.js); test_books9.js is not part of the app and is not precached.
//
// Previous version: v0.3.203 (2026-11-30) — Pay day edit / delete: change or remove the payments made on the selected day(s) (index.html, sw.js)
//   - WHAT: the Payment Summary card (Staff > Payments) has a new "Pay day edit / delete" button for the Admin. It opens a list of pay days (the date a payment was made on) with
//     the number of payments and the total for each. Tick one or more days (it starts from the card's Pay date, or every pay day inside its Range), optionally pick one person,
//     then Edit payments or Delete payments.
//   - EDIT: hands the payments of the ticked days to the existing Bulk Edit Payments (new date, notes, amount, task; preview, skip list, one audit entry each, nothing changes until Save All).
//   - DELETE: shows the payments to be removed with their total, then asks for the admin password, then removes them in one update with one audit entry each (the whole record is kept in the audit).
//   - RULES (same as a single payment): Admin only; read-only accounts blocked; only payments inside the staff edit window are touched, the rest are listed and skipped; payments created from
//     a locked payroll run are never deleted here (the run records who was paid; Edit can still change their date and notes).
//   - NOT CHANGED: the single Edit / Delete on each payment row, payroll runs, the Payment Summary figures, and every other file.
//   - Ships on top of v0.3.202 (index.html + sw.js).
//
// Previous version: v0.3.202 (2026-11-30) — Depot Assistant works offline: it answers questions and takes commands from this phone's data (index.html, sw.js)
//   - WHY: with no signal the Assistant only showed "needs an internet connection" and dropped the question, because the AI runs on a server. Depots work offline all day.
//   - WHAT: when the phone is offline, the daily AI limit is reached, or the AI service can't be reached or errors, a built-in offline Assistant answers from this phone's saved data: low stock,
//     stock on hand / received / issued, a summary of today (or any period), who is clocked in, absences, earnings (one person or a ranking), loans (Admin), transport, Role History vs stock
//     (Admin), and "Run reconciliation". It also understands the commands: clock in / out, log work, received, issued, transport, absence / leave / sick, payment, prepare payroll. A command goes
//     through the same Confirm card and the same entry code as the online Assistant, so nothing is written until Confirm and it syncs when the phone is back online.
//   - SCOPE: unchanged. A Staff login only sees its own record and gets no commands; loans, Role History, the stock check and payroll stay Admin-only. It never guesses a name, task, batch or quantity:
//     if something is missing it asks, with an example. Editing or deleting many records still needs the online Assistant.
//   - ALSO: the online "Low stock check" called a function that was never defined (getCurrentStockBalance), so it never listed anything. It now uses the same rule as the Dashboard alert.
//   - A small "Offline" note shows at the top of the Assistant while there is no signal. Online and working, nothing changes.
//   - Ships on top of v0.3.201 (index.html + sw.js).
//
// Previous version: v0.3.201 (2026-11-30) — Depot Assistant can now answer "Role History shows more than stock received" (index.html, sw.js)
//   - WHY: asked why Role History showed 26,011 when maize received was 25,544, the Assistant said the staff logs were not in the data. "role" and "history" were not staff keywords,
//     and the stock keywords receiv / issu / commodit / financ never matched received / issued / commodity / finance (a word boundary after a stem), so only the stock topic was sent.
//   - WHAT: role, roles, work log(s), logged, tagged, stacker, stacking and crew now pull in the staff topic; the stock stems match whole words. A question that says it does not match,
//     has a gap, or asks for the extra / additional / missing entries now gets both staff and stock. For an Admin the staff topic also carries roleWorkTotals (Role History's sums per role
//     and task, split by stock tag, with late / pooled gap-fix logs, and the pending, rejected and open logs it leaves out) and stockVsLogged (the Stock check: stock bags against bags
//     logged, per task and item, and the months with a gap). The system prompt tells the Assistant how to use them.
//   - ALSO: commodityTotals now counts approved records only and includes legacy maize records, as the Maize and Stock screens do.
//   - NOT CHANGED: what any role can see (Manager and Staff logins get no new data), Role History, the Stock check, sync, pos.html and every other file.
//   - Ships on top of v0.3.200 (index.html + sw.js).
//
// Previous version: v0.3.200 (2026-11-30) — The phone's Back button, rebuilt: it closes one thing at a time and the app can really be left (index.html, pos.html, sw.js)
//   - WHY: Back was unreliable. The first press did nothing (the hidden book editor was taken for an open one); every screen and pop-up added a history entry, so the list grew without limit and
//     "Press back again to exit" never left the app; the book editor was checked before the pop-ups drawn over it; a locked page (Company Setup) could be closed with Back; any tab other than
//     the Dashboard went straight to the Log out question; and the till (pos.html) had no Back handling at all, so Back dropped out of it mid-sale and around the manager-PIN rule.
//   - WHAT (index.html): one guard entry above the page's own entry. Each Back press closes exactly one thing, top-most first: install help / signup notice, User Guide (tip, contents, closed), first-run checklist,
//     pop-up page / dialog / action sheet (a locked page ignores Back), global search, menu, book editor (still asks first if unsaved), Settings sub-page, any other tab goes to the Dashboard, login / recovery /
//     signup (step 2 goes to step 1) / pricing go to the landing page. At the Dashboard or landing the first press shows "Press back again to exit" and a second press within 2 s leaves for real.
//     Nothing is pushed per screen any more. The Settings sub-page arrow calls backToSettingsMenu() directly. _BACK_ASKS_LOGOUT = true brings back the Log out question on the Dashboard.
//   - WHAT (pos.html): Back closes the top-most overlay (PIN pad, camera, payment, receipt, reports, returns, shift sheet, My sales, held sales, discount, price level, printer, cloud, help, ask, Till settings,
//     Receive stock), then the cart sheet, then clears the search box. Locked till: Back does nothing. On the till itself a Cashier is told to use Log out; everyone else goes to the main app on a second press,
//     through exitGuard() so the manager-PIN rule still applies.
//   - Both pages leave for the other with _bkGo() (pop the guard, then replace), so no history entries pile up between the till and the main app.
//   - NOT CHANGED: any form, record, field or sync; closeModal() and the book editor's own unsaved-changes question; sales.js, shifts.js, returns.js, gate.js, database_rules.json.
//   - Ships on top of v0.3.199 (index.html + pos.html + sw.js).
//
// Previous version: v0.3.199 (2026-11-30) — Pop-ups open as full pages: a top bar with a Back arrow and the title, content below (index.html, sw.js)
//   - WHY: forms, lists and detail screens opened as small pop-ups over a dark backdrop, which are cramped on a phone and awkward to scroll.
//   - WHAT: openModal() is the one function every pop-up goes through, so it now opens a full page: #modal-ovl gets the class "page", a top bar (#mpg-bar) shows a Back arrow (closeModal) and the title (the content's first .mtitle,
//     hidden in the body), and the content scrolls below it; on a wide screen the content is centred in a 960 px column. The phone's Back button already closed the pop-up and still does. A locked page (uncloseable: Company Setup,
//     Pick Multiple Items) has no Back arrow. A new page starts at the top. The Staff pop-up close button (X) is hidden on a page because the Back arrow replaces it.
//   - STAYS A SMALL DIALOG (new openDialog(), same box as before): short confirmations, warnings and prompts (Confirm Admin Password, Log Out, Confirm Sale, Confirm Issue, Confirm Status Change and its reason, the account suspend /
//     delete steps, Delete / Rename / Renumber document, Unlink login, sign-in role prompt, contract reason, Limit reached, Upgrade prompt, Setup Incomplete, Not Authorized, Reconnect, Verify email, Site created, Application
//     Submitted, Received (till), Shifts still open, date-range picker, the Play contact box, the blocked-start box), the row action sheet (the ... menus) and the Depot Assistant chat.
//   - SWITCH: var _MODAL_AS_PAGE = true in index.html. Set it to false and every pop-up looks as it did in v0.3.198.
//   - NOT CHANGED: what any form saves, checks or asks; closeModal(); the Back-button handling; the scanner cameras and the book editor (already full screen); the landing page.
//   - Ships on top of v0.3.198 (index.html + sw.js).
//
// Previous version: v0.3.198 (2026-11-30) — Install app button on the landing page, for phone and PC (index.html, sw.js)
//   - WHY: the only way to install the app was Settings > Install on This Phone, which needs a sign-in first and is phone-worded. A visitor on the landing page had no way to put it on a phone or PC.
//   - WHAT: an "Install app" button in the hero (full width on a phone), in the top bar (PC width only) and in a new section "Install it like an app" with steps for phone (Android Chrome, iPhone Safari) and PC (Chrome / Edge, Safari on a Mac).
//     Where the browser allows it the button opens the browser's own install box (the beforeinstallprompt event, now also caught early in the head so it is not missed). Where it does not (iPhone Safari, Safari on a Mac,
//     Firefox, or after the box was dismissed) it opens a small box with the steps for that browser. Hidden once the app is installed (standalone), inside the Play / Median app, and in Play mode.
//   - NOT CHANGED: Settings > Install App (same code, now also refreshes the landing buttons), manifest.json, the icons, pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, any record or field.
//   - Ships on top of v0.3.197 (index.html + sw.js).
//
// Previous version: v0.3.197 (2026-11-30) — Books step 8 follow-up: the four limits v0.3.196 listed, and the table heading colour (index.html, sw.js)
//   - 1. TWO PHONES, SAME NUMBER (offline). Cannot be prevented (two phones that cannot see each other), so it is found and made one tap to put right. After a sync, a numbered document whose number is also on an EARLIER
//     live document (created first; same moment: the smaller id) is marked DUPLICATE NO. in the list (words, not only colour) with a line above the list (singular / plural), and its row menu has NEW NUMBER: a box names the old and
//     the new number and reminds that a customer may already hold the old one; Change takes the next free number and swaps the old one in the name, the text and the plain text; it sets updatedAt / updatedBy and writes an audit line
//     ("Renumbered ...: INV-0005 to INV-0007"). The earlier document keeps its number, so both phones reach the same answer with no talking. Flagging looks at ALL documents (every phone holds them all) while the list and the line
//     show only this login's own. Same gates as filing (login, books_edit, not read-only), NOT the edit window (the collision is not the owner's doing and may show up after the window). Checked again when Change is tapped.
//   - 2. DELETING FREED A NUMBER. Deleting a NUMBERED document now leaves a small hidden stub in DATA.books (gone:true, id, type, name "Deleted INV-0002", docNo, owner, createdAt, updatedAt, deletedBy, deletedAt; no content,
//     under 400 bytes). _beCanSee is false for a stub (so every list, the dashboard card, Recent and the assistant ignore it, even for the Admin when the owner is gone), and the numbering counts it, so the number is never handed out
//     again; a stub is never reported as a duplicate. The audit line says "No:INV-0002 stays used" and its record carries docNo. A document WITHOUT a number is removed completely, as before. A stub is also an ordinary row that the
//     sync merges field by field, which is steadier than a removed row.
//   - 3. COPY KEPT THE OLD NUMBER. Make a copy (editor) and Duplicate (list) of a numbered document take the next number of that series at once and swap the old number for it in the name, the text and the plain text; the audit
//     line and the toast say which. A copy of an unnumbered document, or of one whose docNo is not of the form AB-0001, is unchanged. A copy SENT to another login is the same document shown to someone else: it keeps the text and has no docNo.
//   - 4. TYPED AMOUNTS. New button Σ TOTALS in the Word toolbar (aria-label "Work out amounts and totals"): finds a table with the columns Qty (or Quantity), Unit price (or Price, Rate) and Amount, sets Amount = Qty x Unit price on every
//     line that has both (a line with only an Amount keeps what was typed), then fills Subtotal, VAT and Total in the first table below it that has a Subtotal row. VAT: write the rate in its label ("VAT 16%": worked out in whole
//     cents; 0% gives 0.00); with no rate in the label the VAT typed in its cell is added and left alone. A comma is read as a thousands separator; K, ZMW and spaces are ignored; results are written like 1,250.00. It only writes text
//     into those cells, marks the document Unsaved only when something changed, says what it did (or why not: no item table, nothing typed yet, no totals table, how to switch VAT on), and does nothing on a locked document or a sheet.
//     Pressing it again changes nothing. The invoice, quotation and purchase order templates work with it as they are; a delivery note has no amounts.
//   - ALSO: the editor's Table button (beInsertTable) gave its headings a grey background but no text colour, so the print rule (thead th: white text) could print them white on grey; they now carry color:#111 like the templates.
//   - ROLL-OUT: a phone still on v0.3.196 does not know a stub: it would list a deleted numbered document as "Deleted INV-0002" (empty) until it updates. It cannot open anything useful from it. Update the phones together.
//   - STILL TRUE: two offline phones can still SAVE the same number (nothing can stop that); the fix is that it is found and renumbered afterwards. The totals are typed text in a Word table, not live formulas: press Σ Totals after a change.
//   - TESTS: test_books8.js now has 252 checks (was 190): the old ones, one changed (a copy now takes the next number), and new sections 14 to 17: stubs (what they hold, that no list shows them, number never reused, audit record, a
//     number that a stub took meanwhile, stub vs live is no duplicate, an unnumbered document removed completely); copies (list, editor, unnumbered, malformed number, sent copy); duplicate numbers (who is flagged, tie on time, the
//     chip, the line, the menu, the box, renumbering a locked document, createdAt not moved, a second tap, another login, read-only, plan, the other phone's view, no line when nothing is duplicated); Σ Totals (parser, formatter,
//     amounts, a typed amount, float noise, VAT by rate / by hand / 0%, a changed quantity, pressing twice, the three templates, delivery note, plain document, a hand-made table, a locked document, a sheet, saving, the Table heading colour).
//   - NOT CHECKED: opened on a phone; the sync of a stub between two real phones (the merge code is untouched and a stub is an ordinary row). test_books1-4.js were not available here and were not re-run: the Word toolbar has one more
//     button, in case one of them counts its buttons.
//   - Ships on top of v0.3.196 (index.html + sw.js); test_books8.js is not part of the app and is not precached.
//
// Previous version: v0.3.196 (2026-11-30) — Books step 8: ready-made templates and automatic numbers (index.html, sw.js)
//   - WHY: every document started from a blank page, so an invoice, a quotation or a delivery note was laid out by hand each time and numbered by hand (or not at all).
//   - WHAT: a "From template" button in the Books header (and in the empty list) opens a menu of ten templates, grouped: BUSINESS DOCUMENTS (Invoice, Quotation, Delivery note, Purchase order), LETTERS (Business letter,
//     Payment reminder, Employment confirmation) and SPREADSHEETS (Price list, Stock count sheet, Payroll sheet). Each row has a hint; the numbered ones also say the next number. Choosing one opens the editor on a NEW, UNSAVED
//     document filled from the template. The Word templates are tables of ordinary Word HTML (heading, number and date, a Bill to / Supplier / Deliver to box, numbered item rows, totals, signature boxes). The currency code in
//     Settings (e.g. ZMW) is written into the Unit price / Amount headings when it is a plain code. The spreadsheets use only formulas the sheet already has: Stock count (Difference appears once a count is typed; a zero count
//     counts), Payroll (Gross = days or units x rate, Net = gross - advances - other deductions, a TOTAL row), Price list (30 numbered rows).
//   - NUMBERS: invoice INV-0001, quotation QUO-0001, delivery note DN-0001, purchase order PO-0001: prefix, dash, four or more digits, one series per prefix for the whole depot. NO STORED COUNTER and nothing new in the synced
//     data: the next number is one more than the highest docNo of that prefix on any document in DATA.books (all logins' documents are there). docNo is a new field on the document record, written by the FIRST Save only.
//     Backing out of a template uses no number, writes no audit line and asks no question (the template is the editor's baseline). If the number the editor expected was used meanwhile (another phone synced), Save uses the
//     next free one, rewrites it in the title and the text (only that number) and says so in a toast. A draft kept on the phone remembers the number it expected (draft field tpl), so restoring it keeps the same rule.
//   - RULES: same gate as + Word / + Sheet (a login that can use Books, books_edit on the plan, not read-only). The audit line for a document from a template reads: Created Word document "Invoice INV-0001.docx" from template
//     "Invoice" . No:INV-0001 . ID:... The list search also finds a document by its number. The title is not focused over a template (the keyboard would hide the page). Help > Money > Books has a paragraph on templates.
//   - NOT IN THE TEMPLATES ON PURPOSE: the company name, address and phone (the step 7 letterhead prints them on every page) and customer details (merge fields are step 9). Only the date, the number and the currency code are filled in.
//   - NOT SOLVED: (1) two phones that are BOTH OFFLINE can each save the same next number; the text is then the same on two documents after they sync (nothing is overwritten). (2) Deleting the highest-numbered document frees
//     its number again (delete is limited to the owner inside the edit window). (3) Make a copy / Duplicate of a numbered document copies the text but not docNo, so the copy shows the old number until it is changed by hand.
//     (4) The amounts in a Word template are typed in: a Word table has no formulas.
//   - FOUND, NOT FIXED: a table inserted with the editor's Table button has an inline grey heading background but the print rule thead th sets white text, so its headings may print white on grey. The templates set their
//     own heading colour and are not affected.
//   - TESTS: test_books8.js (190 checks; the real Books section, editor markup and CSS cut out of index.html and run in headless Chromium through 'playwright', as test_books1-4.js): the list and groups; numbering (own series, other
//     logins counted, past 9999, strict format); the menu and its hints; every one of the 10 templates opens as a new unsaved document, the cleaner removes nothing from it, and backing out stores and logs nothing; the content of
//     each Word template; the currency in the headings; first Save (docNo, name, owner, audit line, saving again, editing keeps it, a copy has none); a number used meanwhile; drafts (restore keeps the number, a plain draft drops it,
//     Delete it keeps the template); the stock count and payroll formulas through the real engine and the drawn sheet; the header button and empty state; read-only, plan, Staff, Admin, Manager and Cashier; plain + Word / + Sheet unchanged.
//   - NOT CHECKED: opened on a phone, and a real printed PDF with the letterhead (the invoice and purchase order were rendered with the print stylesheet in Chromium and look right). The sandbox clock is not the shop's, so the date shown was only checked against the same helper.
//   - Ships on top of v0.3.195 (index.html + sw.js); test_books8.js is not part of the app and is not precached.
//
// Previous version: v0.3.195 (2026-11-29) — Books step 7: company letterhead, page setup (A4 / A5, portrait / landscape), page numbers and a footer on every Books output (index.html, sw.js)
//   - WHY: a Word document printed to PDF was only its body; a sheet printed with a bare title; the shared HTML copy had no company at all. Reports already had the branded header; documents did not.
//   - WHAT: Settings > Company Information gets an optional Address and Phone (depotInfo.address / .phone, one line of plain text each, audited). The LETTERHEAD is the reports' own _getBrandedHeader(title, {letter:true}):
//     logo (or initials), company name, location on the left, address and phone on the right, no product name; reports call it as before and are unchanged.
//     PAGE SETUP: Word PDF and sheet print now open as a PREVIEW (no automatic print) with a bar: Paper A4 / A5, Page portrait / landscape, Letterhead on / off; changes apply at once and are remembered on this phone per login
//     and per kind (a spreadsheet starts landscape). Print / Save PDF then prints that page. Every page gets a footer "<company> · <phone> · Printed <date>" and "Page X of Y" (page-margin boxes: Chrome / Edge 131+
//     and current Android WebViews; an older browser prints without them). "Share to WhatsApp" builds its PDF at the chosen page size. The shared HTML copy of a Word document carries the letterhead and a footer line;
//     shared plain text gets a "— company · phone" line (only when there is text). _pdfPrint(html, title, filename, receipt, opts) takes the page setup; without opts every other caller is untouched.
//   - NOT CHANGED: a spreadsheet CSV (download and share) stays a plain data file with no header lines; the page-setup choice is on the phone, not in the synced data; the Share-to-WhatsApp picture has the letterhead (it is on the page) but not the footer.
//
// Previous version: v0.3.194 (2026-11-29) — Books step 6: categories, Pinned and Recent (index.html, sw.js)
//   - WHY: with more than a handful of documents the list was one long run sorted only by date; nothing could be kept at the top or grouped.
//   - WHAT: CATEGORIES (Finance, Stock, Staff, Customers, Other; stored as cat on the document): a Category filter in the toolbar (incl. "No category"), the category shown on each row, and search also finds it.
//     PINNED (pinned:true): pinned documents sit at the top under a "Pinned" label, the rest under "Other documents"; the chosen sort applies inside each group. RECENT: the last 3 documents OPENED on this phone by this login
//     show as chips above the list (only when the list is plain: no search, type or category filter, and more than 3 documents); kept on the phone only (mdm_bookrecent_<install>_<login>), not synced.
//     The row menu gets an Organise group: Pin to top / Unpin, Move to category (a sheet with the current one marked). Two new line icons: pin, folder.
//   - RULES: filing is not editing. Pin and category need a login that can use Books, books_edit and a non-read-only account, but NOT the edit window, so a locked document can still be filed. They do not change updatedAt / updatedBy.
//     A category change writes an audit line ("Moved ... to category ..."); a pin does not. A duplicate keeps the category and is not pinned; a copy sent to another login starts uncategorised and unpinned.
//   - SYNC: the sync merges field by field, so a pin or category set on one phone merges with edits made elsewhere; the editor's save keeps these fields (it merges over the stored document).
//   - NOT CHANGED: what the editor saves, the edit window, delete, download, send.
//
// Previous version: v0.3.193 (2026-11-29) — Books step 5: the document list rebuilt in the Staff / Inventory style (index.html, sw.js)
//   - WHY: the Books list was two plain groups of emoji cards with no search, sort or filter and two loose icon buttons per card; Staff and Inventory had already moved past that.
//   - WHAT: a slim header (Books, + Word, + Sheet); one toolbar (search that filters as you type, a type filter, a sort: recently edited / name / largest); ONE list with a row per document
//     (line icon, name, NEW / LOCKED / OWNER chips, "Word document / Spreadsheet · edited <date> by <login> · size"); a menu (⋮) on each row: Open, Rename, Duplicate, Download, Delete;
//     an empty state with both create buttons; named classes (bkl-*, plus the sfl-* / invx-tb / tb-per ones Staff already uses) instead of inline styles. The summary line counts what is showing.
//   - RENAME (new, from the list): same rules as the editor (a login that can edit it, inside the edit window, not read-only, books_edit); keeps .docx / .csv; sets updatedAt / updatedBy; writes the "Renamed ..." audit line.
//   - DUPLICATE (from the list): beMakeCopy(id, true), the editor's own copy ("Copy of ...", owned by this login, size limit checked); the list stays open. The editor still calls beMakeCopy() with no arguments.
//   - NOT CHANGED: what is stored, the sync, the editor, download, delete rules. The old .book-card / .book-btn CSS is still in the file but no longer used by the list.
//
// Previous version: v0.3.192 (2026-11-29) — Stronger password hashing: new hashes are PBKDF2/SHA-256 with 600 000 rounds (format mdm3); older hashes are rebuilt at the next sign-in (index.html, pos.html, sw.js)
//   - WHY: security review. The password hashes are PBKDF2 (mdm2) at 200 000 rounds; the current OWASP figure for PBKDF2-SHA256 is 600 000.
//   - WHAT: hashPassword writes "mdm3:salt:hash" (600 000 rounds). verifyPassword accepts mdm3, mdm2 and mdm1. At sign-in, once the typed password is confirmed, an mdm1/mdm2
//     hash is rebuilt as mdm3 and synced like any other change (_upgradePasswordHash). If the stored hash does not match what was typed (a stale copy) it is left alone.
//     pos.html checkPassword accepts mdm3 (600 000) as well as mdm2 (200 000). isHashed knows mdm3, so a new hash is never mistaken for plain text and hashed again.
//   - ROLL-OUT: a device still on v0.3.191 cannot check an mdm3 hash while OFFLINE (it signs in online through Firebase Auth as usual); it updates itself at the next online open.
//   - NOT CHANGED: the password itself, Firebase Auth, the database rules, the credentials mirror (depots/<id>/auth). The mirror and data.users still carry the hash; that is a separate piece of work.
//
// Previous version: v0.3.191 (2026-11-29) — Books step 4: documents are per login (Admin, Manager, Cashier); sent between logins inside the app over the normal HTTPS sync; shared through the phone's share sheet or printed; owner, updated-by, audit lines and the edit window on every change (index.html + sw.js + test_books4.js; new fields on the document record; NO database_rules.json change)
//   - WHY: every login that could open the Books tab saw and could change every document; a Cashier could not open Books at all; saving overwrote createdBy with whoever saved last and ERASED createdAt (it was set to undefined and merged over the saved value);
//     create, rename, edit and delete left no audit line; and the edit-window check on delete never fired: isWithin24h cannot read a document id (book_<time>_<n>), falls through to "now" and always says "inside the window".
//   - THE RULES
//       Owner: a document belongs to the login (username, any letter case) that made it. A login sees only its own documents plus the copies sent to it. Documents saved before this version have no owner: they belong to the
//         username in createdBy; with neither they belong to nobody, and the ADMIN sees those, and the ones whose owner login has been deleted, marked OWNER: <name> / NO OWNER, so nothing disappears. The Admin does not see other logins' documents.
//       Who can use Books: Admin, Manager (and data_entry) and Cashier. Staff stays blocked (STAFF_BLOCKED_TABS unchanged). The Books plan feature still gates it for all of them.
//       Edit window: the depot's Record Edit Window (Settings), counted from when the document was CREATED (createdAt, else the time in the id, else updatedAt; with none of them it counts as locked). Inside it the owner may edit, rename and delete.
//         After it the document is LOCKED: it opens for reading (title, page, toolbar and cells are off, Save is hidden, a toast and the header say why) and can still be downloaded, printed, sent and shared, or copied with Make a copy
//         (a new document owned by this login with a fresh window, "Copy of <name>"). BE_LOCK_AFTER_WINDOW = false makes only DELETE bound by the window, if locking edits turns out too strict.
//       Delete: owner only (the Admin also for documents with no owner login), inside the window, and checked again at the moment of deleting. The Admin still confirms with the admin password; a Manager or Cashier confirms in a box.
//       Send: in a document, 📤 Send lists the other Admin, Manager and Cashier logins that are not blocked; the choice puts a COPY into that login's Books (owner = recipient, sentBy, sentAt, a fresh createdAt/window); the sender keeps the original.
//         It is an ordinary save: it travels with the rest of the depot's data over the app's usual HTTPS sync, there is no other channel and no new database path. The recipient sees it marked NEW with "From <name>" after its next sync; opening it
//         writes seenAt (updatedAt is not touched). A locked document can be sent. The sent copy is the saved one (an unsaved document is saved first) and is cleaned like every saved document.
//       Share: ↗ Share opens the phone's share sheet, as a FILE (a sheet as .csv with the formulas' RESULTS and a byte-order mark; a Word document as a self-contained .html page of the cleaned body) or as plain text. The button is hidden on a device with
//         no share sheet. Print stays as it was (🖨 Print PDF; for a Word document Download prints).
//       Record: owner, createdBy (the original author, no longer overwritten), createdAt (no longer erased; an old record gets the time from its id), updatedAt, updatedBy; sent copies add sentBy, sentAt, seenAt. A save with no change to the name or content writes
//         and logs nothing (a sheet is compared without its empty rows and columns). An old record with no owner is stamped once on its next save (updatedAt untouched).
//       Audit (entity "Books"): CREATE (created / copied), EDIT ("Edited" / "Renamed … to …" / both), DELETE (with a small "before": id, name, type, owner, bytes, not the document), SEND (to whom, new id, source id), SHARE (a share that went through; closing
//         the share sheet logs nothing). Each line carries the id. Download and print are not logged.
//   - CASHIER: a Cashier's shell is still the home card only (till opens at sign-in as before), plus one button, 📚 My documents, when the Books plan feature is on. showTab and render() let a Cashier stay on 'books' and nowhere else; the Books list shows a Back
//       button to the home card. Nothing else about the Cashier shell changed.
//   - ALSO SCOPED: the dashboard's Recent documents and the AI assistant's Books context (it used to send ALL documents) now read only this login's own documents. No code outside the Books section reads DATA.books any more (test S1).
//   - CHANGED in index.html: new section "ACCOUNTS, PERMISSIONS AND RECORDS" in the Books code; renderBooks, newBookEditor, openBookEditor, saveBookFromEditor and deleteBook rewritten on it; _openEditorScreen calls _beApplyLock; _beSetState has a Locked state;
//       _beMarkDirty ignores a locked editor; Download and Print do not save a locked document; downloadBookById refuses another login's document; editor header gains 📤 Send, ↗ Share, ⧉ Make a copy; CSS for the NEW / LOCKED chips and the Locked state;
//       audit colours for SEND and SHARE; the in-app guide paragraph; SW_VERSION. NOT changed: database_rules.json, gate.js, pos.html, sales.js, shifts.js, returns.js, the sync code, any other tab.
//   - DISPLAY RULE, NOT A DATA LOCK (same as the staff hierarchy rule): every login of a depot is allowed by database_rules.json to read the depot's whole data node, so a signed-in device holds every document, and "per login" is what this app shows and
//       allows, not a vault. A person with the browser's developer tools on a signed-in device could read other logins' documents, and a Send is stored as a copy under the recipient's name in that same shared data (encrypted in transit by HTTPS, not end to end).
//       Locking documents against that needs a separate database path with a per-login identity; the rules identify a device (anonymous uid), not an app login, so it is not possible with the present sign-in. Not done.
//   - TESTS: test_books4.js (new; the real Books section, editor markup and the real role / edit-window / audit / showTab functions run in headless Chromium; 135 checks): who sees what, the old window defect shown and fixed, saving (owner, updated-by, createdAt kept, no write
//       and no log when nothing changed, rename / edit lines, old records stamped, the Admin editing an ownerless one), locked documents (read-only editor, Make a copy, draft not offered, window setting), delete (box, password, audit before, other logins' documents,
//       re-check), Send (list, Back, copy fields, clean HTML, SEND line, NEW, seenAt, recipient edits, guards), Share (file, text, results not formulas, abort, failure, canShare false, no share sheet, foreign documents), list escaping, Cashier showTab, source checks.
//   - NOT CHECKED: on a real phone. The Android share sheet taking .html and .csv files (it did in Chrome's list of allowed types, but a vendor's WebView can differ: the app falls back to a message and the plain-text choice); the Cashier's home card and Back button on a
//       real till terminal; two phones syncing a Send (the copy is a new record, so there is no conflict, but the delay is the sync interval, about a minute when both are online).
//   - KNOWN LIMITS: after a Send the recipient's copy and the sender's original are two separate documents (no link, no later changes travel). A document shared as .html is a snapshot. Locked documents cannot be deleted by anyone until the window is raised in Settings.
//       The list is still the old two-group list (step 5 rebuilds it). Renaming a login makes its documents look ownerless to the Admin, who can still open and delete them.
//   - STILL TO DO (steps 5 to 16 of the Books plan): list screen, folders, letterhead, templates, live data, editor toolbar, spreadsheet formatting and engine, real .docx / .xlsx, version history, accessibility.
//   - Ships on top of v0.3.190 (index.html + sw.js); test_books4.js is not part of the app and is not precached.
//
// Previous version: v0.3.190 (2026-11-28) — Books step 3: size control (a picture pasted into a Word document is shrunk before it is stored, every document shows its size, a document says "large" from 1 MB and cannot grow past 2 MB) (index.html + sw.js + test_books3.js; NO new field on any record, NO database RULES change)
//   - WHY: a picture pasted into a Word document was stored exactly as it came: a phone screenshot is 2 to 5 MB, and as base64 text inside the document about a third more. A document is one row of DATA.books. Locally ALL of DATA is written to this phone's storage on every change (localStorage first, then IndexedDB). In the cloud (delta sync v2) every document, having an id, is its own row (books/r~<seq>~<id>), but a row is sent WHOLE whenever it changes. _fbUploadTimeout assumes about 10 KB/s on a weak signal: a 2 MB document needs about 215 s of its 300 s ceiling, and a 5 MB one could never finish. Firebase Realtime Database refuses a single text value over 10 MB (firebase.google.com/docs/database/usage/limits: string 10 MB; 256 MB per REST write), and a refused write fails the whole update it belongs to, so one oversize document could hold up the sync of everything saved with it. Nothing limited the size of a document before this step.
//   - (a) PICTURES ARE SHRUNK BEFORE THEY ARE INSERTED. A screenshot or copied picture pasted into a Word document goes through _beShrinkDataUrl: if it is within 1000 px on its longest side AND already at most 250 KB it is kept exactly as it came (a small logo keeps its transparency, a small GIF keeps moving); otherwise it is redrawn on a white canvas (JPEG has no transparency, and a page is white) at 1000 px / quality 0.75, and again at 800 / 0.62, 600 / 0.5 and 480 / 0.42 until it is at most about 250 KB. A real screenshot comes out at roughly a tenth of its size or less. The person sees "Picture reduced from 3.2 MB to 180.0 KB". A picture file over 12 MB is not opened at all (decoding it could exhaust a phone's memory). Pictures inside pasted or dropped HTML (copied from another document) are handled the same way, when their data: address is over 120 KB; one that cannot be decoded is left out and the person is told. The result still goes through the step 2 cleaner (only png, jpeg, gif and webp pictures inside the document itself are allowed), and if the editor was closed or another document opened while a picture was being shrunk, nothing is inserted.
//   - (b) TWO LIMITS, both constants at the top of the new block: BE_WARN_BYTES = 1 MB and BE_MAX_BYTES = 2 MB. The size is that of the saved record as JSON in UTF-8, which is what is stored and sent. A Word document keeps its text twice (htmlContent and textContent), so typed text counts twice. Nothing is stored: sizes are worked out when needed (a saved document's size is remembered per id and updatedAt, so the list is cheap to draw).
//   - (c) SHOWN. The editor's header has a figure next to Saved / Unsaved: "148.2 KB", "1.4 MB · large" (amber) or "2.4 MB · over limit" (red); the words say it as well as the colour. It follows every edit after a half-second pause. Every row of the Books list shows the same figure after the date, and a line under the hint gives the number of documents and their total size. booksFmtSize (which existed but was never used) is what formats them.
//   - (d) ENFORCED. (1) A picture, or pasted HTML, that would take the open document past 2 MB is NOT added; the toast says what it needs and how much room is left ("The picture was not added: it needs 96.0 KB and this document has room for only 19.0 KB more (the limit is 2.0 MB). Remove a picture or some text first."). Nothing is lost: what was refused is simply not inserted. (2) Save refuses when the document would be over 2 MB AND bigger than the copy already saved: a "Document too big" question over the editor gives the size and the limit and says nothing is lost (the work stays on screen and the step 1 draft is kept). A document that is already over the limit (saved before this version) CAN still be saved while it gets no bigger, so it can be cleaned up; growing it again is refused. (3) Download and Print PDF no longer carry on with the old saved copy when the save was refused for size. (A read-only account is unchanged: Save says so, and Download of what is saved still works.) (4) From 1 MB a toast says so once when a document crosses the line while it is being edited ("This document is now 1.2 MB. Large documents are slow to send on a weak signal."), and once more when it crosses 2 MB; falling back below a line and crossing it again says it again. Opening a document that is already large says nothing: the figure under the title is enough. The same Saved toast as before, with the size added only when it is 1 MB or more.
//   - CHANGED (index.html): _beInsertClean (paste and drop of HTML: size check, big pictures shrunk first; ordinary pastes still insert at once), the picture branch of _beOnPaste (now _beAddPictureFile), renderBooks (size on each row, total line), _openEditorScreen (_beSizeInit), _beMarkDirty (_beSizeQueue), _beReallyClose (clears the size timer), saveBookFromEditor (the gate, the toast, resets the refusal flag), downloadBookFromEditor and printBookPDF (the guard), the editor header markup (be-state-row around the Saved / Unsaved line, and the new be-size element), the Books CSS, and the User Guide's Books paragraph. SW_VERSION and CACHE to v0.3.190.
//   - NEW (index.html): BE_WARN_BYTES, BE_MAX_BYTES, BE_IMG_MAX_EDGE, BE_IMG_TARGET, BE_IMG_HTML_MIN, BE_IMG_FILE_MAX, BE_REC_OVERHEAD, _beSizeTimer, _beSizeLevel, _beSizeRefused, _beSizeMemo, _beByteLen, _beRecBytes, _beSizeClass, _beSizeLabel, booksRecSize, _beEstimateBytes, _beSizeUpdate, _beSizeQueue, _beSizeInit, _beRoomFor, _beShrinkDataUrl, _beAddPictureFile, _beShrinkHtmlPictures; CSS .be-state-row, .be-size, .book-size, .book-total.
//   - NOT CHANGED: the fields saved in DATA.books (NOTHING is added to any record), the step 1 header, question and draft, the step 2 cleaner, who can create, edit or delete, the audit log, the edit window, saving and downloading of spreadsheets (the CSV is as before), the dashboard's Recent books, gate.js, sales.js, shifts.js, returns.js, pos.html, database_rules.json, manifest.json and the icons.
//   - TESTS: test_books3.js (126 checks), run the same way as test_books2.js (the real Books section, editor markup and CSS cut out of index.html and run in headless Chromium through 'playwright'; node test_books3.js [index.html] [sw.js] [--shots dir]). It uses a REAL canvas, with a photo-like picture, a noise picture that will not compress, a transparent PNG, a corrupt picture and a 13 MB file. It covers: the constants and byte counting (accent 2, euro sign 3, emoji 4); shrinking (size, dimensions, aspect ratio, JPEG, flattened onto white, kept exactly when it already fits, rejected when corrupt); pasting a picture file (inserted small, "reduced" message, over-12 MB and broken files refused, closed or switched document meanwhile); pasting HTML with big, small, unreadable and no pictures (still cleaned: no script, no handler); the limit (picture and text refused, message wording, a small paste still goes in); the figure under the title (amber, red, toasts once per step, again after falling back, none on opening); Save (refused at 2.5 MB with the question, the editor, content and flag intact, Download and Print stopping, 1.5 MB saved with the "large" toast, an old 2.5 MB document saved smaller but not bigger, "Save changes?" leading to the size question, read-only unchanged); spreadsheets typed into the real cell inputs; the list (sizes, classes, total, memo, odd ids, an id called __proto__); steps 1 and 2 still working; and the files (versions, changelog, guide, one definition of each function, no browser storage in the new code).
//   - NOT CHECKED: opened on a phone. Not tried: a real screenshot paste from Chrome on Android inside the Median.co WebView (the test builds the clipboard by hand), how long shrinking a 10 MB photo takes on a low-end phone, and a real sync of a 1 to 2 MB document over a weak signal. test_books2.js and test_books.js were not available to run here; only the steps 1 and 2 behaviour that test_books3.js itself touches was re-checked.
//   - KNOWN LIMITS: (1) Only pictures that come in by paste, or inside pasted or dropped HTML, are shrunk. There is no Insert picture button yet: step 10 must call _beAddPictureFile(file) for it. Pictures already stored in older documents are not touched; the figure shows how big the document is, and removing the picture and pasting it again shrinks it. (2) A GIF over 250 KB (or over 1000 px) becomes a still JPEG; a small one keeps moving. (3) Plain text pasted without HTML is left to the browser, so a huge plain paste is caught by the figure and by Save, not at the paste. (4) The figure under the title is worked out from the editor; the cleaner can make the saved record a little smaller, and Save measures the real record. (5) 1 MB and 2 MB are a judgement from the upload time-out and Firebase's 10 MB, not measured on a real connection: change BE_WARN_BYTES and BE_MAX_BYTES. (6) The limit is per document; the total is shown but has no limit of its own, and the rest of DATA is not looked at.
//   - FOUND, NOT CHANGED (for step 4, records): saveBookFromEditor sets createdAt to undefined for an existing document and then merges it with {...b,...book}, so the first re-save of any document ERASES its createdAt (the key stays, the value is undefined and is dropped when the data is sent). Checked in the browser with the real code. The list sorts by updatedAt first, so nothing shows it yet. It is the same fix as adding the updated-by field in step 4.
//   - STILL TO DO: Books steps 4 to 16 of the plan (4 permissions and records, then the list, templates, editor, spreadsheet, formats, sharing and release steps)
//   - Ships on top of v0.3.189 (pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version)
// Previous version: v0.3.189 (2026-11-28) — Books step 2: the saved HTML is cleaned (scripts, event handlers and Word / web paste junk are removed when pasting, saving, opening and printing) (index.html + sw.js; no new file; NO new field on any record, NO database RULES change)
//   - WHY: a Word document is stored as the editor's raw HTML (DATA.books[].htmlContent), put back on the page with innerHTML, and opened by every login of the depot, so anything hidden in it ran for whoever opened it. Download / Print PDF is worse: _pdfPrint opens the HTML in a blob: window (same origin as the app, with window.opener pointing back at it) and writes the document NAME into that window's <title> and a script block as it is, so a name such as </title><script>...</script> ran there too. Pasting from Word or a web page also brought in a lot of junk (MsoNormal classes, mso-* styles, <o:p>, <xml>, <style> blocks, comments).
//   - THE RULE: nothing is trusted. _beCleanHtml(html) parses with DOMParser (an inert document: nothing runs while it is parsed) and keeps only what an allow-list names; everything else is removed or unwrapped. It never returns anything it did not build itself.
//   - (a) TAGS. Kept: a, b, strong, i, em, u, s, strike, del, sub, sup, small, mark, br, hr, p, div, span, font, h1-h6, ul, ol, li, blockquote, pre, code, table, caption, colgroup, col, thead, tbody, tfoot, tr, th, td, img. Removed WITH what is inside: script, style, title, head, xml, template, noscript, noembed, noframes, iframe, frame, frameset, object, embed, applet, svg, math, link, meta, base, canvas, audio, video, source, track, input, select, textarea, option, datalist, dialog, and anything that is not in the HTML namespace. Block tags section, article, header, footer, main, nav, aside, figure, figcaption, address, center, form, fieldset, dl, dt, dd, details and summary become a plain div (center keeps its centring). Any other tag (Word's <o:p>, a web page's custom tags) is unwrapped: its text stays. Comments, <?xml?> and CDATA go. A span or font that carries nothing, a link that is not a safe link, and Google Docs' <b style="font-weight:normal"> wrapper around a whole paste are unwrapped.
//   - (b) ATTRIBUTES. class, id, name, data-*, contenteditable, tabindex, draggable and every on... attribute are never kept: an id or class inside a document could replace the app's own (<div id="be-title">, class="be-dlg"). Kept per tag: href and title (a), src alt width height (img), colspan rowspan align width height valign (td, th), border cellpadding cellspacing width align (table), span width (col, colgroup), size color (font), type start (ol), value (li), align (p, div, headings, tr), each with a strict value check. LINKS: only http, https, mailto and tel, checked after invisible characters are removed ("java\nscript:" cannot hide); they get target="_blank" rel="noopener noreferrer"; any other link is just its text. PICTURES: only data:image png, jpeg, gif or webp inside the document; a picture from a web address (a tracker), svg, blob: and javascript: are removed.
//   - (c) STYLE. Only these properties survive, each with only the values it may hold: color, background and background-color (a colour only), font-weight, font-style, font-size, font-family, text-align, text-decoration, text-indent, line-height, vertical-align, white-space, list-style-type, border and the four border sides, border-collapse, margin and padding (all forms), width, height, min-width, max-width, min-height, page-break-before / after / inside. Dropped: position, display, z-index, float, opacity, transform (nothing in a document can cover the app), url(...), expression, behavior, backslash escapes, negative or huge sizes, !important, and every mso-* property.
//   - (d) TWO PASSES, FAILS CLOSED. What the first pass writes is parsed and cleaned once more, as a safeguard against tricks that only take effect when clean HTML is read back (the 'mutation' tricks); cleaning clean HTML changes nothing (checked on every sample). A document nested more than 150 deep keeps its text only. If the browser has no DOMParser, or the walk fails, only the plain text comes back (escaped).
//   - (e) WHERE IT RUNS. PASTE: HTML on the clipboard is cleaned and inserted (insertHTML); if it holds nothing usable (only a script or style) its plain text is pasted instead; plain text alone is left to the browser (text cannot carry markup); a screenshot or copied picture with no text becomes a data: picture; an svg file is not touched. DROP: dropped HTML is cleaned and inserted where it is dropped; plain text, files, and a drag that began inside the editor (moving your own text) are left to the browser. SAVE: only clean HTML is stored. OPEN: the stored HTML is cleaned before it is put on the page; a document stored before this version is shown clean and is stored clean at its next Save (opening does not rewrite it, so it never shows Unsaved by itself). DRAFT RESTORE: cleaned like a saved document (the draft kept on the phone still holds the editor's HTML as typed; it is cleaned when restored). DOWNLOAD / PRINT PDF of a Word document: cleaned again, because documents saved before this version may hold anything. PRINT TITLE: both _pdfPrint calls in Books (Word and spreadsheet) now pass _beSafeTitle(name): a plain name with no < > & quotes, backticks, backslashes or control characters, at most 120 characters.
//   - ALSO FIXED (same risk, found while reading: stored data reaching markup). The Books list and the dashboard's Recent documents put the document id inside onclick="..." unescaped, so an id with a quote in it ran code when tapped (the cloud data is shared by every login). Now an id is only used there when it is a string of letters, digits, _ and - (_beSafeId). A document with any other id is still listed by name, but it cannot be opened, downloaded or deleted from the list. The dashboard's type label is escaped.
//   - NEW (index.html): _BE_XHTML, _BE_DROP, _BE_KEEP, _BE_VOID, _BE_TO_DIV, _BE_ATTR, _BE_COLOR, _BE_LEN1, _BE_LEN_RE, _BE_LEN4_RE, _BE_INDENT_RE, _BE_BORDER_RE, _BE_STYLE, _beCleanStyle, _beSafeUrl, _beSafeImgSrc, _beScrubAttrs, _beUnwrap, _beWalk, _beCleanPass, _beCleanHtml, _beSafeTitle, _beSafeId, _beDragInside, _beInsertClean, _beOnPaste, _beOnDrop. CHANGED: _openEditorScreen (cleans the stored HTML, hooks paste / drop / drag), saveBookFromEditor (stores clean HTML), _triggerDownload and printBookPDF (clean body, plain title), _beRestoreDraft (cleans), renderBooks (safe ids only inside onclick), the dashboard's Recent documents, the in-app guide Books paragraph (one sentence). No CSS change.
//   - NOT CHANGED: the fields saved in DATA.books, the Books list layout, who may create, edit or delete, the audit log, the edit window, saving and downloading of spreadsheets, the step 1 header, question and draft, gate.js, sales.js, shifts.js, returns.js, pos.html, database_rules.json.
//   - TESTS: test_books2.js (309 checks). It cuts the real Books section out of index.html and runs it in headless Chromium through the 'playwright' package (npm i -D playwright, then npx playwright install chromium, once), because the cleaner depends on the browser's own HTML parser. It covers: scripts and every dangerous tag with their content; on... handlers; javascript:, data:, vbscript: and disguised links; pictures from the web, svg and blob:; style (url, expression, position, mso-*, escapes, negative sizes); class, id and name; real-looking Word, Google Docs, Excel and web pastes; 26 known attack and mutation samples (each audited, each put on a live page to see whether anything ran, each cleaned twice); the editor's own bold, italic, underline, centring, size, colour, lists, headings and Insert Table surviving; no parser (fails closed); a 6000-deep document and a 2 MB document; opening a hostile saved document (nothing runs, the title box cannot be replaced, it opens as Saved and Back closes it at once, opening does not rewrite it); Save storing clean HTML; Download and Print PDF (clean body, plain title) for Word and spreadsheets; a hostile draft restored clean; real paste events (Word, hostile, plain text, nothing usable, remote picture, screenshot, svg); drop (hostile, plain text, a drag started inside); the list and dashboard with an odd id; step 1 still behaving (New, Unsaved, Save changes?, formulas kept); and the version and changelog lines in index.html and sw.js.
//   - NOT CHECKED: opened on a phone. Not tried: a real paste from the Word app, WhatsApp or Chrome on Android inside the Median.co WebView (the test builds the clipboard types by hand), a real drag and drop, and an actual print window.
//   - KNOWN LIMITS: (1) A picture copied from a web page is not kept unless the clipboard also carries the picture itself (only pictures inside the document are allowed; a web address would let a page track who opens it). (2) Bullets pasted from Word arrive as ordinary paragraphs that start with a bullet character, not as a real list. (3) A document stored before this version stays as it was stored until its next Save. (4) Formatting the editor cannot show (Word themes, tab stops, text boxes, comments, tracked changes) is dropped on purpose. (5) Pictures are still not shrunk and there is still no size warning: step 3. (6) Who may edit or delete and the updated-by fields: step 4.
//   - STILL TO DO: Books steps 3 to 16 of the plan (3 size, 4 permissions and records, then the list, templates, editor, spreadsheet, formats, sharing and release steps).
//   - Ships on top of v0.3.188 (pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.188 (2026-11-28) — Books step 1: unsaved changes are no longer lost (Saved / Unsaved in the header, 'Save changes?' on Back, a draft kept on the phone) (index.html + sw.js; no new file; NO new field on any record, NO database RULES change)
//   - WHY: in the Books editor, Back (the arrow or the phone's Back button) closed the editor at once and threw away everything typed since the last Save, and nothing on screen said whether the document was saved. A reload, a crash, the phone going to sleep or an update reload lost the same work.
//   - (a) THE HEADER: a line under the title says New (a new document that was never saved), Saved or Unsaved. Unsaved shows on the first edit. It is only a flag: before anything is asked, the content is compared with what it was when the editor opened or was last saved, so a change typed back to the original counts as no change (no question, no draft, the header goes back to Saved).
//   - (b) BACK: with a real unsaved change, the ← button and the phone's Back both show a question over the editor: Save changes? with Save, Don't save and Keep editing. Save saves and then closes (if the save is refused, for example the account has gone read-only, the editor stays open with the usual message). Don't save closes and deletes the draft. Keep editing closes the question. Back pressed again while the question is showing means Keep editing. On a read-only account the question says the changes cannot be saved (Keep editing / Leave) and no draft is kept. A document with no change closes at once, as before.
//   - (c) THE DRAFT: a copy kept in this phone's localStorage, the way the scanned-delivery draft is: key mdm_bookdraft_<depot id>_<login>_<document id> (or ..._new_docx / ..._new_xlsx for a document never saved), written 0.8 s after typing stops and at once when the app is hidden or the page is unloaded. Per depot and login, on this phone only: not part of DATA, never sent to the cloud.
//   - OFFERED BACK when the same document (or a new one of the same kind) is opened: 'Unsaved work found' with Restore and Delete it; Back means Restore, so it can never lose anything. Restore puts the title and content back and leaves the header on Unsaved: nothing is saved until Save. If the saved document was saved again after the draft began (for example on another phone) the question says that saving the restored copy replaces that newer version. A draft equal to the saved document, or a damaged one, is dropped without asking. On load every field is re-typed, and a restored spreadsheet is made into a rectangular grid of text.
//   - THE DRAFT IS CLEARED by Save, by Don't save, by Delete it, and by deleting the document. If this phone's storage is full the person is told once per document opened to tap Save.
//   - ALSO FIXED (found in the same save path): saving a spreadsheet turned every formula into its number. A cell that is not being edited shows the formula's RESULT, and Save copied what the cells showed back into the sheet, so =SUM(A1:A2) was stored as 5 the first time the sheet was saved. Save now skips cells that show a result; the sheet itself (which already holds the formula) is what is saved. Sheets saved before this version keep the numbers they were saved with: the formulas in them cannot be recovered.
//   - NEW (index.html): _beOpen, _beSnapshot, _beSetState, _beMarkDirty, _beHasUnsaved, _beSlot, _beDraftKey, _beDraftClear, _beDraftWrite, _beNormGrid, _beDraftLoad, _beOfferDraft, _beRestoreDraft, _beDlg, _beDlgOpen, _beDlgClose, _beDlgPick, _beDlgBack, _beAskLeave, _beReallyClose; CSS .be-title-wrap, .be-save-state, .be-dlg. CHANGED: closeBookEditor (asks; closeBookEditor(true) closes without asking), saveBookFromEditor (returns true or false, skips cells showing a result, clears the draft, moves the baseline), newBookEditor and openBookEditor (offer the draft), _openEditorScreen (baseline, edit hook, no title focus under the question), the edit paths (beCmd, beHeading, beInsertTable, beInsertSheetTable, beAddRow, beAddCol, _beGridCell, _beFormulaBarInput, the title box), deleteBook (clears the draft), the editor header and screen markup, the in-app guide Books paragraph (one sentence).
//   - NOT CHANGED: the fields saved in DATA.books, Download, Print PDF, the Books list, who may create, edit or delete, the audit log, the edit window, the Back handler itself (it still calls closeBookEditor() with no argument), gate.js, sales.js, shifts.js, returns.js, pos.html, database_rules.json. No beforeunload prompt on purpose: an update reload would run into it, and the draft covers that case.
//   - TESTS: test_books1.js (140 checks, the real Books section cut out of index.html and run against a small fake page): the header in every state; the question and each of its three answers (and Back, read-only, a save refused after the question, a hostile document name shown as text); the draft (one write per typing pause, at once on hide and unload, removed when typed back, cleared by Save, Don't save, Delete it and deleting, nothing written once the editor is closed, other login or depot not offered, damaged drafts ignored, a newer saved version flagged, storage full); a new document of each kind; a spreadsheet (formula kept by Save, restored grid, + Row, + Col, formula bar); and the version and changelog lines in index.html and sw.js.
//   - NOT CHECKED: opened in a browser (the line under the title and the question on a phone, the real Android Back button, a real reload or kill with a draft), and a second phone saving the same document.
//   - KNOWN LIMITS: (1) 'Saved' means handed to the app's normal save (updateData). If this phone's storage is full that save still fails quietly, as before; step 3 adds the size warning. (2) A draft is offered when the same document, or a new one of the same kind, is opened. The Books list does not show drafts yet (step 5). (3) There is one draft per document, and one for a new Word document and one for a new spreadsheet: opening a new Word document offers the earlier one, and Delete it throws it away. (4) A restored Word draft goes back into the page the way a saved document does (as HTML); cleaning that HTML is step 2. (5) Found and NOT changed here: saving an existing document overwrites its createdAt with an empty value (the update merges createdAt: undefined over the old one); this belongs with step 4 (records and the edit window).
//   - STILL TO DO: Books steps 2 to 16 of the plan (2 clean the saved HTML, 3 size, 4 permissions and records, then the list, templates, editor, spreadsheet, formats, sharing and release steps).
//   - Ships on top of v0.3.187 (pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.187 (2026-11-28) — Login link: Manager and Cashier logins that have no staff profile are listed in the Staff list, and \"Create profile\" makes the full profile and links the login (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - WHY: a Manager or Cashier login made before staff profiles carried logins (before v0.3.178) exists only in the users list, so the Staff list (which shows staff profiles) never showed that person. Settings > User Accounts could Link such a login, but only to a profile that already existed, so the Admin had to make a separate profile first and match it up.
//   - THE LIST (Staff tab, Admin only): a box above the people list, \"Logins that are not on the staff list yet\", with one row per Manager or Cashier login that has no profile (the login name, a \"No profile\" chip, \"Manager login\" or \"Cashier login\"). A login counts as without a profile when it has no link OR its link points at a profile that has since been deleted. The box follows the search box, is hidden by a role filter (these logins have no job role), is not shown to a Manager login, and is not counted in the \"N people\" line. When there are no staff at all but a login is waiting, the box shows instead of the \"No staff added yet\" card.
//   - CREATE PROFILE: tapping a row opens the SAME form as Register staff (photo, phone, date of birth, ID / NRC, job roles, contract, reports to, date joined, pay type and salary, NAPSA / NHIMA / PAYE, emergency contact, notes), with the job role whose Login type matches the login ticked first (MANAGER or CASHIER, else any role with that Login type; nothing ticked, with a line saying so, when no role has it). Saving asks for the Admin password, then makes the profile AND sets linkedStaffId on the login in ONE write. From then on the person is an ordinary row: full profile pop-up, Edit details, the status menu, Reports to, pay, and a login that is stopped while the profile is Suspended, Resigned or Terminated.
//   - CHECKED AGAIN AFTER THE PASSWORD BOX (a sync may have changed things): the login still exists, is still a Manager or Cashier login, still has no profile; the staff cap is not reached; the person chosen under Reports to is still on the list. Anything else: one toast ending \"Nothing was changed.\" (a cap that is reached shows the usual cap pop-up).
//   - WHAT THE LOGIN KEEPS: its role, password, email and username are untouched; the only change is the link. If the job role ticked gives a DIFFERENT login level than the login has, the toast says so (\"Their job roles give a Staff login; this login stays Manager.\") and changes nothing; the profile menu's Sign-in > Change login role (v0.3.185) is still the only way a role changes.
//   - AUDIT: UPDATE User, \"mgr1 · Profile created and linked to staff ID id101 (JANE BANDA)\". Nothing is written to the cloud directly: the profile and the link travel with the next sync.
//   - NEW (index.html): loginsWithoutProfile, _loginJobRole, openCreateProfileForLogin, saveStaffForLogin, _finishCreateProfileForLogin, and three helpers cut out of saveStaff so both forms use one set of checks: _sfCheckForm, _sfPayload, _sfReadPhoto. CHANGED: renderStaffList (the box, and not-empty while a login waits), filterStaffRows (login rows follow the search but are not counted as people), _staffFormHtml (an optional roles list to tick first; Register staff passes none, so it still ticks the first role), saveStaff (now calls the three helpers: same checks, same messages, same profile), the in-app guide step \"Create logins for your team\" (one sentence).
//   - NOT CHANGED: Settings > User Accounts (Link, Change, Unlink, Reset and remove behave as in v0.3.186), Add user, Change login role, any role, any login's password or other fields, Admin and Staff logins, the till and pos.html, sign-in and the sign-in block, the visibility, pay and view-only helpers, gate.js, sales.js, shifts.js, returns.js, database_rules.json.
//   - TESTS: test_login6.js (51 checks, the real functions cut out of index.html and run against a small fake page): which logins are without a profile (Manager either word, Cashier, a dead link; not Staff, Admin or a linked login); the job role ticked first (incl. the Play build); the form carries every profile field; the list (box, order, escaping of a hostile login name, Admin only, role filter, no-staff case, search); the live search; opening the form (gone / not Manager or Cashier / already linked / read-only / cap); saving (nothing written before the password, then profile + link together, only the link added to the login, other logins untouched, each invalid field, photo, salary, reports to); the four things that can change while the password box is open; and REGISTER STAFF UNCHANGED (the previous saveStaff and the new one run on the same 9 inputs and give the same profile, messages, closes and login tick). The suite was also run against 8 deliberate breakages of the new code and failed on every one. Syntax-checked: every inline script block of index.html, and sw.js.
//   - NOT CHECKED: opened in a browser (the box and rows on a phone, the form in the pop-up), a real Admin password box, and a real second phone syncing the new profile and link.
//   - KNOWN LIMITS: (1) the new profile counts toward the plan's staff cap like any profile, so a depot that is at its cap gets the cap pop-up instead of the form. (2) A person who is signed in keeps the link their session started with until they sign in again (as in v0.3.186), so a record they enter in between is not yet stamped with the new profile. (3) The row in Settings > User Accounts still offers only Link, not Create profile: the Staff list is where this starts. (4) Admin logins are never listed (they are not linked to a profile), and Staff logins are not either (they are always made with a profile).
//   - STILL TO DO: unchanged from v0.3.186: step 6 (sign-in block check for Manager and Cashier), 7 (profile id on till records), 8 (database rules), 9 (tests), then the release tests.
//   - Ships on top of v0.3.186 (pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.186 (2026-11-28) — Login link step 5: Link, Change and Unlink an existing Manager or Cashier login, in Settings > User Accounts (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - WHY: Manager and Cashier logins made before staff profiles carried logins have no profile behind them. They keep working as they do today until the Admin links them.
//   - THE LIST (Settings > User Accounts): under each login's role badge there is now one line. A Manager or Cashier login says \"Not linked to a staff profile\" with 🔗 Link, or \"Linked to NAME\" with 🔗 Change and Unlink. A Staff login shows the same line without buttons (it is made with a profile, so it is not changed here). An Admin login shows nothing (it is never linked). A link to a profile that has since been removed says so and can be changed or unlinked. Reset and the remove button are as before. The rows now come from one function (_userRowHtml); the markup of the existing parts is unchanged.
//   - LINK / CHANGE: a small form lists the ACTIVE staff profiles that have NO login yet (by name, with their job roles); the current profile of a Change is not offered again. Under the pick it says what the person's job roles give and what this login is, and that LINKING DOES NOT CHANGE THE ROLE (step 4's Change login role is the only way a role changes, so the form points there when the two differ). It also says what a link does: the login cannot be used while the profile is Suspended, Resigned or Terminated, and the records it enters name this person. Link or Change asks for the Admin password.
//   - UNLINK: a question naming the login and the person (the login keeps working with the same role; it will no longer be stopped when the profile is Suspended, Resigned or Terminated; records it enters from now on will not name this person; it can be linked again), then the Admin password. The linkedStaffId key is removed, so the record has the same shape as a login that was never linked.
//   - CHECKED AGAIN AFTER THE PASSWORD BOX (a sync may have changed things): the login still exists and is still a Manager or Cashier login; it still has the link the Admin was shown (a link made elsewhere meanwhile is kept, nothing is overwritten); and for Link or Change the profile is still there, still active and still has no login. Anything else: one toast ending \"Nothing was changed.\" A profile can still have only one login, so a profile that already has one cannot be chosen even by hand.
//   - AUDIT: UPDATE User, \"mgr1 · Linked to staff ID s2 (ALICE MWALE)\", \"mgr2 · Link changed from staff ID s6 to staff ID s1 (JOHN BANDA)\" or \"mgr2 · Unlinked from staff ID s6 (LINKED MGR)\". Nothing is written to the cloud directly: the link travels with the users list at the next sync.
//   - WHAT A LINK DOES, using helpers that already existed: staffStatusBlock (step 8 of the hierarchy work) now covers this login at sign-in, at stay-signed-in restore and at the next sync; enteredByStaff() names the person on older records that carry no stamp, and new records are stamped (enteredByStaffId); a job-role edit on that profile can now offer the role change (step 4). Unlink reverses all three for unstamped records; a record already stamped keeps its person.
//   - NEW (index.html): _LINKABLE_ROLES, loginLinkable, loginLinkableProblem, loginLinkProblem, _userLinkHtml, _userRowHtml, _llInfoHtml, _onLlWhoChange, openLinkLogin, _confirmLinkLogin, _finishLinkLogin, unlinkLogin, _confirmUnlinkLogin, _finishUnlinkLogin. CHANGED: the User Accounts list in _renderAdminSettings (one line: it calls _userRowHtml), the in-app guide step \"Create logins for your team\" (one line).
//   - NOT CHANGED: any role, any login's password or other fields, Admin handling, Staff logins, Add user (step 3), Change login role (step 4), the sign-out at sync, the till and pos.html, sign-in and the sign-in block, the visibility, pay and view-only helpers, gate.js, sales.js, shifts.js, returns.js, database_rules.json.
//   - TESTS: test_login5.js (107 checks, the real functions cut out of index.html and run): who is linkable (Manager either word, Cashier; not Staff, Admin, odd roles); the rows (Manager and Cashier linked and unlinked, the old word manager, Staff, Admin, a removed profile, markup escaped, Reset and remove unchanged, the settings page uses _userRowHtml); the form (not Admin, unknown, Admin and Staff logins refused, the options and their order, no suspended profile or profile with a login, the Change form, the empty state, the role line under the pick); Link (every refusal before the password box, the stale cases done the way they really happen, the password box naming both, the result, audit, no other login touched, nothing in the cloud, used up after one tap, a Cashier linked to a Staff-level profile keeps its role); seven things changing while the password box is open; Change (audit names both, the old profile is free and offered again, the same profile refused); Unlink (every refusal, the question, the key removed, audit, used up, four things changing meanwhile); and the effects with the real helpers (a suspension blocks a linked login, Unlink and an unlinked login keep working, older records follow the link, stamped records keep their person, step 4's question appears for a linked login and stops after Unlink); the rest of index.html and sw.js byte-identical to v0.3.185.
//   - NOT CHECKED: opened in a browser (the row line and buttons on a phone, the forms), a real Admin password box, and a real second phone syncing a link.
//   - KNOWN LIMITS: (1) a person who is signed in keeps the link their session started with until they sign in again, so a record they enter in between is stamped (or not) by the old link; a suspension is still caught at the next sync because that check reads the record. (2) The profile's own menu has no \"Link existing login\": linking starts from User Accounts, as planned. (3) A Staff login that somehow has no profile cannot be linked here; Staff logins were always made with one.
//   - STILL TO DO: step 6 (sign-in block check for Manager and Cashier), 7 (profile id on till records), 8 (database rules), 9 (tests), then the release tests.
//   - Ships on top of v0.3.185 (pos.html, gate.js, sales.js, shifts.js, returns.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.185 (2026-11-28) — Login link step 4: changing a login's role, the sign-out at the next sync, and the till's re-check (index.html + pos.html + sw.js; no new file; NO new field, NO database RULES change)
//   - WHY: a login's role is set when it is made (step 3). After that it changes only when the Admin says so, and the person finds out the next time their phone syncs. Editing a job role's Login type (Staff Roles & Rates) still changes no login.
//   - (a) THE QUESTION AFTER EDIT DETAILS: saving a profile whose job roles change its Login type (Manager over Cashier over Staff, step 3's rule) saves the profile first, as before, then asks \"Sign-in role changes from Staff to Manager. Apply?\" (Not now / Apply). It is asked only when the roles really change the level (a name-only edit, or roles that give the same level, ask nothing), the person has a login, the login is not an Admin login, and the login is not already at the new level. Not now leaves the login as it is. Apply asks for the Admin password.
//   - (b) CHANGE LOGIN ROLE: the profile's menu, Sign-in group, gets Change login role (shown only for a login that exists and is not Admin; it says what the role is now). A small form: Login, New role (Staff, Manager or Cashier; no Cashier in the Play build; Admin is never offered), and what the person's job roles give. Choosing the role the login already has is refused with one line. Any of the three may be chosen whatever the job roles give. Apply asks for the Admin password.
//   - BOTH END IN ONE FUNCTION (changeLoginRole, then _finishChangeLoginRole after the password box): it checks AGAIN with the data as it is now: the login still exists, is not Admin, still has the role the Admin was shown, the new role is allowed; and, for (a), the profile is still linked to that login and its job roles still give that level. Anything else: one toast, nothing changed. Then the role is set, one audit entry is written (UPDATE User: bob · Role: STAFF → MANAGER) and a toast says the person is asked to sign in again at their phone's next sync. The password, uid, email, link and every other login are untouched.
//   - NOTHING CHANGES IN THE CLOUD: depots/<id>/authorizedUids holds only 'admin' or 'staff', and Staff, Manager and Cashier are all 'staff' there. The role reaches the other phones through the ordinary sync of the users list.
//   - SIGN-OUT AT THE NEXT SYNC (index.html): _roleChangeEnforce runs beside _staffStatusEnforce at the end of _fbAdopt (every pull and every sync goes through it). If this signed-in session's role (USER.role) is not the role in its record now, it is the ordinary sign-out (_doLogoutNow, the sign-in screen) with the one line \"Your role changed to Manager. Sign in again.\" Nothing is deleted or reverted: unsent work, including till work, stays on that phone and is sent at the next sign-in. Only the four known roles count (manager = data_entry); a missing record, a missing or odd role never signs anyone out.
//   - THE TILL (pos.html): the main app now hands the till the role the session started with (r, beside the username and time) at all three places it opens the till (openTill, cashierOpenTill and the cashier's start-up). The till's boot compares it with the login's record: a different role stops the till with the card \"Your role changed. Your role changed to Staff. Sign in again.\" (Back to app), ends the till session AND the stay-signed-in token (the on/off choice and days are kept) so \"sign in again\" is true, and starts nothing. It sits after the suspension check and before the till starts. A session with no r (the stay-signed-in way in) is not compared: the till just reads the record, which already has the new role. The till keeps r when it refreshes its session.
//   - NEW (index.html): _roleKey, _roleWord, loginRoleChangeFor, loginRoleBlock, _roleChangeEnforce, changeLoginRole, _finishChangeLoginRole, openLoginRoleChangePrompt, _applyLoginRolePrompt, openChangeLoginRole, _confirmChangeLoginRole, _posSessionJson. CHANGED: saveEditStaffDetails (asks the question after saving), openStaffActions (one row), _fbAdopt (one line), the three till handoffs, the in-app guide step \"Create logins for your team\" (one line). NEW (pos.html): HANDOFF_ROLE, _roleKey, _roleWord, loginRoleBlock; CHANGED: sessionUser, boot (one line), the session refresh in boot.
//   - NOT CHANGED: step 3's Add user, any other login, Admin handling, what each role sees and can do, the Login type helpers and Staff Roles & Rates (a Login type edit still changes no login), Add staff and its tick, sign-in and the sign-in block, the visibility, pay and view-only helpers, the rest of the till, gate.js, sales.js, shifts.js, returns.js, database_rules.json. A Manager PIN stays on the login's record when the role changes; it only works while the role is Admin or Manager (gate.js PIN_ROLES), so a demoted person cannot approve anything, and a person made Manager again has the PIN they had.
//   - TESTS: test_login4.js (127 checks, the real functions cut out of index.html and pos.html and run): role words and the sign-out rule (every pair, manager = data_entry, odd and missing data); loginRoleChangeFor (Loader to Guard, Guard to Loader, Cashier, highest wins, name-only, same level, already at the level, no login, Admin login, old word manager, odd data, the Play build); Edit details (saved first, the exact question, login untouched, no password box or audit yet, markup escaped, bad form, not Admin); Apply (password box naming the login, role set, audit line, every other field and login untouched, nothing in the cloud, used up after one Apply, Not now); five things changing while the password box is open (login role changed, job roles changed, login removed, login became Admin, login linked to someone else) and the unchanged case; the menu (rows for Staff, Manager, Cashier, no login, Admin login, old word manager, only an Admin); the Change login role form (options, selection, no Admin, Play build, refusals, a tampered admin or cashier value, applied with audit, used up, changed meanwhile); the sign-out (changed, unchanged, signed in again, record missing, Admin, odd role, a failure swallowed, nobody signed in, the whole path from one phone to another); the _fbAdopt hook and the three handoffs; the till's real boot (the same role carries on, a changed role stops with the card and ends both sessions, no handoff role, manager = data_entry, unknown roles, suspension still first, an expired handoff); the rest of index.html, pos.html and sw.js byte-identical to v0.3.184 (sw.js: only the header and the CACHE line differ).
//   - NOT CHECKED: opened in a browser (the question, the form on a phone), a real Admin password box, a real second phone syncing the change, and a real cashier phone with the till open. Syntax-checked: every inline script block of index.html and pos.html, and sw.js.
//   - KNOWN LIMITS: (1) a person keeps the old role on their phone until it next syncs, as with a suspension. (2) A Till page that is ALREADY OPEN is re-checked only when it is opened again: the till never pulls staff data, and a cashier's phone has no main app running behind the till to receive the sync (the same limit as step 8 of the hierarchy work). (3) Something I found and did not change: the till's start-up has no role check of its own, so a Staff login that has a stay-signed-in token could open the till page directly; the role stamp only catches a role that changed after the main app handed the session over. Say if you want a till role gate (Admin, Manager, Cashier only).
//   - STILL TO DO: step 5 (link, change or unlink an existing login), 6 (sign-in block check for Manager and Cashier), 7 (profile id on till records), 8 (database rules), 9 (tests), then the release tests.
//   - Ships on top of v0.3.184 (gate.js, sales.js, shifts.js, returns.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.184 (2026-11-28) — Payments tab: each person's list follows the All time / Range / Pay date choice, so it is no longer endless (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - RANGE lists only entries dated inside the range. PAY DATE lists that day's payments (and loan / tax lines) and the work entries those payments settled. A person with nothing in the selection is left out; "Showing N of M entries" says what is hidden.
//   - The running Earned / Paid / Unpaid columns are still worked out over every entry, so each row's figures stay true. The Unpaid balance box and More figures stay all time.
//   - "Select all paid" and the payment ticks now only touch the rows on screen, and changing the choice clears any ticks, so no payment can be ticked out of sight.
// Previous version: v0.3.183 (2026-11-28) — Staff payslip: a month, a date range, or a pay date (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - Generate Payslip asks "A month / A date range / A pay date". MONTH is unchanged. RANGE: the same payslip over From to To (work, payments and loan instalments inside it; salary prorated month by month; NAPSA/NHIMA/PAYE from the payroll runs locked inside the range).
//   - PAY DATE (pick one of the dates this person was paid): the payment(s) of that day, the work they settled by role and sub role (same oldest-first allocation as the Payments tab), and what is still owed after them. Salaried staff get the payment and its total only.
//   - Not changed: the payroll-run payslip (a locked run already is a period, and shows its own pay date).
// Previous version: v0.3.182 (2026-11-28) — Payroll-run payslip (PDF and WhatsApp text): work earnings by role and sub role (index.html + sw.js; no new file; ONE NEW OPTIONAL FIELD on a payroll run row, NO database RULES change)
//   - NEW FIELD: payrollRuns[].rows[].tasks = [{role,task,n,earn,qty}] (qty is text, e.g. "60 bags"). Written when a run is locked, from the same logs as `earnings`, so the rows add up to it. The depot data node has no per-field validation in database_rules.json, so nothing to publish.
//   - The run payslip shows a subtotal row per role and one row per sub role under it, then the Work earnings line. The WhatsApp text gets the same lines.
//   - RUNS LOCKED BEFORE THIS VERSION have no `tasks`: their payslip keeps the single Work earnings line (a locked run is a snapshot, so it is not rebuilt from today's logs).
// Previous version: v0.3.181 (2026-11-28) — Payslip: the Earnings section lists wages by role and sub role (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - Each role gets a subtotal row (sessions, amount), with one row per sub role (the task on the log: sessions, quantity per unit, amount) under it, then the Gross Wages line as before. Built from the same logs as Gross, so the rows add up to it.
//   - Salaried staff keep the single salary line. Deductions, net pay and the rest of the payslip are unchanged.
// Previous version: v0.3.180 (2026-11-28) — Payments: the Export / print on the Payments tab now follows the Payment Summary by Role card (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - Prints the summary as the card shows it (roles with their sub roles, a Total row; All time, Range or Pay date), then the payments behind the same selection. Approved payments only, as in the summary.
//   - Before, Export printed the payments list filtered by the Staff period (which has no control on this tab). It now follows the card's selection instead.
// Previous version: v0.3.179 (2026-11-28) — Payments: "Payment Summary by Role" now lists the sub roles under each role and can be set to All time, a date Range, or one Pay date (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - Each role row is followed by one row per sub role (the task on the work log), and a Total row closes the table. Staff counts are people with work in that role / sub role.
//   - ALL TIME: the same figures as before (Paid ahead of any work is kept in the role's own "Paid ahead" row). RANGE: work done between the two dates and how much of it is paid now. PAY DATE: pick a date a payment was made on; shows what that day's payments settled, by role and sub role.
//   - Paid per sub role uses the same oldest-first allocation as the Work Logs Paid / Partial / Unpaid badges (_payAllocCore). Salaried staff show under their role as "Salary" in All time only.
//   - Display only: nothing is saved. New state is PERIOD.paysum and DATE_RANGE.paysum (both already in the render cache key).
// Previous version: v0.3.178 (2026-11-28) — Login link step 3: Settings > Add user gives an EXISTING staff profile a login, and the role comes from the job role's Login type (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - WHY: the Staff tab's Add staff is now the one place that makes a staff profile (Reports to and the staff cap are checked there once). Settings > Add user used to make a profile at the same time as a Staff login; that block is gone. The login's sign-in role is no longer typed: it is read from the Login type of the person's job role (step 1).
//   - THE FORM (Settings > User Accounts > + Add User): Username and Email as before. NEW "Login for" pick-list: the ACTIVE staff profiles that have NO login yet (by name, each with its job roles), then "Admin (not linked to a staff profile)" last. Nothing is pre-selected, so an Admin login is never made by accident. NEW read-only "Role" line under it: the level (STAFF / MANAGER / CASHIER / ADMIN), a one-line description of it, and where it comes from. When the person holds several job roles with different Login types the line lists them ("Loader (Staff), Guard (Manager)") and says the highest level is used. When no profile is waiting for a login the list shows only the placeholder and Admin, with a note pointing to Add staff and its \"Create a login for this person after saving\" tick.
//   - THE RULE (one place, loginTargetFor in index.html): a login's role is the HIGHEST Login type among the person's job roles: Manager over Cashier over Staff (staffLoginType). A job role with no Login type, an unknown one (including admin, constructor, __proto__, numbers), or one no longer in the roles list counts as Staff; a person with no roles counts as Staff; the Play build counts a stored Cashier as Staff. A Login type can never give Admin. The Admin option is the only way to make an Admin login, it is never linked to a profile, and a second or third Admin login is still allowed.
//   - ONE LOGIN PER PROFILE: a profile that already has a login (any login whose linkedStaffId is that profile, compared as text), one that is not active (suspended, resigned, terminated, expelled), or one that is no longer in the list is refused, with a plain one-line reason that names the existing login. Create login from a profile's Sign-in menu, and the Add staff tick, open the SAME form locked to that profile (title "Create login — NAME", username suggested from the name, no Admin option) and now give the level from the profile's job role: this closes the step 2 limit (a person whose role says Manager or Cashier no longer gets a Staff login from the tick).
//   - THE PAGE CANNOT PICK THE ROLE: there is no role field any more. _confirmAddUser asks loginTargetFor for the role (from the profile the form was opened for, or the pick-list), and _finishAddUser asks it AGAIN after the Admin password box, BEFORE the username is claimed or any sign-in account is made in the cloud. A profile that got a login, went inactive or was removed meanwhile is refused; a role that changed meanwhile (the person's job role or its Login type was edited, or a sync arrived) opens the form again showing the new role instead of saving the old one ("The role for this person changed to Staff while you were confirming..."). A refusal leaves nothing behind: no username claimed, no Firebase account, no user, no audit entry. The form comes back with the username, email and pick put back (never the passwords).
//   - REMOVED (index.html): the new-profile block of Add user (the "Staff profile" mode pick-list, au-pname, au-prole, au-preports and their restore in _auBack), newProf in _confirmAddUser and _finishAddUser, _onAuProfModeChange, _onAddUserRoleChange, the Role pick-list (au-role), au-linked-staff. NEW: AU_ADMIN, staffLoginType, staffLoginOf, staffLoginProblem, loginProfiles, loginTargetFor, _auRoleInfoHtml, _onAuWhoChange. CHANGED: addUser (returns true when the form opened, false when it was refused), _confirmAddUser, _auBack, _finishAddUser (now username, role, pass, linkedStaffId), the in-app guide step "Create logins for your team" (three lines: Login for, the role comes from the job role, Admin).
//   - NOT CHANGED: any existing login (an existing Manager or Cashier login stays unlinked until step 5; a Login type edit still never changes a login that already exists, step 4 handles role changes), the Login type helpers and Staff Roles & Rates, Add staff and its tick, Edit details, removeUser, the cloud steps inside _finishAddUser (username check, claim, isolated Firebase sign-up, authorizedUids grant: unchanged except that they now carry the derived role), sign-in and the sign-in block, the visibility, pay and view-only helpers, the till, pos.html, the other scripts, the database rules. Checked by test_login3.js: everything outside the Add user block, this version line, one comment line and the guide step is byte-identical to v0.3.177.
//   - TESTS: test_login3.js (173 checks, the real functions cut out of index.html and run): the highest-wins rule (every combination of Staff, Manager and Cashier, order of roles, a removed role, junk Login types, no roles, old records with only s.role, the Play build); who may be given a login (active, no status, suspended, resigned, terminated, expelled, already linked, missing, numeric ids); loginTargetFor for Staff, Manager, Cashier, a two-role person, Admin, nobody, unknown and __proto__ ids; the Settings form (nothing of the old new-profile block left, the pick-list contents and order, the empty state, not Admin, plan without extra users); the form from a profile (title, locked pick, suggested username, refusals for a profile with a login, inactive or missing); the Role line (every level, two roles, Admin, nothing picked, markup in a role name escaped); every check before the password box in order; Staff, Manager, Cashier, two-role and Admin logins saved with the right role, link and audit line and no staff profile made; a role typed into the page is ignored and the opened-for profile beats the pick-list; one login per profile and several Admins; five things changing while the password box is open (login made meanwhile, Login type changed, profile went inactive, profile removed, Admin unaffected) with no cloud call and the form back with the reason; the cloud path with the Manager role carried to the authorizedUids grant, offline, username taken, lost race; the sw.js version strings match index.html; the whole-file identical check.
//   - NOT CHECKED: opened in a browser (the real form, the pick-list on a phone), a real Admin password box, real Firebase sign-up and a real second device syncing a role change. Syntax-checked (every inline script block of index.html, and sw.js).
//   - KNOWN LIMIT: the "already has a login" check runs just before the cloud calls (as the username check does). Two Admin phones giving the SAME profile a login within the same few seconds are not caught; each phone's own list is checked at the moment it saves.
//   - STILL TO DO: step 4 (role change for a person), 5 (link an existing login), 6 (sign-in block check for Manager and Cashier), 7 (profile id on till records), 8 (database rules), 9 (tests), then the release tests.
//   - Ships on top of v0.3.177 (pos.html, sales.js, shifts.js, returns.js, gate.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.177 (2026-11-28) — Login link step 2: "Create a login for this person after saving" on Register staff (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - WHAT: the Register staff pop-up (Staff tab > Register) has a new "Sign-in" section at the bottom with ONE tick, "Create a login for this person after saving" (unticked by default: most staff never sign in). Tick it and press Register: the profile is saved first, then the login form (addUser) opens for that new profile, headed "Create login — NAME" with the username suggested from the name. Cancelling the login form leaves the profile saved; the profile's own menu (Sign-in > Create login) does it later, as before.
//   - WHO SEES THE TICK: only an Admin on a plan that allows more than one user (hasFeature('staff_multi_user')), the same two things addUser itself asks for. A Manager registering staff, or an Admin on a plan without extra users, gets the pop-up exactly as in v0.3.176 (no section at all). The Edit details pop-up is not touched (the section is added in openStaffForm, not in the shared form builder _staffFormHtml, which is byte-identical).
//   - HOW (index.html): new _sfxLoginTickHtml() (the section), openStaffForm() adds it between the fields and the buttons; saveStaff() reads the tick right after the validations, while the pop-up is still open (a photo is read AFTER that, when the pop-up may be gone), and calls addUser(payload.id) after updateData and closeModal. Nothing is saved or opened when a check fails (no name, no role, no date, salary, Reports to, read-only, staff cap, blocked login), exactly as before. The profile saved is field for field the same as in v0.3.176.
//   - KNOWN LIMIT (until step 3): addUser still locks a login made from a profile to the Staff level. The Login type set on the person's job role (step 1) is NOT read yet, so a person whose role says Manager or Cashier gets a Staff login from this tick until step 3 makes Add user take the level from the profile's role. Say if you want this step held back until step 3 is shipped with it.
//   - NOT CHANGED: Add user and its checks (addUser, _confirmAddUser, _finishAddUser), Edit details, the visibility, pay and view-only helpers, sign-in, the till, pos.html, the other scripts, the database rules.
//   - TESTS: test_login2.js (30 checks, the real openStaffForm, saveStaff and _sfxLoginTickHtml cut out of index.html and run): who sees the section (Admin yes; Manager, no-multi-user plan, no); the section's labels; its place in the form; save with the tick (order updateData, closeModal, addUser; addUser gets the NEW id and the profile is already in the list; the profile's fields are unchanged); save without it; every failed check with the tick ticked (nothing saved, no login form); the photo path (read before the pop-up is gone; photo too large; photo unreadable; no tick). test_login1.js (step 1, 73 checks) still passes. Two deliberate breaks were tried on a copy (the tick read after the pop-up is gone; the addUser call removed) and the tests caught both.
//   - NOT CHECKED: opened in a browser (the real pop-up opening the next pop-up in the same tap), a real Admin sign-in. Syntax-checked (every inline script block of index.html, and sw.js).
//   - STILL TO DO: step 3 (Add user: existing profiles only, level from the profile's job role), 4 (role change for a person), 5 (link an existing login), 6 (sign-in block check for Manager and Cashier), 7 (profile id on till records), 8 (database rules), 9 (tests), then the release tests.
//   - Ships on top of v0.3.176 (pos.html, sales.js, shifts.js, returns.js, gate.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.176 (2026-11-28) — Login link step 1: a Login type on every job role (index.html + sw.js; no new file; ONE new field on a job role, NO database RULES change)
//   - WHY: Manager and Cashier logins are to be linked to a staff profile like Staff logins. The plan: the Staff tab's Add staff is the one place that makes a profile (Manager and Cashier included); Settings > Add user only gives an existing profile a login, and the login's level comes from the profile's job role. Job roles are free-text names and a person can hold several, so the level cannot be read from the name: each job role now carries its own Login type. THIS STEP ONLY ADDS THE FIELD AND THE PLACE TO SET IT. Nothing reads it yet (step 3, Add user, will).
//   - THE FIELD: role.loginType in DATA.staffRoles = 'staff' | 'data_entry' (shown as Manager) | 'cashier' (the login role codes themselves). Missing, empty or unknown = 'staff' (roleLoginType()), so every job role made before this version counts as Staff and nothing changes for it. The Play build does not offer Cashier (the Add user form hides it there too) and counts a stored 'cashier' as Staff there. Admin is not a Login type: a job role can never make an Admin login.
//   - WHERE (Settings > Staff Roles & Rates, Admin only like the rest of that tab): every role card has a Login type pick-list under the role name; the Add New Role form has one beside the name (default Staff). The tab's description line says what it is for and that it does not change logins that already exist.
//   - CHANGING ONE: asks for the Admin password (it decides the level of future logins), then saves the role's new loginType and writes an audit entry (UPDATE, Role, "NAME · Login type: Staff → Manager"). A cancelled password box leaves the pick-list showing what is saved. The role is found by NAME when the change is saved (names are unique, addRole refuses a second one), not by its place in the list, because a sync can move the list while the password box is open.
//   - NEW FUNCTIONS (index.html, all next to renderRolesEditor): LOGIN_TYPES, loginTypeOptions, _loginTypeAllowed, loginTypeLabel, roleLoginType, _loginTypeOptsHtml, setRoleLoginType. CHANGED: renderRolesEditor (the pick-list row), addRole (stores the picked loginType), renderRolesRatesTab (description line and the pick-list in the add form).
//   - NOT CHANGED: any existing login (a Login type edit never touches a login that already exists; step 4 will handle a role change for a person), Settings > Add user, the Staff tab, the till and pos.html, sign-in, the visibility, pay and view-only helpers, pay rates and tasks (role cards are cloned whole by every task edit, backup, restore and sync, so the new field survives them; the cloud merge keeps unknown role fields as it keeps every other field of data), the database rules (the staff roles live inside data, which the rules do not look into).
//   - TESTS: test_login1.js (the real functions cut out of index.html and run): the helpers for staff, data_entry, cashier, missing, empty, junk and constructor/__proto__ values, in the normal build and the Play build; renderRolesEditor for a role with no field, each of the three values and the Play build (right option selected, Cashier absent in Play); addRole with each pick, an invalid pick and a duplicate name; setRoleLoginType for a change, the same value, a bad value, a missing role, a non-Admin, a cancelled password box and a list that moved while the box was open; the audit line; the other fields of a role (id, name, tasks) unchanged by a Login type edit.
//   - NOT CHECKED: opened in a browser, a real password box, a real second device syncing a role. Syntax-checked (every inline script block of index.html, and sw.js).
//   - STILL TO DO: step 2 (Add staff: "Create login after saving"), 3 (Add user: existing profiles only, level from the profile), 4 (role change for a person), 5 (link an existing login), 6 (sign-in block check for Manager and Cashier), 7 (profile id on till records), 8 (database rules), 9 (tests), then the release tests.
//   - Ships on top of v0.3.175 (pos.html, sales.js, shifts.js, returns.js, gate.js, database_rules.json, manifest.json and the icons as there: none of them is changed in this version).
// Previous version: v0.3.175 (2026-11-28) — Hierarchy step 8: a suspended, resigned or terminated person cannot sign in (index.html + pos.html + sw.js; no new file; NO new field, NO database RULES change)
//   - THE RULE: a login that belongs to a staff profile (linkedStaffId) cannot be used while that profile is Suspended, Resigned or Terminated (the old word "expelled" counts as Terminated). Reinstate sets the profile back to active, so the same login works again at the next sign-in: nothing is stored about the block, the status is read live from the staff list every time. One function holds the rule: staffStatusBlock(login) in index.html returns '' (allowed) or one plain line saying why; pos.html carries a copy of it (the till page does not load index.html; it belongs in gate.js, which was not part of this change).
//   - NEVER BLOCKED: an Admin login (so a status change can never lock the owner out of their own depot, and an Admin is who reinstates), a login with no linked profile (Manager, Cashier, or a Staff login linked to nobody: there is no status to read), a linked profile that is not in the staff list, and any status word other than the four above. Only a login LINKED to a profile can be affected, and Settings only ever links Staff logins, so in practice this is Staff logins.
//   - WHERE IT IS CHECKED: (1) password sign-in: after the password and the depot are confirmed, before anything is provisioned or the session starts; (2) fingerprint sign-in; (3) the "stay signed in" restore at start-up: the person is not restored, the token is ended (so reinstating means signing in again), and the sign-in screen says why; (4) the Till page (pos.html) at start-up: it shows "Sign-in not available" and ends that till session; (5) WHILE SIGNED IN: after every merge of data from another device (end of _fbAdopt, which every pull and every sync goes through), the login is signed out the ordinary way (_doLogoutNow: ends the stay-signed-in token, the till handoff and other tabs) and the sign-in screen says why. So a suspension made on the Admin's phone reaches a signed-in Staff login at that phone's next sync (the app pulls every minute while online).
//   - WORDING: "Your staff profile is suspended, so you cannot sign in right now. Ask your Admin." (or "marked as resigned / marked as terminated, so you can no longer sign in"). The reason the Admin typed when changing the status is never shown there. A wrong password still gets the ordinary wrong-password message, so the status is not revealed without the password, and a correct password on a blocked login is not counted as a failed attempt.
//   - WHAT A BLOCK DOES AND DOES NOT DO: the Firebase Auth session that the password check just opened is closed again, so this phone does not stay signed in to the depot as that person. NOTHING is deleted or revoked: not the Auth account, not the authorizedUids entry, not the fingerprint, not any data. This phone's unsent work stays and is sent at the next sign-in on it. The person stays in all records, and a suspended person in the middle of a chain still links the people beneath them (steps 3 and 5 unchanged).
//   - CHANGED (small, display only): in a profile's Details the Admin's "Sign-in login" line shows a "Sign-in blocked" tag while the profile is suspended, resigned or terminated, so the Admin can see the block is in force.
//   - NOT CHANGED: what any screen shows or hides, the visibility helpers (staffBeneath, visibleStaffIds, scopedStaff and the rest are byte-identical to v0.3.174), the view-only rule, the pay rule, Admin and Manager screens, Settings > Add user, the database rules, Firebase Auth.
//   - DISPLAY RULE, NOT A DATA LOCK (database_rules.json read again for this step): every UID listed under depots/<id>/authorizedUids can read and write depots/<id>/data, and the rules cannot see a person's staff status because it lives inside that data. So this stops the app. It does not stop someone technical who still holds a working Firebase sign-in for that depot. A real lock would mean taking the person's UID out of authorizedUids on Suspend and putting it back on Reinstate. NOT built: if the put-back ever failed, a reinstated person would stay locked out. Say if you want it.
//   - KNOWN LIMITS: (a) a phone that has not synced yet still holds the old status: the sign-in check and the Till read that phone's own copy, so the block reaches it at its next sync (when it is offline, at the first sync after it reconnects). (b) A Till page that is ALREADY OPEN is not re-checked until it is opened again: the till reads this phone's local copy and never pulls staff data from the cloud itself. (c) Only the four status words block; a status typed into the data by hand in any other way does not.
//   - TESTS: test_step8.js (159 checks, the real functions cut out of index.html and pos.html and run): the rule for Staff, Admin, Manager, Cashier, a login linked to nobody, a missing profile, bad status words (constructor, __proto__), upper case, a suspended boss with an active person beneath, and the reverse, in BOTH files with the same answers; the real doLogin run for active, suspended, resigned, terminated, expelled, reinstated, Admin, Manager and a wrong password (blocked ones: no session, no main screen, no stay token, Auth closed, not counted as a wrong password); the real startBioLogin for the same; the start-up restore block and the till boot block run or position-checked; _staffStatusEnforce for a signed-in login (suspended, active, Admin, nobody, a throwing helper); the _fbAdopt hook is present once and sits after the merged data is saved; the order inside each function (status check after the password and depot, before anything is provisioned or USER is set); version stamps; the hierarchy helpers byte-identical to the file as received.
//   - NOT CHECKED: opened in a browser, a real Firebase sign-in, a real second device syncing a suspension. Syntax-checked (every inline script block of index.html and pos.html, and sw.js).
//   - STILL TO DO: step 9 (release tests). Step 7 (pay detail): the default built in v0.3.173 stands, pay is not shown for the people beneath a login.
//   - Ships on top of v0.3.159 (sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there). pos.html IS changed in this version (the start-up guard); take the new pos.html with this index.html and sw.js.
// Previous version: v0.3.174 (2026-11-28) — Hierarchy step 6: the view-only rule, written out and checked (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - THE RULE: a Staff login sees its own profile and the people beneath it, and WRITES nothing about any staff profile, its own or anyone beneath it, with ONE exception: clocking ITSELF in. Clock out, logging work, the bulk forms, leave, pay, advances, warnings, contracts, status changes, approvals and every edit and delete stay with Admin and Manager (almost all of them Admin only, as before).
//   - CHECKED, screen by screen (read in index.html, nothing assumed from the earlier changelog): Work logs: the row menu (Clock out, Edit, Select, Delete) is Admin only (_slActs gives a Staff login nothing), and the Active shifts banner's Clock out button is Admin only. Leave: "+ Log", "+ Log Leave / Absence" and the delete button are Admin only. Contracts: view and download only; Upload, Replace and Delete are drawn for an Admin only, and triggerContractUpload, deleteContract and handleContractUpload refuse anyone else. Staff list: the row menu's status actions (Suspend, Mark as resigned, Terminate, Reinstate) are Admin only, and setStaffStatus / setStaffStatusReason refuse anyone else. Profile pop-up: Actions, the photo button and the session and status-history row menus are Admin only, and openStaffActions returns for anyone else. Clock in: the form pins the staff id to the login's own profile and saveClockIn overwrites any other id with USER.linkedStaffId, so a Staff login cannot clock in a person beneath it. Clock out: openClockOutForm is Admin only. Approvals: approveEntry / rejectEntry are Admin and Manager only. Log work, Bulk log, Bulk clock in, Gang split, Record payment, Productivity and Register staff already refuse a Staff login. The Assistant gives a Staff login no tools and only its own record (unchanged).
//   - FOUND AND CLOSED (one real gap): openLeaveEntryForm and saveLeaveEntry had no role check at all, only the plan and read-only checks. The only thing between a Staff login and logging leave for anyone was that the buttons are not drawn for it.
//   - CHANGED: new staffWriteBlocked() (beside payVisibleFor): true for a Staff or Cashier login, with one plain line saying why (the pop-up's line, or a toast). It is now the first line of the 11 save functions that had no role check of their own: saveClockOut, saveBulkClockOut, saveBulkEditStaffLog, saveBulkTagStaffLog, bulkDeleteStaffLog, saveStaff, savePayment, _prPayCommit, _doDeleteContract, and openLeaveEntryForm / saveLeaveEntry. The rule now holds at the open step (as before) and at the save step, so a stale onclick or a call from the browser console cannot save what the form would have refused. No change at all for Admin, Manager (data_entry) or any other role.
//   - NOT CHANGED: what any screen shows or hides, who sees whose pay (step 5's rule stands), Clock in, the database rules, every Admin and Manager screen.
//   - STILL VISIBLE for the people beneath a login (viewing, not changing; nothing changed here, it is your decision): in the profile pop-up, Details shows date of birth, emergency contact name and phone, and Notes, and the Status history fold shows each status change with its reason and who made it. Employee ID / NRC and the sign-in login are already Admin only.
//   - TESTS: test_step6.js (135 checks, the real functions cut out of index.html): the guard for Staff, Cashier, Admin, Manager and data_entry; each of the 11 functions does nothing, writes nothing and opens no form for a Staff login and a Cashier, and starts with the guard; Admin and Manager still save leave; a Staff login's clock-in is its own even when the form says another id, and does not work with no linked profile; row menus, the profile Actions menu and the contract card give a Staff login no manage buttons. Removing the guard from saveLeaveEntry makes 5 of them fail.
//   - NOT CHECKED: opened in a browser. Syntax-checked (all 7 inline script blocks).
//   - STILL TO DO: step 7 (pay detail: the default built in v0.3.173 stands, pay is not shown for the people beneath a login; say if you want it different), step 8 (suspended / resigned / terminated people cannot sign in), step 9 (release tests).
//   - Display rule only, not a data lock (database_rules.json read): depots/<id>/data is readable and writable by every signed-in member of the depot, and 'admin' and 'staff' differ only for adding or removing logins, the till and username records and deleting the depot. A Manager, a Staff login and a Cashier all hold 'staff'. A technical person on a Staff login could still read, and change, the whole depot from the browser console. staffWriteBlocked() stops the app's own screens and handlers, not a hand-made write.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.173 (2026-11-28) — Hierarchy step 5: the Staff screens show a Staff login its own profile and everyone beneath it (index.html + sw.js; no new file; NO new field, NO database RULES change)
//   - CHANGED (the people scope): scopedStaff() / scopedStaffIds() now follow visibleStaffIds() for a Staff login: its own profile plus everyone beneath it at every level. Admin and Manager still see everyone. A Staff login with nobody beneath it still sees only itself, exactly as before.
//   - CHANGED (screens that now use it): Work logs (and the Active shifts banner and the on-shift count in the header), Leave, Contracts (view only: the person's own card, then the cards of the people beneath; no upload, replace or delete), and the Staff list, which a login with people beneath it now gets (a login with nobody beneath it has no Staff list, as before). Roles & rates stays closed to every Staff login. The views keep their "My ..." names only for a login with nobody beneath it; otherwise they read Work logs, Leave, Contracts, Staff list. Earnings and Payments stay "My earnings" and "My payments".
//   - CHANGED (opening a profile): openStaffDetail refuses a Staff login for anyone outside its own profile and the people beneath it, and the person's name on a record (the "by <name>" tag) is a link only for those same people. Viewing a contract file is checked the same way (viewContract).
//   - PAY IS NOT SHOWN FOR THE PEOPLE BENEATH (my default for step 7, built here only so this step does not leak it; say if you want it different): payVisibleFor(id) is true for everyone but a Staff login, which sees pay for its own profile only. Where it is false: Work logs show a dash for Gross, Deductions, Net and Net to date and no Paid / Partial / Unpaid chip; a day-and-role subtotal row is left out when it would add up their pay; the Net tile counts only the login's own pay and reads "Your net (Period)"; the Staff list shows no Unpaid amount and no monthly salary; the profile pop-up shows the Sessions tile only (no Total earned / paid / Unpaid, no Recent sessions, Work by task / role or More figures) and the contract fold without manage buttons; the Work logs export leaves the pay columns empty.
//   - EARNINGS, PAYMENTS AND THEIR EXPORTS: unchanged, own profile only (new ownScopedStaff() / ownScopedStaffIds(), the old scope under a new name). Nobody beneath a login is listed there.
//   - NOT CHANGED: what a Staff login can do. Clock in is still its own only; log work, bulk forms, pay, approvals, Productivity, Advances and every Actions menu item are as before. The Staff dashboard, the Assistant's Staff scope and everything outside the Staff tab are untouched. Admin and Manager screens are exactly as before.
//   - STILL TO DO: step 6 (view-only rule written out and checked), step 7 (pay detail: the default above stands until you answer), step 8 (suspended / resigned / terminated people cannot sign in), step 9 (release tests).
//   - Display rule only, not a data lock. database_rules.json (read for this step) lets EVERY signed-in member of a depot read and write depots/<id>/data, the one blob that holds all staff, pay, loans and contracts. 'admin' and 'staff' differ only for adding or removing logins, the till and username records and deleting the depot. A Manager, a Staff login and a Cashier all hold 'staff'. So a technical person on a Staff login could still read, and even change, the whole depot from the browser console. Enforcing this for real means moving staff records out of that blob into their own rule-protected nodes: a separate piece of work, not done here.
//   - NOT CHECKED: opened in a browser. Syntax-checked, and the scope helpers and the pay-hiding rule were run in a test harness: a three-level chain, a login with nobody beneath it, Admin, Manager, Cashier, a login with no linked profile, and a loop in old data.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.172 (2026-11-28) — Hierarchy steps 2, 3 and 4: no loops, the two visibility helpers, and Settings creates the profile and the login together (index.html + sw.js; no new file; NO new field: it only uses staff.reportsTo from v0.3.171)
//   - STEP 2 (no loops): the "Reports to" box never lists the person themselves or anyone who already sits beneath them, at any level. Register staff, Edit details and Settings > Add user build it from ONE function (_reportsToOptions). Saving is checked again (reportsToProblem): saveStaff and saveEditStaffDetails refuse a boss who is the person, no longer on the list, or beneath the person, with one plain line on the field. A loop made on v0.3.171 (A under B and B under A) keeps its person listed with "sits beneath this person, choose again" and the profile will not save until another is chosen.
//   - STEP 3 (the helpers): staffBeneath(id) = Set of every staff id beneath a person at every level, never the person themselves; it follows every status (a suspended person in the middle still links those below) and visits each person once, so bad data cannot hang it. visibleStaffIds() = Set of the ids a login may see: Admin and Manager all, Staff its own linked profile plus everyone beneath it (just its own when nobody is beneath; none when it has no linked profile), Cashier none. Both sit under scopedStaffIds() in index.html.
//   - STEP 4 (Settings > Add user): choosing the Staff role shows "Staff profile": Create a new staff profile (default: full name, job role, Reports to) or Link to an existing profile (as before). The new profile is made with defaults (Permanent, task/rate pay, no deductions, joined today, active) and goes into the staff list FIRST, the login after it, in ONE write, so a login can never point at a profile that is not there. The staff cap and the Reports to check run before the admin password box and again before anything is registered in the cloud, so a refusal leaves no username or sign-in account behind; a problem opens the form again with what was typed. "Create login" from a staff profile is unchanged (it links to that profile).
//   - NOT CHANGED, on purpose: NOTHING READS visibleStaffIds() YET. The Staff list, Work Logs, Leave, Contracts, the profile-open check and scopedStaff()/scopedStaffIds() still show a Staff login only its own profile. Step 5 switches them over. Nothing about who sees what has changed for any login. Steps 6 to 9 (view-only rule, pay figures, suspended logins, release tests) are not built.
//   - NOT CHECKED: opened in a browser. Syntax-checked, and the helpers, the pick-list and the Add user checks were run in a test harness: a three-level chain, a loop attempt, a legacy loop, a login with nobody beneath it, Admin, Manager, Cashier, a suspended person in the middle of a chain.
//   - Display rule only, not a data lock: from what I can see the database rules separate Admin from everyone else, so a technical person on a non-admin login could still read the whole depot. I have not seen the rules file.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.171 (2026-11-27) — Hierarchy step 1: a "Reports to" field on staff profiles (index.html + sw.js; no new file; ONE NEW FIELD on a staff record, see below)
//   - NEW FIELD: staff.reportsTo = the id of the staff member directly above this one, as text; empty or missing = nobody above (top of a chain). Staff live inside the one depot document, so I expect no database RULES change, but I have not seen the rules file.
//   - CHANGED: Register staff and Edit details (one shared form, _staffFormHtml) have a "Reports to" box under Contract type: "No one", then active staff by name with their role. It never lists the person themselves; in Edit it keeps showing the chosen person even if they have since been suspended. saveStaff and saveEditStaffDetails save it (sf-reportsto / esd-reportsto). The staff profile's Details fold has a "Reports to" row with the name and role.
//   - NOT CHANGED, and NOT USED YET: nothing reads reportsTo for visibility yet. The loop guard (step 2: no picking someone who is beneath you), the helpers that list everyone beneath a person (step 3) and every screen rule come in the next steps. Until step 2, two people can be set to report to each other; it has no effect while nothing reads the field. Staff logins cannot open either form (Edit details is Admin only).
//   - NOT CHECKED: opened in a browser. Syntax-checked, and the options list was run on sample staff.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.170 (2026-11-27) — Staff remnants: step 13 totals in two places, and the Payroll pop-ups brought in line (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHECKED (step 13): the Staff list, Work Logs, Payments, Record payment, the profile and Earnings already use _stfCounted / _stfSum / _stfBalance (v0.3.143). Two places still added their own: the printed profile's per-task and per-role lines, and Work history by role (v0.3.167). Both add quantity across different units (bags and hours in one role) and counted pending, rejected and open entries.
//   - CHANGED (step 13): the printed profile and Work history by role now count approved, completed work entries only, like Work Logs, and show a role's quantity per unit ("130 bags · 8 hours") with _stfQtyText. Work history by role figures can therefore be lower than before if a role has pending entries. The dashboard "Bags (period)" tile and the Transport log are not Staff figures and are left as they are.
//   - CHANGED (Payroll, step 18/19): emoji and symbols out of the Payroll pop-ups: the stock check "✓" is the word OK, "✅ PAID" on the payslip is "Paid", the paid marks in Runs and Pay now read "Paid · Cash" and "Paid: Cash", the cash warning in the create-payments question starts "Warning:", and the "payments created" message has no 💸.
//   - CHANGED (Payroll, step 26): 133 inline styles in the Payroll pop-ups (Prepare payroll, its Stock check and Runs views, the payslip and payment pop-ups) became named classes under .sfx, with the dashboard's four text sizes and the 12 px radius. The printed payslip (_prSlHtml) keeps its own styles: it is a separate printed page.
//   - CHANGED (Edit work log): the single role is plain text, not a grey input.
//   - NOT CHANGED: what Payroll computes or saves (_prCompute, _prProblems, the run, the payments it creates), who can open it, the printed payslip and ID card layouts. NOT DONE: the Payroll tables (18 of them) as phone rows with a tap-for-detail, as step 25 describes for the report pop-ups; that is a rebuild of the run screen and needs its own pass.
//   - NOT CHECKED: opened in a browser. Syntax-checked; the Payroll screens were changed by markup only.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.169 (2026-11-27) — Staff step 27, accessibility in the Staff pop-ups (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (one place): openModal and closeModal now call _sfxA11y / restore focus, but only for a pop-up whose content is wrapped in .sfx (every Staff pop-up). Settings, Inventory, the till and the action sheet are not .sfx and behave as before.
//   - CHANGED (dialog): the pop-up gets role="dialog", aria-modal and aria-labelledby pointing at its title.
//   - CHANGED (labels): each field name (.fl) that sits with exactly one field is made a real <label for=...> tied to that field, at open and again when a field is added later (a MutationObserver on the pop-up; the role box after a staff change is one). The label keeps its id and text, so the code that rewrites a label (quantity unit and the like) still works. A name that sits with several fields or with ticks stays as it was.
//   - CHANGED (focus): the first visible field takes focus when the pop-up opens; a pop-up with no field takes focus itself so a screen reader starts at its title. Escape closes it (not when it was opened as uncloseable, and not over the action sheet, which has its own Escape). Closing gives focus back to the button that opened it; if one pop-up closes and opens the next in the same call, the first opener is kept.
//   - CHANGED (size and focus ring): buttons in the pop-ups are at least 44 px tall (the close button already was); a link-style button is at least 44 px wide; the remove column of Gang split is 44 px, was 28; buttons, fields and fold headings show a 2 px green outline on keyboard focus.
//   - NOT CHANGED: what any pop-up shows or saves; the error line (role="alert", added in step 20); Payroll and the other pop-ups outside .sfx; tick boxes keep their size.
//   - NOT CHECKED: opened in a browser or with a screen reader. Syntax-checked only. Look first at: the keyboard opening on a phone when a pop-up focuses its first field, and the taller 44 px buttons in the Bulk forms.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.168 (2026-11-27) — Staff step 26, the Staff pop-ups use the dashboard's text sizes and corner radii, styles in named classes (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (sizes): in the Staff pop-ups every font-size is one of the dashboard's four (--db-cap 15, --db-body 17, --db-title 19, --db-head 23): 11-15 px became 15, 16-17 became 17, 18-20 became 19. Corner radii of 6, 8 and 10 px became --db-r (12). The small 3 px badge corner is left as it was. Text that was 11-14 px is now 15 px, so a few lines are larger than before.
//   - CHANGED (classes): 158 inline style attributes in 45 Staff pop-up functions became 85 named classes under .sfx (u-fs-cap, u-mb-12, u-c-muted and so on, each named from its one declaration, kept !important so the cascade is the one the inline style had). A style that holds a template value or a JS-toggled display:none stays inline.
//   - NOT CHANGED: what any pop-up shows or saves; Payroll (the _pr... pop-ups) and the printed payslip; the Staff-tab views; the helpers that return a fragment for a pop-up from outside it (_spFold, _staffSessionsHtml and the like) keep their inline styles.
//   - NOT CHECKED: opened in a browser. Syntax-checked only; the sizes are the part to look at first (15 px text where there was 13-14).
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.167 (2026-11-27) — Staff step 25, Productivity and Work history by role on the dashboard's look (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (Productivity): each task is a fold (the profile's <details> look, with the chevron) instead of a hand-made accordion with a triangle. Its summary line is the task, the role and the average per shift. Inside: two figure tiles (total, shifts and people), the best shift as one line, then Per person and By day as the profile's rows: the name and the figures on the left, the average per shift on the right with "+12% vs avg" or "-8% vs avg" under it (the colour has the word beside it). The fold's open state is still kept when the filter changes (_prodOpen, now set by _prodTog from the fold's toggle event); a single task opens by itself, as before.
//   - CHANGED (Work history by role): each role is a fold and each task inside it is a fold, with By staff, By date and Recent entries as the same rows. Title and headings are sentence case ("Work history by role", "By staff", "By date", "Recent entries"). The period buttons, the sums, the 30 dates and 10 entries limits and the "+N more" lines are as before.
//   - CHANGED (code): about 60 inline styles in the two pop-ups are named classes (.rp-*, .sp-rv) under .sfx, using the dashboard's text sizes. toggleProdSection is gone (nothing else called it); toggleRoleHistorySection stays, the Earnings "By task" fold uses it.
//   - NOT CHANGED: the figures and what is counted (_prodData is untouched), who can open them, Payroll. Payroll opens through openPayrollPrep into one pop-up (#pr-ctl and #pr-body, drawn by _prRenderCtl and _prRenderBody for the Pay, Stock check, Problems and Runs views); it is not part of this version and has not been restyled.
//   - NOT CHECKED: opened in a browser. Syntax-checked, markup balanced; ids that other code reads (prd-body-*, rwh-body-* of these two pop-ups) are no longer drawn, and nothing outside them reads those ids.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.166 (2026-11-27) — Staff step 24, the pay and advance forms say what is owed and what the button does (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (what is owed, at the top): Record payment shows the person's Unpaid balance (or Fully paid / Paid ahead), Total paid and Total earned under the staff box, and follows the box when the person changes; a salaried person shows Monthly salary and Total paid. Bulk pay shows Unpaid balance and People owed for the staff the role filter is showing, and follows the filter and the "hide nothing owed" tick. New advance / loan shows what the chosen person already owes (Currently owes / Owes nothing). Repayment, Reschedule and Write off show Still owed and, where there is one, the Next instalment. All use one helper (_sfxFigs) and the profile's figure tiles; the amber / green colour always has its word beside it.
//   - CHANGED (buttons): Save Payment is Record payment; Pay Selected is Record payments; the new-advance Save is Record advance or Record loan (it follows the Type box); the repayment Save is Record repayment; the reschedule Save is Reschedule instalments; Write off is Write off advance or Write off loan.
//   - CHANGED (small): the "already owes" warning under the new-advance schedule is gone, the figure at the top says it. The explaining sentence in Repayment, Reschedule and Write off no longer repeats the amount. Bulk pay's "· Offline" mark is out of the title; the same plain line as the other Staff forms shows under it (v0.3.165).
//   - NOT CHANGED: what any form saves or checks, the figures (the same _stfBalance and _lnBalance totals), the confirm questions, the admin password prompts, who can open them. The Edit work log role box still has its grey look (not a pay form).
//   - NOT CHECKED: opened in a browser. Syntax-checked; the figures were read against the same helpers the old text used.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.165 (2026-11-27) — Staff step 23, the clock and logging forms follow one pattern (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (field order): Clock in, Clock out, Log work, Bulk log, Bulk clock in, Bulk clock out and Gang split now run in one order: staff, date, times, role, task, quantity, deductions, notes. Log work moved Date up under Staff and the times above Role. Bulk log and Gang split moved Date and the times above Role and Task, and the quantity (the total, for Gang split) after them. Bulk clock in and out put Date and the time first. Every id, and so every save function, is unchanged.
//   - CHANGED (read-only values): a value the person cannot change is plain bold text, not a grey input: a staff login's own name in Clock in, and the single role in Clock in and Log work. Clock out shows the staff member, the date and the role the shift was clocked in under the same way (the old "Clocked in" hint line is replaced; the time in is the editable box below it).
//   - CHANGED (offline): the "· Offline" mark is out of the title of these seven pop-ups. When the phone is offline one plain line under the title says it is saved on this phone and syncs when back online (_sfxOff, role=status).
//   - CHANGED (code): _sfxRo (read-only field), _sfxRoleField (role select or plain role) and _sfxTaskOpts (task list for a role) are now shared; Clock in and Log work each had its own copy of the role and task code.
//   - NOT CHANGED: what any form saves or checks, the staff-login rule (a staff login can only clock itself in and cannot open Log work or the bulk forms), the figures, Bulk pay and the other pay forms (step 24; their title still carries the Offline mark).
//   - NOT CHECKED: opened in a browser. The file was syntax-checked and the pop-up markup rebuilt; the field moves were done by id, not by position.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.164 (2026-11-27) — Staff step 22, the staff profile pop-up redone: figures, folds and one Actions menu (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (top): the header is the photo (a real button for an Admin, with the camera mark), the name, the role, a quiet status chip (and a contract chip when it is not Permanent) and one line with the phone and the join date. Four figures follow: Total earned, Total paid, Unpaid balance ("Fully paid" in words when nothing is owed) and Sessions. The status date and reason (Resigned / Suspended / Terminated, with the date) is one plain line under the header; a suspended person used to read "Left".
//   - CHANGED (folds): Recent sessions (open at first), Work by task (one role) or Work by role (several roles), More figures (Total qty, Gross earned, Deductions), Status history, Employment contract and Details (date of birth, Employee ID / NRC for an Admin, emergency contact, the sign-in login, notes). The old boxes for emergency contact and notes, and the lines under the name for date of birth and ID, moved into Details. A fold with nothing in it is not drawn.
//   - CHANGED (Actions): the stack of full-width buttons is gone. The footer is Close and, for an Admin, Actions: Edit details, Print ID card, Download profile PDF, Remove photo (only with a photo); Reset password or Create login; Advances and loans (with what is owed); Warnings; and Status (Suspend / Mark as resigned / Terminate, or Reinstate). Each runs the same function as the old button, with the same checks and admin password prompts; the status ones still pass fromModal=true. Closing the sheet with its close button or Escape brings the profile back with the same folds open and the same scroll place (_spSnap, _amBack in closeActionMenu); picking an action does not.
//   - CHANGED (rows): a session and a status-history entry have one menu button (Admin only) in place of the pencil. The menu says "Edit session" / "Edit entry"; when the 24-hour window is closed the item says so in words ("Edit window closed (>24 hours)"), which the old greyed pencil only said in a hover tip that a phone never shows. Recent sessions now use the same row as View all (time in and out, deductions, notes, On shift, absence chips). Paid / Partial / Unpaid and Pending / Rejected are chips with the word.
//   - CHANGED (words and marks): no emoji and no check mark in the profile; about 90 inline styles are named classes (.sp-*) under .sfx; sentence case; the work-by-task rows escape the task name.
//   - NOT CHANGED: the figures (the same _stfBalance totals), what any action does, the Pin ("Keep this window open") and its behaviour, the contract card, View all sessions (same ids, same toggle functions), the edit forms, the printed ID card and profile PDF.
//   - NOT A FOLD, on purpose: Warnings. Opening them asks for the Admin password and needs the Pro plan; listing them inside the profile would show them to a Manager and skip both. They stay behind Actions > Warnings.
//   - CHANGED, small: Print ID card and Download profile PDF are in Actions for an Admin only. Both functions already refused anyone else (requireAdmin), so a Manager only ever saw a button that said no.
//   - NOT CHECKED: opened in a browser. The profile was built in a test harness for an Admin (one role, several roles, a resigned person with a photo), a Manager and a person with no sessions: no errors, balanced markup, no duplicate ids; the menu rows and the status choices were checked there too.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.163 (2026-11-27) — Staff step 21, Register staff and Edit details in sections, built from one function, "required" in words (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (one function): Register staff and Edit details are now built by _staffFormHtml(prefix, staff, options). The field list, the order and the contract list (STAFF_CONTRACT_TYPES: Permanent, Casual, Seasonal, Probation) exist once. Before, Edit details repeated every field and the four contract options by hand. Every id and class the two save functions read is the same (sf-* / esd-*, .sf-role-cb / .esd-role-cb), so saveStaff and saveEditStaffDetails are NOT touched.
//   - CHANGED (sections): the 12 fields are grouped as Details (full name, profile photo, phone, date of birth, Employee ID / NRC), Job and pay (job roles, contract type, date joined, pay type, monthly salary, statutory deductions), then Emergency contact and Notes as folds (the Staff tab's More-figures look). The two folds are closed when registering, and open in Edit details when they already hold something. Date joined moved up into Job and pay.
//   - CHANGED (required): the red star is gone. A field the form will not save without says "required" in words after its label: full name, job roles, date joined (Register), and the monthly salary when the pay type is a salary. The inputs also carry aria-required. The "(optional)" tags are gone: a field with no word is optional. Labels are sentence case ("Full name", "Date of birth", "Contract type").
//   - NOT CHANGED: what is saved, every check and its message (_sfxErr), the order of the checks, the admin password prompt before Edit details, the toast after saving, the 8 MB photo rule, names and notes still saved in capitals (uc()). The Employee ID / NRC rule: Register shows it to an Admin only (a Manager gets the same hidden empty value as before); Edit details is Admin-only and always shows it.
//   - NOT CHANGED, on purpose: Date joined in Edit details is NOT marked required, because saveEditStaffDetails has never refused an empty one (it keeps the old date), and an older profile with no date would otherwise be locked out of saving. Say if you want it required there too.
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.162 (2026-11-27) — Staff step 20, the last alert() boxes in the Staff pop-ups: Create login (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHECKED: step 20 was delivered in v0.3.155 and v0.3.157. Every alert( in the Staff code (the Staff tab, its pop-ups, Payroll, Advances, payslips, contracts) was listed again: none is left there. The one Staff pop-up that still used them was Create login (opened from a staff profile; Settings > Users > Add user is the same pop-up): one alert in the form and four after the admin password box.
//   - CHANGED (the form): Create login / Add user has the .sfx wrapper like the other Staff pop-ups: slim title row with a close button, Cancel and one primary button (Add user), sentence case in the title. The red box under the title is gone. A problem is ONE plain line above the buttons, no emoji, with the field marked and given focus (_sfxErr): the email, the username (empty, characters not allowed, already used in this depot), the password (under 8 characters, the two do not match), the staff profile of a Staff login, and a read-only account.
//   - CHANGED (after the admin password box): the checks that need the cloud (no internet, the username is taken in another depot, it could not be checked, it was taken a moment ago) were alert() boxes shown over a form that had already closed. They now open the form again with the username, email, role and staff profile as typed (the passwords are NOT kept) and show the one line in it, with the username box focused (_auBack).
//   - NOT CHANGED: what is saved, every check and its order, the admin password prompt, the shared requireAdmin message, the toast after saving, the audit line.
//   - STILL alert(): not Staff pop-ups. Settings (company info, the Roles & rates editor, which shares its code with Settings, Remove user, change password, backup import, audit export), the Inventory and Commodity forms, Books, Reorder, Budget and the hand-offs to the till. The confirm() questions are unchanged. _sfxErr keeps its last-resort alert for a different, non-Staff pop-up that is open.
// Previous version: v0.3.161 (2026-11-27) — Cloud sync that is refused (HTTP 401 / "Permission denied") says "Tap to connect" and no longer shows the error text (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (words): when the last sync failed with a refused or expired login (HTTP 401 or 403, "Permission denied", "unauthorized"), Settings > Auto Cloud Backup > Last cloud sync reads "Tap to connect" in place of "Sync failing — HTTP 401: { "error" : "Permission denied" }". The header pill reads "Tap to connect" in place of "Sync failing", and the sync chip at the top of the Inventory, Commodity and Staff tabs reads "Tap to connect" in place of "Sync failing — <error>".
//   - CHANGED (tap): each of the three opens the password box (reconnectCloudSync) that "Tap to reconnect" already opened, then sends what is waiting and pulls, as before. The chip was not tappable before; it is now (button role, Enter and Space work).
//   - CHANGED (toasts): the failure toasts after Upload to Cloud, Download from Cloud and the 3-failures warning say "Cloud sync needs a connection — tap to connect" for the same errors, and tapping opens the same box. They used to print the error text.
//   - NOT CHANGED: any other failure (no signal, a timeout, a server error) still shows its words as before; "Session expired — tap to reconnect" and "Not authorized — tap for details" (with the Depot ID and UID for support) are as they were and still come first; the sync itself, the retry rules, Test connection (it still shows its HTTP status, it is a developer check), the 401 handling in the upgrade application form (v0.3.159), the rules.
//   - NOT FIXED HERE: a 401 on an account whose uid is not a member of the depot (or rules that were never published) is not cured by entering the password. If the label comes back after a successful reconnect, that is the case: the Not authorized screen has the Depot ID and UID, and database_rules.json must be the published one.
// Previous version: v0.3.160 (2026-11-27) — Staff pop-ups: the step 18 leftovers, no emoji in the pop-ups v0.3.157 wrapped (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (titles): each emoji is now a dashboard line icon (dbIc) in the title: Bulk edit work logs (edit), Tag stock (tag), Delete contract (trash) / Replace contract (upload), Edit payment (edit), Review changes (search), Edit N payments (edit), N payments updated (check), Generate payslip (receipt), Edit work log (edit), Edit status entry (edit), Log leave / absence (calendar), Deduction reference (search), Create login / Add user (user).
//   - CHANGED (notes and buttons): the clock, padlock and warning marks in the notes of Edit payment, Review changes, Edit work log and Tag stock are line icons (clock, lock, alert); the plus on "Add another task (split)" is a line icon; the warning in the live line of Edit work log ("task not priced for this role") is a line icon with its words. The tick, receipt and similar marks in front of Apply tag, Continue, Confirm (status change and Resignation / Termination), Save (status entry), Generate and Add user are gone: the word is the button.
//   - CHANGED (words in place of a padlock): Edit payment's read-only boxes say "Staff Member (locked)" and, on a payroll-run payment, "Amount Paid (locked)", so the state is a word and not a picture. The overtime label lost its bolt. The status list in Edit status entry reads Suspended / Resigned / Terminated / Reinstated, without the pictures.
//   - NOT CHANGED: what any button does, the figures, the saved values (the option values are the same), the toast and confirm() texts (they still carry their emoji), the printed payslip, ID card and profile PDF, the Clock in button on the staff login's own dashboard, and Settings (Add user is shared with it; only its title and button changed).
//   - Ships on top of v0.3.159 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.159 (2026-11-27) — Upgrade application: a 401 "Permission denied" now says why and, for a lost session, recovers in place (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - FIXED (application): Submit Application showed the raw "HTTP 401: Permission denied". It now checks for a cloud session first; with none it offers Reconnect, and after the password it reopens the form with the email, method and reference already filled in.
//   - CHANGED (application): if a session exists and the write is still refused, the form reads depots/<id>/authorizedUids/<uid> to tell "this uid is not a member" (shows Depot ID and UID to send to support) from "member, but the live rules refused it" (publish database_rules.json).
// Previous version: v0.3.158 (2026-11-27) — Plan banner redone, and a plan can be renewed before it ends (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (banner): the trial / subscription warning strip is rebuilt. Severity is an accent bar, a line icon and the button colour (blue 8-10 days, amber 4-7, red 3 or fewer or in read-only grace); the text keeps the normal colour. The days left are a plain pill ("5 days left", "Ends today"), the title says what is ending ("Pro plan ends 2 Dec"), and one line says what to do. No emoji, no capitals, no letter-spacing. The refresh control is a real button with a name.
//   - CHANGED (action): the banner has a button (Renew now / Upgrade / Subscribe now) that opens a plan chooser (openPlanChooser), then the usual application form. Before, the banner only said the plan was ending and gave no way to act.
//   - CHANGED (one component): trial, trial grace, subscription grace, Free after a trial and Free after a lapse all draw through _planBanner(). The two Free-plan notes used the old license-banner strip with no space made for it, so they sat over the top of the page; they now push the page down like the others. The strip's height is measured (--tb-h) so a wrapped line never hides content.
//   - FIXED (stale colour): the tag stayed red after a grace period ended because only the other banner's tag was reset. The tag is now set on every draw.
//   - FIXED (price): the active-plan warning quoted TIER_META price; an extra site is quoted at planPriceOf() everywhere else. It now uses planPriceOf().
//   - FIXED (read-only grace): body.readonly-mode greys out and disables every .btn.bg, which included Submit Application, so a user in the 3-day grace could not send the payment they were told to make. #sub-submit-btn is exempt.
//   - FIXED (pay early): Settings > My Plan showed the payment section only on trial / Free / lapsed, and the current plan had no button. An active plan (not Lifetime) now shows it, with Renew early on the current plan; the grace states show it too.
//   - NOT CHECKED (mdm-admin.html was not available): whether approving a renewal adds the new month to the end date that is already there, or to today. Paying early only loses days if it is to today.
//   - NOT CHANGED: what an application records, the licence rules, the till, receipts, the read-only banner for suspended accounts.
//   - Ships on top of v0.3.157 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.157 (2026-11-27) — Staff pop-ups: the leftovers of steps 19 and 20 (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (wrapper): the Staff pop-ups that v0.3.154 to v0.3.156 left out now have the .sfx wrapper (slim title row with a close button, one primary button, sentence case from step 19): Edit payment (the form and its Review changes screen), Edit payments in bulk (the form and the "Updated" result), Edit work log, Bulk edit work logs, Tag stock on work logs, Delete / Replace contract, Confirm status change, Resignation / Termination, Edit status entry, Log leave / absence and the Generate payslip period picker.
//   - CHANGED (step 20, a problem while filling a form): in those pop-ups a problem is now ONE plain line just above the buttons, not an alert() box, with the field marked and given keyboard focus (same helper as v0.3.155, _sfxErr). Edit payment: the date, and the amount or the ticked tasks. Edit work log: staff, quantity, task, and a task that is not priced for the role. Bulk edit work logs: quantity and task. Tag stock: the stock item. Log leave: staff and date.
//   - CHANGED (step 20, before a pop-up opens): the checks that stop a pop-up from opening (a record older than the edit window, record not found, read-only account, nothing ticked, selected rows that cannot be edited or deleted, no contract on file, contract file too big or unreadable, payslip for a staff member who is not found) are a toast of 7 seconds instead of an alert(). The emoji (padlock, clock, green circle, no-entry) in those messages are gone. The same helper shows the line inside the pop-up when a Staff pop-up is open.
//   - CHANGED (step 19): placeholders read "e.g. Cash, mobile money", "Notes", "e.g. 50 or -10" and "e.g. Approved by management". The status after a person's name in Edit payment and Edit work log reads "Suspended" and not "SUSPENDED". The role box in Edit work log shows the role as it is written. Leave types read Annual leave / Sick day / Absent (unexcused). "Tick a field to set the same value" is not capitalised. The field labels and headings in these pop-ups lose the forced capitals through the .sfx rules.
//   - NOT CHANGED: what any button does, the figures, the audit lines, the admin password prompt, the shared requireAdmin / requireAddPermission messages, the capitals typed into the notes boxes (they are what is stored, see v0.3.154), the emoji in the titles and buttons of these pop-ups (step 18 leftover), the printed payslip and the other printed pages.
//   - STILL alert(): not Staff pop-ups, so not part of these steps: the Inventory and Commodity forms (receive, issue, stock count, transport, multi receive, scan receive and stocktake, item details, price list, labels, import), Settings (roles, tasks, users, change password, backup import, audit export), the Books editor, the reorder and date-range pop-ups and the approvals list. The confirm() questions are unchanged.
//   - Ships on top of v0.3.156 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.156 (2026-11-27) — Staff pop-ups: no emoji (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (step 18, titles, buttons, labels): in the Staff pop-ups each emoji is now one of the dashboard's flat line icons, or nothing where the words already say it. Titles carry a small muted icon: Register staff, Clock in, Clock out, Log work, the bulk forms, Gang split, Edit details, Disciplinary record, Record payment, Bulk pay, Advances & loans and its four forms, Prepare payroll, Review & lock run, Mobile money CSV, Payslips, Create payments, the four stock-gap forms, Work history by role, Productivity and Edit attendance entry. The check, play, stop and card marks in front of the main buttons are gone (Register, Save log, Save all, Clock in, Complete shift, Pay selected and the like): the word is the button.
//   - CHANGED (step 18, staff profile): the status buttons (Reinstate, Suspend, Resigned, Terminate), Edit details, Remove photo, Create login, Reset, Print ID card, Download profile PDF, Disciplinary / Warnings, Advances & loans and the Keep this window open tick have line icons. The status history uses the same icons. The photo badge is a camera icon named "Add or change photo". The edit icons on the rows are line icons (they already had a title). Warning types show the words Verbal / Written / Final warning without the pictures.
//   - CHANGED (step 18, icon-only buttons): the delete button on a deduction line (Clock out, Log work and the rows added by the add-line code) and on a warning are line icons with a label ("Remove deduction", "Delete warning").
//   - CHANGED (step 18, Payroll, same pop-ups): the views bar (Pay, Stock check, Problems, Runs), the run cards, the Problems list (one line icon per kind of problem, a tick icon when there are none), the stock-check rows and their gap buttons (Late log, Pooled log, Write off, Hold, Release hold), Pay up to, the held rows, Payslips (PDF, WhatsApp, One PDF), Create payments and Mobile money CSV. The loan schedule says Paid / Overdue / Due in words beside its icon, because the old tick, warning and circle signs said it alone.
//   - NEW icons (index.html dbIc): user, userplus, plus, scissors, pause, play, undo, ban, logout, key, camera, bank, card, phone, message, copy, pin. The existing icons are unchanged.
//   - KEPT ON PURPOSE: the check and half-circle marks beside a word in a status (Fully paid, Cleared, n paid, PAID / part-paid in the payment forms), the arrows between dates and the triangles on folds. They are text signs, not emoji, and each has its word beside it (as in v0.3.154).
//   - NOT CHANGED: what any button does, the figures, the toast and confirm() texts (they still carry their emoji), the printed pages (ID card, profile PDF, payslips), the pop-ups without the .sfx wrapper (Edit payment and Edit payments in bulk, Edit work log, the status change pop-up, contract upload and view, Create login), the Clock in button on the staff login's own dashboard, and the User Guide text.
//   - Ships on top of v0.3.155 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.155 (2026-11-27) — Staff pop-ups: no alert() boxes (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (step 20, a problem while filling a form): in the Staff pop-ups a problem is now ONE plain line just above the buttons, not a native alert() box. The field is marked (red outline) and given keyboard focus, the line is announced by a screen reader (role=alert), and the next change the person makes clears both. The line keeps the normal text colour (the red is the bar, the icon and the outline) and sticks to the bottom of a tall pop-up so it stays in view while the marked field is further up. The emoji in those messages (padlock, no-entry, warning, cross, clock) are gone. One line at a time: a second problem replaces the first.
//   - CHANGED (step 20, which forms): Register staff, Edit details, Clock in, Clock out, Log work, Bulk log, Bulk clock in / out, Gang split, Record payment, Bulk pay, Warnings, Advances & loans (new, repayment, reschedule, write off), Review & lock run, Create payments, the stock-gap forms (late log, pooled log, write off) and Edit attendance entry. Examples: Enter staff name (the name box), Select at least one job role (the role ticks), Enter a Time Out (the time box), That is more than the K... still owed (the amount box), Pick a date between ... (the date box).
//   - CHANGED (step 20, a blocked start): no staff yet, no roles defined and no active staff open a short pop-up with ONE button instead of an alert: No staff yet > Add staff, No job roles yet > Add roles (Admin only; a Manager or staff login is told to ask the Admin and the button is Close), No active staff > Open staff list. The same goes for the other starts that cannot go on: staff login not allowed, account not linked to a staff profile, shift not found / already completed / clock-in rejected, no open shifts, no staff on task pay, nobody to pay, staff member not found, read-only account. If a Staff pop-up is ALREADY open (for example the Advances list, or the Payroll run), the same words show as the one line in it instead, so the person is not thrown out of what they were doing.
//   - CHANGED (step 20, after the pop-up has closed): a photo that is too big or unreadable on Register staff, and 'These people were already paid from this run' in the payroll run, are not alerts. The first two are a toast (the staff member is saved without the photo); the third is the one line in the reopened Payroll pop-up. A toast sits behind an open pop-up, so with some OTHER pop-up open the helper still uses an alert as the last resort; nothing is lost.
//   - NEW helpers (index.html): _sfxErr(message, fieldId), _sfxBlock(title, message, button), _sfxNoStaff(), _sfxNoRoles(), _sfxNoActive(), _sfxGo(view). One place, so the wording and the behaviour cannot drift between forms.
//   - NOT CHANGED: what any button does, the figures, what is checked (every check is the same one, only how it is shown changed), the confirm() questions (Proceed? / Lock anyway? and the like), the admin password prompt, the shared requireAdmin / requireAddPermission messages. Still alert() because they are not in the Staff pop-ups: Edit payment and Edit payments in bulk, Edit work log (the work-entry form), contract upload and view, the 24-hour 'record is older than' checks on row delete, and Generate payslip.
//   - Ships on top of v0.3.154 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.154 (2026-11-26) — Staff pop-ups: sentence case (index.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (step 19, labels and headings): in the Staff pop-ups (every one wrapped in .sfx by step 17) field labels, small headings and column heads are no longer forced to capitals or letter-spaced. Drop-down lists, the read-only boxes (staff member and role shown as plain text) and placeholders show their words as written. It is all under .sfx, so Settings, Inventory, the till and every other pop-up keep the app-wide capitals.
//   - CHANGED (step 19, words): Register staff and Edit details: Permanent, Casual, Seasonal, Probation; Task / rate-based and Fixed monthly salary. Warnings: Verbal, Written and Final warning (also in the list of warnings). Log work and Edit attendance entry: Work session, Absent (unexcused), On leave, Sick day. Headings: By date, By staff, Recent entries (Role history), Per person and By day (Productivity), Status history, Task breakdown, Recent sessions, All sessions, Work history by role and Employment contract (Staff profile), This payment settles (Record payment). Staff profile chips: Active, Suspended, Resigned, Terminated, and Absent, On leave, Sick day, Active shift in its session rows. Advances & Loans: Cleared, Written off, Owed. Payroll run: Logged, Matches, Within n%, Written off, Held, Gap, and Overpaid, Pay now, Net pay, Nothing due. Record payment's staff list says "Suspended" instead of "SUSPENDED". Placeholders: e.g. John Banda, e.g. Mary Banda, e.g. 3500, e.g. Family emergency, e.g. Cash, mobile money, Full name, Why was this missed?, Details and the rest.
//   - CHANGED (shared): the contract chip says On file / Missing. It is one function (renderContractStatusChip), so the Contracts view in the Staff tab shows the same words.
//   - CHECKED (typed text, NOT changed): the capitals in the boxes are not only for show. Register staff and Edit details save the name, emergency contact name and notes through uc() (capitals), and the notes, reference and incident boxes in these pop-ups also capitalise as you type (oninput). So the box keeps showing capitals, which is what will be stored; a name typed as "John Banda" would otherwise show in mixed case and be saved as JOHN BANDA. Storing names as typed needs its own step (uc() in about 20 places in the Staff forms, existing names are already capitals, and any code that compares names).
//   - NOT CHANGED: Title Case labels and titles ("Full Name", "Date Joined", "Register Staff"), the emoji (step 18), the alert() messages (step 20), what any button does, the saved values (the option values are the same). Not touched, because they are not in the .sfx pop-ups: the printed payslips, ID card and profile PDF, and the pop-ups without the wrapper (Edit payment and Edit payments in bulk, the status change pop-up, Create login, contract upload).
//   - Ships on top of v0.3.153 (pos.html, sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.153 (2026-11-26) — One place to add an item: Item names (index.html + pos.html + sw.js; no new file, NO database RULES change, no new field on any record)
//   - CHANGED (Manage): the Manage pop-up no longer has an add box or + ADD button. It points to Item names instead. Min Stock, Reserved Qty, Details, Remove and the Import / Export / Labels bar stay. This also closes the gap where that box added items without asking for the admin password.
//   - CHANGED (receive forms): Receive and Multi Receive / Multi Issue no longer have "OTHER (TYPE BELOW)" or "Add New Item Name"; an item is picked from the list. With no items they say "No items yet. Open Item names to add one." (admins get a button; everyone else is told to ask an admin). Names typed in the past stay as stock-only entries and can be turned into items under Item names > Select from recorded items.
//   - CHANGED (wording): every empty state, message and help line says "Item names": Item names, Received, Issued and stock, Prices, More > Manage, Scan Count, the label printer, the Till empty message and the first-run checklist (its button now opens Item names).
//   - CHANGED (help): "Define what you sell: items" has numbered lines, points at Item names and says an item's name can't be changed once saved. The till step "Add items" is now "Add to the sale" (the guide in index.html and the help in pos.html), so "add items" only ever means creating stock items.
//   - NOT CHANGED: Import CSV and Scan Receive; the CSV tick "Also add items that aren't in my item list yet" stays off by default.
//   - Ships on top of v0.3.152 (sales.js, shifts.js, returns.js, gate.js, manifest.json and the icons as there).
// Previous version: v0.3.152 (2026-11-26) — The "MDM" logo tile is now the cash-register picture (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (logo): the green "MDM" tile on the landing page, sign-in, sign-up and recovery screens (and the wide-screen sign-in panel) now shows the same cash register as the app icon. The picture is drawn once (#till-mark, right after <body>) and each tile points to it, so it takes the tile's colours in the dark and light themes.
//   - CHANGED (header): on a narrow screen the app header's short title says "Shop Manager" instead of "MDM" (it already shortens with an ellipsis if there is no room).
//   - NOT CHANGED: PDF and print headers, ID-card badge and the "MDM" file and backup names, which still use the letters MDM; the payment screen's account names.
//   - Ships on top of v0.3.151 (pos.html, manifest.json, privacy.html, terms.html and the icons as there).
// Previous version: v0.3.151 (2026-11-26) — New till icon, company name corrected, new app description (index.html + pos.html + manifest.json + privacy.html + terms.html + sw.js + NEW icon PNGs; no new script, NO database RULES change)
//   - CHANGED (icons): the green "MDM" tile is replaced by a cash-register icon (receipt, display, keys, drawer; same green and navy). New icons/icon-192.png, icon-512.png, icon-maskable-192.png and icon-maskable-512.png (the maskable pair is full-bleed with the picture inside the safe circle). The apple-touch-icon in index.html is the same picture.
//   - FIXED (company): the Terms (sections 1 and 7) and Privacy Policy (section 1) no longer say "trading as Spike Trading and General Dealers"; the company is NEXLITE DIGITAL SOLUTIONS LIMITED, written with spaces, not hyphens. Same change in privacy.html and terms.html, and their last-updated date is 26 November 2026.
//   - CHANGED (name): manifest.json description now describes a till and stock manager; pos.html's Shop Assistant prompt says Shop Inventory & Sales Manager instead of My Depot Master. name, short_name and id are unchanged.
//   - NOT CHANGED: the Airtel Money and MTN MoMo account names on the payment screen (they must match what the networks show the payer), the "MDM" letters on the sign-in screens, the version of index.html's other code, the sync, the database rules, delete-account.html.
//   - Ships on top of v0.3.150 (sales.js, shifts.js, returns.js and gate.js as before).
// Previous version: v0.3.150 (2026-11-25) — Till: cart no longer cut at the right or the bottom, and a Full screen button (pos.html + sw.js; no new file, NO database RULES change)
//   - FIXED (width): the Current sale pane could be pushed out to the right and cut off by the page (a line's grid, the unit list, the Preview receipt / Hold sale buttons and the
//     offer line could not shrink or wrap, most of all with a bigger Text size). They now shrink and wrap, and the pane never scrolls sideways.
//   - FIXED (height): when the pane's header and footer (offers, wholesale, discount, total, two buttons, Charge, hint) are taller than the window, the lines keep 96 px and the pane
//     scrolls, so Charge can always be reached. On a window under 720 px high the footer is also made tighter first.
//   - ADDED: a Full screen button in the header, next to ? (icon with four corners; leaves full screen again when tapped, or with Esc). Hidden where the browser cannot do it (iPhone).
//   - NOT CHANGED: index.html, what any button does, prices, stock, the shift rule, Charge.
//   - Ships on top of v0.3.149 (index.html, sales.js and shifts.js as before).
// Previous version: v0.3.149 (2026-11-25) — Till: Text size setting − A + (pos.html + sw.js; no new file, NO database RULES change)
//   - ADDED: Till settings > Text size, with − A + buttons. Five sizes (85, 100, 115, 130, 150 %); A shows the size and goes back to 100 %. Kept on that phone only
//     (localStorage mdm_pos_text) and applied before the page paints. Every font size in pos.html's stylesheet is now calc(Npx*var(--ts,1)); the − / × icon buttons keep their
//     size, a text field is never smaller than before (iPhone zooms into fields under 16 px), and the printed receipt always prints at its own size (@media print resets --ts).
//   - NOT CHANGED: index.html (the main app has its own look), what any button does, prices, stock, the cart, Charge, the shift rule.
//   - Ships on top of v0.3.148 (index.html, sales.js and shifts.js as before).
// Previous version: v0.3.148 (2026-11-25) — Till: item tiles no longer cut their text (pos.html + sw.js; no new file, NO database RULES change)
//   - FIXED: on the till's item grid a tile's wrapped lines spilled out of the tile (a two-line name, or the pack line such as BOX ×5 · CARTON ×100 · PACK ×1,000, ran over the bottom border).
//     The flex column is now on an inner span (.tile .ti) instead of on the <button>, so the row height counts every wrapped line.
//   - NOT CHANGED: what any tile or button does, prices, stock, the cart, Charge, the shift rule, index.html.
//   - Ships on top of v0.3.147 (index.html, sales.js and shifts.js as before).
// Previous version: v0.3.147 (2026-11-25) — Staff tab: accessibility, the leftovers of v0.3.146 (index.html + sw.js; no new file, NO database RULES change)
//   - FIXED (contrast, dark theme): blue and purple text (the Earnings By task fold, the related-record icon, the Career line, the Net to date column, the Edit buttons and the Leave note) was 4.0 to 4.05:1 on a card, and 3.4:1 in the blue Leave note. In the Staff tab they are now lighter in the dark theme (8.0 / 6.8:1). The light theme keeps its colours (6.7 / 8.6:1).
//   - FIXED (contrast, light theme): the Clock in button had dark text on a dark-green gradient (3.6:1 at the left end, 2.4:1 at the right); its text is white in the light theme (5.4 / 8.3:1). The role tag had a navy fill with grey text (1.4:1); it now has a light fill in the light theme (4.8:1).
//   - FIXED (a word beside the colour, no emoji): the sync chip at the top of the Staff tab still used the emoji form (the check mark, cloud, phone and warning signs, which a screen reader reads out as pictures). It uses the same line-icon form as Inventory, also when it refreshes itself every 30 seconds. A failing-sync chip is red from the tab's red (3.8:1 on white before).
//   - CHANGED (keyboard and touch): the edit and delete icon buttons and the search box show the green keyboard outline; the row menu button has a 44 px tap area on a wide screen too, without making rows taller.
//   - CHECKED, no change needed: staff rows, the Active shifts banner, the By task fold, the note and related-record icons are buttons; the More, views and row menu buttons have a label, aria-haspopup and aria-expanded, and their sheet closes on Escape, keeps focus inside and gives it back; the chevron on a phone row says whether it is open. Table rows that open on a tap (phone only) have that chevron button for the keyboard, as in Inventory.
//   - NOT CHANGED: the pop-ups (steps 17 to 27, including the profile's photo button, the Role history and Productivity folds), what any button does, the figures, the dashboard and Inventory (their Receive / Clock in style buttons have the same dark-text-on-green issue in the light theme; not touched here).
//   - Ships on top of v0.3.146 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.146 (2026-11-25) — Staff tab: accessibility (index.html + sw.js; no new file, NO database RULES change)
//   - CHECKED (step 16): the staff rows are already buttons (step 3); the More, views and row ⋯ buttons already have a label, aria-haspopup and aria-expanded, and the action sheet they open already closes on Escape, keeps focus inside and gives it back (the sheet's own code); the row chevrons, Select, ⋯ and the Export / period controls already had an outline and a 44 px tap area.
//   - CHANGED (step 16): the Active shifts banner is a real button (the Clock out button sits beside it, not inside it, which would be a button in a button). The By task fold in Earnings is a button that says whether it is open (aria-expanded), and the note and related-record icons in Work logs are buttons with labels. They all have a visible outline and a 44 px tap area that does not make rows taller.
//   - CHANGED (step 16, the rest): Clock in, Pay and the empty-state button now show the outline too; the tick boxes are 22 px; edit and delete buttons are 44 px on a touch screen; Clock out is 44 px.
//   - CHANGED (step 16, contrast): the whole tab uses the dashboard's contrast colours, like Inventory: red lightened in the dark theme; muted, amber, green and red darkened in the light theme. The two note boxes (Wage Disclaimer in Earnings, the entitlement note in Leave) were a fixed dark brown and navy; they are now a light tint of amber and blue, so they read in both themes.
//   - CHANGED (step 16, a word beside the colour): a leave balance of 3 days or less, or below zero, now has a Low or Overdrawn chip beside the number; before only the colour said so. Every other colour in the tab already has a word beside it (chips, column heads, "Unpaid balance", the role dot beside the role name).
//   - NOT CHANGED: the pop-ups (steps 17 to 27), what any button does, the figures.
//   - Ships on top of v0.3.145 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.145 (2026-11-25) — Staff tab: empty states, and role names as they are (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (step 15): an empty view now shows the dashboard's empty-state card, one sentence and one button, instead of a bare table row or a line of text. Work logs: "No work logged in this period." with Clock in (with a task filter on: "No work logged for <task> in this period." with Show all tasks; with no staff at all: "No staff added yet." with Add staff). Earnings, Payments, Contracts: "No staff added yet." with Add staff (a Manager or staff login sees "Ask an Admin to add them" and no button, as in the Staff view). Leave: "No active staff yet." with Add staff. With no staff, Payments no longer also shows an empty "Payment summary by role" table.
//   - CHANGED (step 15, wording): the Payments summary table showed each role as the role name plus "S" in capitals (Secretary became SECRETARYS); it now shows the role name as it is. The Staff view's headings already used the role name as it is (step 3).
//   - NOT CHANGED: the payroll run screens and printed pages still add "s" to a payroll group name (pop-ups, steps 25 to 27), and the Roles & rates "Admin access required" message.
//   - Ships on top of v0.3.144 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.144 (2026-11-25) — Staff tab: the dashboard's type sizes and radii, and named classes (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (step 14): the Staff tab reads the dashboard's five text sizes (caption 15 / body 17 / title 19 / heading 23 / figure 31) and two radii (card 12 / control 10), the same ones Inventory uses. The shared classes the tab uses (cards, titles, tiles, labels, headings, column heads, chips, tables, fields, buttons, empty rows) take their sizes from them. Sizes that were 13, 14 or 16 px move to 15 or 17, and 22 px to 23; the radii of 3, 8 and 10 are now the control radius, and the cards use the card radius.
//   - CHANGED (step 14): the repeated inline styles in Work logs, its subtotal rows, Earnings, Payments, Staff, Contracts, Leave and Roles & rates became .iv-* classes (the same names Inventory uses, plus a few new ones for the notes, tiles and rows), scoped to the tab (.stx), so no other screen changes. A style that holds a computed value (a colour that depends on the amount, a size that depends on the subtotal level) stays inline, and so does the one that the open / close code of the By task fold reads.
//   - NOT CHANGED: what anything does, the figures, the phone rows, the pop-ups (steps 17 to 27), the empty-state wording (step 15), the contrast colours (step 16).
//   - Ships on top of v0.3.143 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.143 (2026-11-25) — Staff tab: plain staff rows with a role dot, and one set of totals (index.html + sw.js; no new file, NO database RULES change)
//   - CHECKED (step 13): the figures did disagree. The Staff list, the staff profile (and its printed page) and the Record Payment list counted every entry, pending and rejected too, and only the `bags` field. Work Logs, Payments and the pay allocation count approved, finished work only, with `qty` (falling back to `bags`). On sample data (100 bags approved, 8 hours approved, 50 bags pending, 20 bags rejected, 100 paid, 50 pending payment) the Staff list said Unpaid 179 and 170 bags while Payments said Unpaid 110 and Work Logs said 108 qty. With nothing pending or rejected, and only bag tasks, they already agreed.
//   - CHANGED (step 13): one set of helpers (_stfCounted, _stfSum, _stfBalance, _stfQtyText, _stfQtyHtml) following the Payments rules: approved entries only, work entries only, open shifts left out; paid = approved payments + what was withheld at run locks. Now using them: Staff list Unpaid, Payments (role summary, each person's Unpaid tile and Total earned / Total paid), staff profile and its printed page, Record Payment list (balance and who is listed), Bulk pay balance, the staff login's own dashboard, Work Logs tiles and Earnings.
//   - CHANGED (step 13, quantity): quantity is kept per unit and shown with its unit word, never added across units: "130 bags · 8 hours". Work Logs "Total Qty (Period)" used to add bags and hours together; Earnings and the profile used to show `bags` only (0 for an hours or days task). Earnings "Total Bags" is now "Total qty"; the profile "Total Bags" is "Total qty"; the printed profile row is "Total Qty"; the staff dashboard "Bags/Units" is "Total qty".
//   - CHANGED (step 13, Earnings): the period figures there (qty, gross, deductions, net and the By Task lines) now leave out pending, rejected and open entries, as Work Logs does. A salaried person's gross is still the prorated salary.
//   - CHANGED (step 12): the staff cards were already plain rows after step 3 (initials or photo, name, status chip, role, phone, Unpaid). The role colour is now only an 8 px dot beside each role name, with the word kept. The unused tinted-card CSS (.sl-card, .sl-avatar.lo) is gone; .sl-avatar and .sl-avatar.st stay, the profile pop-up uses them (step 22).
//   - NOT CHANGED: the Payments table's running columns (they build up row by row and end at the same figure as the tile), the per-log Paid / Partial / Unpaid chips, a person who is overpaid still shows a negative Unpaid (the per-log chips cannot go below zero), role names in the Payments role summary (step 15), type sizes (step 14), the pop-ups' markup (steps 17 to 27), and the database rules.
//   - Ships on top of v0.3.142 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.142 (2026-11-25) — Staff tab: row actions in a menu, quiet status chips, one toolbar (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (step 9): each Work logs entry has one ⋯ button (Admin) that opens the action sheet: Clock out (open shifts only, first), Edit, Select, Delete. Edit shows as unavailable, with the reason, once the edit window has closed. An absence outside the edit window keeps a single delete icon. The tick boxes (and Select all) show only while selecting: Select in the toolbar or in an entry's menu turns them on; Done, Cancel on the selection bar and every finished bulk action turn them off. "Clock out" is no longer inside the date cell (the Active shifts banner keeps its own button). Payments: a paid row's edit and delete buttons are one ⋯ button (Edit, Select, Delete), and its tick boxes and Select all paid show only while selecting.
//   - CHANGED (step 10): statuses are small outlined chips with the word always shown: On shift, Overtime (was OT), Pending, Rejected, Paid, Partial, Unpaid, Absent, On leave, Sick day; in Payments also Work, Paid, Tax and Loan; the absences chip in Earnings; the type chip in the Leave log. The per-day row tints and the green open-shift tint are gone; Work logs shows a plain date header above each day (date and number of entries). The subtotal rows are unchanged. The profile pop-up still uses its old badges (steps 17 to 27).
//   - CHANGED (step 11): one toolbar under the views bar. Work logs: search, Period dropdown, Task dropdown (shown when there are two or more tasks), Select (Admin) and Export. Earnings: Period and Export. Payments: Select (Admin) and Export. Leave and Staff list: Export. The period buttons, the blue task buttons and the separate search box are gone from those views. Same period filter, same search, same export as before.
//   - CHANGED (where things went): Export left the More menu. A staff login's More menu was only Export, so the More button is hidden for a staff login. Contracts and Roles & rates have no Export button (it used to export work logs from there).
//   - FIXED: the Staff tab had no --db-* size tokens (only .dash-pro, .invx, .sfl and the bars did), so the v0.3.141 phone rows and the new chips had no size to read. .stx now has them; phone rows are slightly larger than in v0.3.141, as designed.
//   - FIXED: the Staff search boxes showed capitals despite step 5 (the global capitals rule outranked it). Typing and placeholder are now as typed.
//   - NOT CHANGED: what edit, delete, clock out and the bulk actions do, who can use them, the 24-hour edit window, the figures and sums (step 13), type sizes and radii (step 14), empty states (step 15), accessibility pass (step 16), the pop-ups (steps 17 to 27), the Role tag contrast in the light theme, and the database rules.
//   - Ships on top of v0.3.141 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.141 (2026-11-24) — Staff tab: the wide tables become rows on a phone (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (step 8): under 560 px, Work Logs, Earnings, Payments (each person's table) and Leave (balances and recent log) show one row per entry instead of a sideways-scrolling table. Work Logs: person and quantity on the first line, task and a status chip (Active, or Paid / Partial / Unpaid) on the second, then the date and time. Tap a row, or its chevron button, for role, gross, deductions, net, hours, and Qty to date / Net to date. Absence rows have the same shape (person, absence type, date). Payments rows show details and the amount, then the date and a type chip; the running Earned to date, Paid to date and Unpaid are in the tap-open part. Earnings: name and net, role and an absence chip; Total bags, Gross, Deductions and Absence notes open on tap. Leave: name and days left; entitlement, used, sick days, absences and the Log button open on tap. The Work Logs subtotal rows become a label with Qty, Gross, Deductions and Net beside it. Admin keeps the tick boxes (with a Select all above the rows) and the edit and delete buttons, which sit in the opened row.
//   - NOT CHANGED: from 560 px wide the tables are exactly as before, with every column. The tick boxes and the edit / delete buttons are still always there (step 9 moves them into a menu), the row tints stay (step 10), and the filter, the sums and the subtotals are the same.
//   - Small wording: the Payments chips "WORK" and "PAYMENT" are now Work and Payment.
//   - Ships on top of v0.3.140 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.140 (2026-11-24) — Staff tab: fewer summary boxes, no explanation note (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (step 7): Work Logs no longer shows the grey note that explained the "Cum." columns; the columns are now called Qty to date and Net to date. Its two tiles (Total qty and Net for the period) stay: they are the headline figures, and nothing else was shown there to fold.
//   - CHANGED (step 7): Payments shows one tile per person, the unpaid balance (or Fully paid). Total earned and Total paid moved into a collapsed "More figures" fold under it. Same figures, same sums.
//   - NOT CHANGED: the totals themselves (step 13), the tile look and sizes (step 14), and the Payment summary by role table.
//   - Ships on top of v0.3.139 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.139 (2026-11-24) — Staff tab: sentence case, and one slim header (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (step 5): the Staff tab's views show sentence case. Column headings, section headings and field labels are no longer forced to capitals or letter-spaced inside the tab, and the search boxes keep what you type. Status and type words are now Active, Salary, Absent, On leave, Sick day, Tax, Loan, Paid, Partial, Unpaid, Total earned, Total paid, Unpaid balance, Fully paid, Instalment withheld and Run #. Columns: Cum.Qty is Qty to date, Cum.Net is Net to date, Deduct is Deductions, and in Payments Cum.Earned and Cum.Paid are Earned to date and Paid to date. The note under Work Logs uses the new names.
//   - CHANGED (step 6): the tab has a slim header: "Staff" (or "My staff record") on the left and the number on shift on the right. It reads the same open-shift list as the Active shifts banner (_staffOpenShifts), so they cannot disagree. A staff login counts only their own shift.
//   - NOT CHANGED: the pop-ups and the printed pages (steps 17 to 27), the check marks in the Paid chips, the other capitals on the profile pop-up (its session rows share the Absent / On leave / Sick day words), and the Work Logs note and summary boxes (step 7).
//   - Ships on top of v0.3.138 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.138 (2026-11-24) — Staff tab: Roster merged into the Staff list, and no emoji (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (step 3): the Roster view is gone. The Staff list is now one view: a toolbar (search by name, role or phone; a Role dropdown when two or more roles have staff), one line of counts (people, active, suspended, inactive) and one row per person with the name, a status chip (Active, Suspended, Resigned, Terminated), role, phone and the unpaid amount. Tap a row to open the profile. A person with two roles is one row (before, they were listed under each role), and staff with no role now appear.
//   - CHANGED (step 3): Admin gets a menu button on each row with the status actions Roster had: Suspend, Mark as resigned, Terminate (active), Reinstate and Terminate (suspended), Reinstate (resigned or terminated). Each still opens the same date / reason pop-up. A Manager sees the rows and the profile, as before.
//   - NOT CHANGED (step 3): the figures. Unpaid is the Staff list's own sum (net earned over all logs, minus payments and the loan pool); step 13 checks it against Work Logs and Payments. Export as PDF still prints the staff list. A saved Roster view opens the Staff list.
//   - CHANGED (step 4): the emoji are out of the Staff tab's views: delete and edit buttons, Clock Out, the active-shift banner and chip, note and reference icons, the search box, Tag Stock, Wage Disclaimer, Generate Payslip, card titles, the leave notice, the Contract and Roles & Rates notices, the Range button and the Gang split line, plus the Contracts view (View / Download, Replace, Upload, Delete, the On file / Missing chip, History), the Roles & Rates editor and the Payments selection bar. The sync chip at the top of every tab is shared by all tabs and keeps its symbols. Each is now one of the dashboard's line icons or nothing, and icon-only buttons have a label. Pending and Rejected chips and the Edit selected / Delete selected bar use the icon form.
//   - CHANGED (wording): five pop-up messages that said "check the roster" now say "Check the Staff list".
//   - NOT CHANGED: capitals and the other wording (step 5), the pop-ups (steps 17 to 27), the check mark in Paid chips and the arrows between dates.
//   - Ships on top of v0.3.137 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.137 (2026-11-24) — Staff tab: the sub-tabs are behind a views bar (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: the Staff tab used to show 10 pill buttons in four labelled groups (Work, Pay, People, Reports). It now shows the same slim bar as Inventory and Commodity: the name of the view you are in and a menu button that opens a sheet with the views in the same groups, the current one ticked. From 560 px wide the bar also shows a row of the main views (Work logs, Leave, Earnings, Payments, Staff list), plus the current view if it is another one.
//   - CHANGED: Role history (Admin) and Productivity (Admin and Manager) open pop-ups, not views, so they are action rows under Reports in the sheet, with no tick. Their old buttons are gone from the page.
//   - CHANGED: the bar's text sizes and corner radii now come from the dashboard's tokens on the bar itself (.vbar, .abar-m), because the Staff tab is not wrapped in the Inventory page class. This also gives the v0.3.136 More button its intended text size.
//   - NOT CHANGED: what any view shows; who sees it (a staff login still sees My logs, My leave, My earnings, My payments and My contract only, and never lands on Roster, Staff list or Roles & rates); the tab ids stab-* and the STAB value; Roster and Staff list are still two views (step 3 merges them).
//   - Ships on top of v0.3.136 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.136 (2026-11-24) — Staff tab: the action buttons are behind a More menu (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: the Staff tab used to open with up to 12 buttons (Admin), 7 (Manager) or 2 (staff login). It now shows Clock in, Pay (not for a staff login) and a More button that opens a sheet: Record work (Bulk clock in, Bulk clock out, Log work manually, Bulk log, Gang split), Pay (Bulk pay, Payroll, Advances), People (Add staff) and Export as PDF.
//   - NOT CHANGED: what any action does; who sees it (Bulk clock out, Bulk pay, Payroll, Advances and Add staff stay Admin only; a staff login sees Clock in and Export only); the Payroll plan lock (shown in the menu); the sub-tabs, which are the next step.
//   - Ships on top of v0.3.135 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.135 (2026-11-24) — Inventory and Commodity: empty states and an accessibility pass (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (empty states): a Received or Issued view with nothing in the period shows one plain sentence and one button (Receive stock / Issue stock) in the dashboard's empty-state card, instead of a bare table row. The button presses the real + Receive / + Issue button. Commodity with no commodity defined shows "No commodities added yet." and an Add a commodity button (Admin) or a note to ask an Admin, in place of the large icon and heading.
//   - FIXED: the old "No commodities defined" block sat outside the Inventory / Commodity wrapper, so the v0.3.134 classes did not reach it; the new one is inside it.
//   - CHANGED (accessibility): the dashboard's contrast colours now apply to the whole tab (every text colour reaches 4.5:1 on a card in both themes); + Receive, + Issue and the empty-state button show a keyboard outline; the row menu button is 44 px; tick boxes are larger. The menu buttons already had labels, aria-expanded, a 44 px area and Escape to close (v0.3.122 / v0.3.123).
//   - NOT CHANGED: other empty rows (stock counts, transport, batches), what any button does, and the database rules.
//   - Ships on top of v0.3.134 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.134 (2026-11-24) — Inventory and Commodity: the dashboard's text sizes and corner radii, styles in named classes (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (sizes): both tabs now use the dashboard's five text sizes (15 / 17 / 19 / 23 / 31 px) and two radii (card 12, control 10) through the same --db-* tokens. The 11 to 40 px mix inside the views is snapped onto that scale; bars and pill shapes keep their own radius, and the large empty-state icon is left for the next step.
//   - CHANGED (code): repeated inline styles in the views of both tabs are named .iv-* classes under .invx; a style that holds a computed value stays inline. Nothing outside the two tabs uses these classes.
//   - NOT CHANGED: what any button, figure or filter does, and the database rules.
//   - Ships on top of v0.3.133 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.133 (2026-11-24) — Inventory and Commodity: search, period and export in one toolbar (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (toolbar): under the views bar there is now one toolbar instead of three separate blocks. It holds the search box (only in the four views that list entries: Inventory Received and Issued, Commodity Received and Issued), the Select button (Admin, same four views), a Period dropdown (Daily, Weekly, Monthly, Yearly, All, Range) and Export. On a phone the search has its own row and the other controls sit on the next row. All controls are 44 px tall and have labels; the Range dates show under the toolbar as before.
//   - CHANGED (where things went): the period buttons are the Period dropdown; the search box left each view and is in the toolbar; Export left the More menu and is the Export button. The Stock count, Summary, Sales and finance views get the toolbar without a search box.
//   - NOT CHANGED: what each control does (the same search, the same period filter, the same PDF export and its plan check), the + Receive, + Issue and More buttons, and the period buttons on the Staff and other tabs.
//   - Ships on top of v0.3.132 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.132 (2026-11-24) — Inventory and Commodity: statuses as quiet chips with words (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (chips): condition (Good, Damaged, Rejected), credit (Paid, Partial, Credit), Void and Refund, and the type of an internal issue are small outlined chips with the word always shown, instead of filled capital-letter pills. The colours are the dashboard's, with the same light-theme contrast fixes.
//   - CHANGED (expiry): the date is plain text, with Expired, Expires today or Expires soon beside it when it matters. Same day rule and warning days as the dashboard and the Expiry screen. A rejection reason now shows in the note under the item.
//   - NOT CHANGED: the customer history pop-up and the other screens, and anything in the database rules.
//   - Ships on top of v0.3.131 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.131 (2026-11-24) — Inventory and Commodity, Received and Issued views: one menu button per entry, tick boxes only while selecting (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (entry buttons): the edit and delete buttons of each entry are one ⋯ button. It opens the same sheet as the action menu, titled with the item or batch: Edit, Select and Delete (Admin), plus Print receipt on an Inventory issue and Trace batch or lot origin on a Commodity issue. Edit shows as unavailable, with the reason, once the edit window has closed. Where a user has one action on an entry (staff: print receipt, trace), it stays a plain icon button as before.
//   - CHANGED (tick boxes): they are hidden until you choose Select (a button beside the search box; Admin only) or Select in an entry's menu. While selecting, the boxes and Select all show, and the button reads Done. Done, Cancel on the selection bar, and any finished bulk edit or delete leave selecting and clear the ticks. The tick boxes of other screens are unchanged.
//   - CHANGED (small): the empty heading over the actions column now says Actions for screen readers. On a phone the ⋯ button sits with the other details, under the arrow of an entry.
//   - NOT CHANGED: what edit, delete, print receipt, trace and the bulk actions do, who can use them, the 24-hour edit window, the Summary, Sales and other views, and anything in the database rules.
//   - Ships on top of v0.3.130 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.130 (2026-11-24) — Inventory and Commodity, Issued view: the same layout as the Received view (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (entries): each issue is one row like a received entry. On a phone (under 560 px): item or batch, quantity, date and time, status; tap the row (or its arrow button) for the sale value and price each, the running total and the buttons. From 560 px the table is shorter: Inventory 8 columns (Admin) or 7, down from 11 or 10; Commodity 9 (Admin) or 6, down from 13 or 12.
//   - CHANGED (customer, notes, transporter): the customer (or who an internal issue went to) and the notes sit under the item name, the way the supplier does on Received; on Commodity the transporter sits under the batch. Price and sale value share one column, as cost and stock value do on Received.
//   - CHANGED (boxes): the boxes before the table are now two tiles (Issued this period with its entry count; Sales this period, only where prices exist, and for Admin on Commodity) and a "More figures" fold with the all-time issued and sales figures. The Commodity "Balance remaining" box and the formula strip are gone: the stock figure is the header's. The outstanding-credit card on Inventory is now a fold with the amount owed in its title; its table is unchanged.
//   - FIXED: the Payment heading on the Commodity Issued table sat over the wrong column, and a non-Admin user's Inventory Issued table had one more column of data than headings. Both tables now have one heading per column.
//   - NOT CHANGED: how an issue is saved, edited, deleted or traced, the Received, Summary and Sales views, the edit and delete buttons per row (the row menu is a later step), and anything in the database rules.
//   - Ships on top of v0.3.129 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.129 (2026-11-24) — Dashboard: the commodity figure is the one stock figure (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (dashboard, Commodities overview card): "In stock today", the bar, "Received" and "Issued" now come from the same calculation as the Commodity tab header and the till: received - issued - sold + returns, approved entries only (comBatchBook via _comTotals). Before, the card added every entry, pending ones included, and ignored returns, so it could differ from the tab. "Issued" is what has gone out for good (issued + sold - returned to stock), so Received - Issued = In stock on the card, and the 90% / Out of stock flags follow it.
//   - CHANGED (dashboard, alerts): the "Negative balance" alert for a commodity uses the same figures, so it appears exactly when the tab and the card show a negative stock.
//   - CHANGED (dashboard): it now runs the legacy maize migration (as the Commodity tab already did on open), because the one calculation reads the commodity lists only; an account that still held old maize rows in the legacy lists would otherwise show nothing until the tab was opened.
//   - NOT CHANGED: the stock value (still the latest unit price × stock), today's in and out, the Commodity Summary view (it still adds every entry), the General inventory table, and anything in the database rules.
//   - Ships on top of v0.3.128 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.128 (2026-11-24) — Inventory and Commodity, Received view: one stock figure, fewer boxes, entries as rows on a phone (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (one stock figure): the header figure of both tabs is worked out one way, the way the dashboard and the till do it: received - issued - sold + returns, approved entries only (Inventory: genStock summed over the dashboard's item names; Commodity: comBatchBook(...).total()). Pending entries and rejected goods are no longer in it. The "Balance remaining" box is gone, so the figure is shown once.
//   - CHANGED (summary boxes): up to 11 boxes before the table are now two tiles (Received this period with its entry count; Purchases this period, shown only where prices exist, and for Admin on Commodity) and a "More figures" fold: received, issued and sold, returned to stock (when there are returns) and, where prices exist, purchases, sales, profit and stock value. The all-time received and issued totals now follow the same rule as the stock figure, so received - issued and sold + returned = in stock. On Inventory the Financial overview card now shows on the other views only; its figures are in the fold.
//   - CHANGED (entries): on a phone (under 560 px) each entry is one row: item or batch, quantity, date and time, status; tap the row (or its arrow button) for price, stock value, good and damaged, expiry, running total and the edit and delete buttons. From 560 px the table has fewer columns: Inventory 10 (Admin) or 8, down from 12 or 11 (cost and price share one column, good and damaged share one, condition and payment share Status); Commodity 8 for Admin, down from 10 (unit price joins stock value, running cost joins running total), and 5 for everyone else, as before. Column "Item cum." / "Cum.Rec" is now "Running total". Search, tick boxes, select all, bulk edit and delete, and the CSV export work as before.
//   - NOT CHANGED: the Issued view, the Summary, the dashboard's own commodity figure (it still adds all entries, pending included), how an entry is saved, and anything in the database rules.
//   - Ships on top of v0.3.127 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.127 (2026-11-24) — Inventory and Commodity: the same slim header on both tabs (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (Inventory): the green-bordered header card is one slim bar: the title on the left and the stock figure on the right in normal text colour (it is red only when stock is below zero). The line under the title is gone.
//   - CHANGED (Commodity): the tab now has the same bar. The commodity picker is the title: a dropdown when there is more than one commodity, plain text when there is one. The figure is received minus issued for the chosen commodity, with its unit.
//   - CHANGED (look): the bar uses the dashboard's sizes (15 / 19 / 23) and corner radius (12, 10 for the dropdown), and the dashboard's light-theme contrast colours. Scoped to a new class (invx-hd), so no other screen changes.
//   - NOT CHANGED: how the figures are worked out (the Inventory figure still adds every entry and the Commodity figure still follows its Summary; one shared calculation is a later step), the Actions grid, the view tabs and everything below the header.
//   - Ships on top of v0.3.126 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.126 (2026-11-23) — receipts and slips: larger text and more line spacing (index.html + pos.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (the till's receipt, void/refund slip and X/Z report; the main app's sale receipt, till-sale receipt and void/refund slip; the subscription payment receipt): text is about 80% larger (20%, then another 50%) and the line spacing is 1.4 (main app) and 1.55 (till), up from the browser default (about 1.15) and 1.35. TOTAL is now larger than the body text. The amount box grows for large figures instead of overflowing. The logo stays centred.
//   - CHANGED (paper height): a receipt, slip or report is at least 100 mm tall, so a short one still prints on a 100 mm strip (browser print and Save as PDF; the picture and text prints to RawBT or Bluetooth trim or feed on their own).
//   - NOT CHANGED: the layout, alignment and wording, the big THANK YOU (same size as before; the RECEIPT title grows with the rest), the ESC/POS text print, the A4 documents, ID cards, labels, database rules.
//   - Ships on top of v0.3.125 (sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.125 (2026-11-23) — Inventory and Commodity: no emoji and no ALL CAPS in every view of both tabs (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (views finished): Sales history, Stock count, Item names and Summary (Inventory); Variance, Summary and Transport (Commodity); and Profit & loss, Margin, Cash flow and Budget vs actual (both). Every emoji in them is a line icon from the dashboard set or plain words, and every ALL-CAPS word is sentence case: Paid, Partial, Credit, Exact, Over, Short, Adjusted, Void, Refund, Day total, Total income, Gross profit, Net profit, Net cash flow, Below cost, No cost, Est., "Other (type below)", "+ Add" and the rest. The Title Case labels, stat labels, table headings and card titles are sentence case too ("Today closed out", "Period summary", "Cost of goods sold breakdown", "Cash in breakdown", "Set budget target").
//   - CHANGED (small): the worker emoji before "Labour" on the Budget screen is gone; the red / yellow / green circles in the variance key are coloured dots; the transport status is Delivered, In transit or Scheduled; the upgrade note on a locked Sales history and the empty Budget screen use a line icon; one icon added to the dashboard set (info).
//   - CHANGED (shared pieces, switched on from these two tabs only): the bulk "Edit selected / Delete selected" bar, the Range period button, the stock-cover badge (alert icon) and the badges. Staff logs, the dashboard and every other screen still use the old form of the bar and button.
//   - CHANGED (helpers drawn inside these views): the sync chip at the top of both tabs (alert, clock and tick icons instead of 📵 ⚠️ ☁ ✅), the lock card shown on P&L, Margin, Cash flow and Budget when the plan does not include them, the Import / Export / Labels buttons and the search box of Item names, and the labour cards (Labour cost per bag, Labour budget). Each keeps its old form for the screens outside the two tabs.
//   - CHANGED (Commodity): the commodity's own icon is also gone from the Commodity summary title (as in the picker and the heading since v0.3.123).
//   - NOT CHANGED: the receipt-number search box keeps capitals (receipt numbers are capitals); item names typed in Item names are still turned into capitals as you type (that is how they are stored: a separate decision); the pop-ups opened from these views (Receive, Issue, Stock count, Manage, Prices and so on) and every screen outside the two tabs; what any view shows; database rules.
//   - Ships on top of v0.3.124 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.124 (2026-11-23) — Inventory and Commodity: sentence case instead of ALL CAPS, and the emoji that were left in the Issued view (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (scope): both tabs are now wrapped in one scope class (invx), so the rules below reach every view inside them and no other screen.
//   - CHANGED (look, whole tabs): table headings, section headings ("Actions") and the stat labels no longer force capitals or letter spacing. The search box shows what you type as you type it.
//   - CHANGED (words, Received and Issued views of both tabs and the two headers): the status badges are Paid, Partial, Credit, Full credit, Good, Damaged, Rejected and Pending (was PAID, PARTIAL, CREDIT, FULL CREDIT, GOOD, DAMAGED, REJECTED, PENDING), Void and Refund on a return, the "Commodity:" label is plain, and the Title Case labels are sentence case: General inventory, Financial overview (all time), Cumulative purchases, Total received, Balance remaining, Period issued, All-time cumulative, Purchase price, Stock value, Date & time and the rest of the table headings, the key lines under the Commodity tables, "Outstanding credit / debts", "No commodities defined", "Add commodity", "Maize handling".
//   - FIXED (step 3 leftovers in the Issued view): the label on an internal issue (for example "Staff use") had its own emoji in front, and the filter row had two (Internal, Sales); the return chip had an arrow, and so did the receipt chip on a returned item (now "Return R-0012"). All of them are plain words now. The emoji are still stored in Settings and still show in the issue pop-up.
//   - CHANGED (badges): the Pending and Rejected badges have sentence case only in these four views; other screens keep PENDING and REJECTED.
//   - NOT CHANGED: the group labels STOCK, SALES, FINANCE no longer exist in these tabs (the views menu from v0.3.123 has them in sentence case); the other views of the two tabs (Stock Count, Item Names, Sales History, Variance, Summary, Transport, P&L, Margin, Cash Flow, Budget) lose the forced capitals from the style rules but their own ALL-CAPS words and emoji are still there; the bulk Edit / Delete bar and the period buttons; every other screen; database rules.
//   - Ships on top of v0.3.123 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.123 (2026-11-23) — Inventory and Commodity: the sub-tabs behind a menu, no emoji (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (views bar): the 11 pill tabs of Inventory and the 8 of Commodity are one slim bar: the name of the view you are in (for example "Received stock") and a menu button (named "All views"). The button opens the same bottom sheet as the More button, with the views in their groups (Inventory: Stock, Sales, Finance; Commodity: Stock movement, Finance), the current view marked with a tick and aria-current, and the lock kept on Sales history and Till when the plan does not include them. Till still opens the till (it is not a view) and is still hidden in the Play build.
//   - CHANGED (wide screens): from 560 px wide the bar shows the main views as one row of tabs (Inventory: Received stock, Issued, Stock count, Summary; Commodity: Received, Issued, Variance, Summary), plus the current view when it is another one, and the menu button for all of them.
//   - FIXED (colour): the selected tab was blue, except P&L and Margin (green), Cash Flow (blue) and Budget (amber). The selected view is now one colour, the accent green, in the bar and in the menu, and says so in words as well (aria-current).
//   - CHANGED (no emoji): in the Inventory and Commodity tabs' header, card titles, Received and Issued views (both tabs): the tab names, the Inventory title and Financial Overview, Received Stock Overview, All-Time Cumulative, the search boxes (an icon inside the box; the placeholder is plain text), the supplier and notes lines, the edit, delete, print-receipt and trace buttons (each with a name for screen readers), the rejected label, the pending and rejected badges, the customer name, Outstanding Credit / Debts, the two key lines under the Commodity tables (the coloured words stay) and the empty Commodity screen. Three icons were added to the dashboard set: edit, trash and search.
//   - CHANGED (Commodity): a commodity's own icon is no longer shown in the Commodity picker or in the "Handling" heading, as on the dashboard since v0.3.114. It is still stored and still shows in Settings.
//   - NOT CHANGED: what every view shows, the tabs' ids, GTAB / MTAB and every link into them (dashboard alerts, the header menu), who sees what, the other views (Stock Count, Item Names, Sales History, Variance, Summary, Transport, P&L, Margin, Cash Flow, Budget) which still have emoji, the bulk Edit / Delete bar and the period buttons (shared with other screens; step 9 and 11), the Staff, Contacts and every other screen, database rules.
//   - Ships on top of v0.3.122 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.122 (2026-11-23) — Inventory and Commodity: the action buttons move behind a menu (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (Inventory): the Actions grid of up to 13 buttons is now two buttons, + Receive and + Issue, and a "More" button with a menu icon. The menu opens as a sheet from the bottom, in groups: Count (Stock count, Scan count), Bulk entry (Multi receive, Scan receive, Multi issue), Stock tools (Expiry, Reorder, Transport), Setup (Manage, Prices) and Export (Export as PDF). A group with nothing in it for the signed-in role is left out.
//   - CHANGED (Commodity): the grid of up to 8 buttons is the same two buttons and "More". Its menu has Count (Stock count), Bulk entry (Multi receive, Multi issue), Setup (Manage, Prices) and Export (Export as PDF).
//   - CHANGED (look): the menu items have the flat line icons of the dashboard (no emoji), sentence case and a short line saying what each one does. Eight new icons were added to the dashboard icon set (menu, scan, clipcheck, layers, truck, sliders, tag, close); no existing icon changed.
//   - CHANGED (keyboard and screen readers): the More button is named "More actions" and says whether the menu is open (aria-expanded). The sheet is a dialog; focus moves to its first item, Tab stays inside it, Escape closes it, and focus goes back to the More button. Every menu row is at least 52 px tall. Back (the phone's back gesture) and a tap outside the sheet close it, as for every other pop-up.
//   - NOT CHANGED: what each action does (same functions), who sees what (Reorder: Admin and Manager; Manage and Prices: Admin only), + Receive and + Issue (same buttons and ids), the sub-tabs, the period buttons, the header and summary boxes, the tables, every other screen, database rules. Steps 2 to 14 of the Inventory and Commodity plan (sub-tab menu, emoji, capitals, header, stock figure, boxes, tables, row menu, chips, toolbar, sizes, empty states, accessibility check) are not in this version.
//   - Ships on top of v0.3.121 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.121 (2026-11-23) — main dashboard: empty and loading states, accessibility (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (empty state): with no commodities the dashboard says "No commodities added yet." and, for an Admin, shows one button, "Add a commodity", which opens the same Manage Commodities box as Settings. Anyone else sees "Ask an Admin to add them." (only an Admin can add commodities).
//   - CHANGED (loading): the Sales today tile and the Till today card used to show a false "0 sales" / "No shift is open" for a moment while the sales ledger and the shift records were read from the phone. They now show grey placeholders instead, on top of the real content (nothing moves). A placeholder never stays longer than 4 seconds from the first paint of the dashboard: the CSS swaps it out by itself, so a failed or empty read cannot leave one on screen. Only till users (Admin/Manager with the till feature) ever see them; the Open till button works throughout. No motion with "reduce motion" on.
//   - CHANGED (not by colour alone): a commodity with nothing left now says "Out of stock" beside its figure, and one that is 90% or more issued says "Nearly all issued" (the red figure and the amber bar said it only in colour). Each alert says its severity in words for screen readers ("Urgent:", "Act soon:", "Needs review:"). The inventory table's Out / Low / OK words, the alert titles and the trend text were already words.
//   - CHANGED (contrast): inside the dashboard only, red text is lightened in the dark theme (4.16:1 -> 5.5:1 on a card) and the muted, amber and green text is darkened in the light theme (3.5 / 3.7 / 4.5:1 -> 5.5 / 5.7 / 5.4:1), so every dashboard text colour reaches 4.5:1 (WCAG AA) on a card in both themes, and the light green button now has 5.1:1 text. Other screens keep the shared colours.
//   - CHANGED (keyboard): "Reorder list" and "+ N more · open Stock" in the Till today card were clickable divs, which the keyboard could not reach; they are buttons now, with the same green focus outline as the other dashboard buttons. The "View all alerts" button now names the list it opens (aria-controls).
//   - NOT CHANGED: the figures, which commodities and items show, the alert rules, every other screen, the shared colours, database rules. Ships on top of v0.3.120 (pos.html, sales.js and shifts.js as in v0.3.118).
// Previous version: v0.3.120 (2026-11-23) — main dashboard: slim top bar, lighter commodity cards (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (top bar): the welcome box is now a slim bar: the company name, then the date in normal case (and the place, when set) on the left; the user name with a small role label on the right. The "Signed in" caption is gone. The day of the month has no leading zero ("3 December", not "03 December").
//   - CHANGED (commodity cards): each card now reads "In stock today" and one figure (23 px, not 31 px extra bold) with the unit beside it, the stock value as a quiet line, and a thin neutral bar. The two boxes (Total received, Total issued) and the "Issued vs received" heading are gone: the same numbers are in the one line under the bar ("Received N unit", "Issued N · P%"). The figure is left-aligned like the other cards.
//   - CHANGED (bar colour): the bar is grey. It turns amber when 90% or more has been issued and red when nothing is left (it used to go amber at 60% and red at 90%, so most commodities were coloured most of the time).
//   - NOT CHANGED: the figures, which commodities show, the inventory table, every other screen, database rules. Ships on top of v0.3.119 (and v0.3.118's pos.html, sales.js and shifts.js).
// Previous version: v0.3.119 (2026-11-23) — main dashboard: inventory balances as a table (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (inventory balances): each item was a block that showed its balance twice (top right and in a "Balance" line) with a progress bar. It is now one row of a table: Item, In, Out, Balance, Status. The Status is a word as well as a colour: Out (nothing left, red), Low (amber), OK (green). Reserved and Available show in small print under the item name, only for items that have a reserved quantity. The bar is gone.
//   - CHANGED (Low): an item with a minimum stock set is Low when it is at or below that minimum, the same rule as the Low stock tile and alerts. An item with no minimum set is Low under 5, as before.
//   - NOT CHANGED: the figures (genStock), the order of the items, the "Opening + Received − Issued = Balance" line, the commodity cards (they keep their bar), every other screen, database rules. Ships on top of v0.3.118 (shifts.js, sales.js and pos.html as in that version).
// Previous version: v0.3.118 (2026-11-23) — shifts.js follows the same date rule (index.html + sw.js + shifts.js; no new file, NO database RULES change)
//   - CHANGED (shifts.js): its three fallback date rules (used only when a caller passes no dateOf; index.html and pos.html always do) were still the UTC date. They now use the device's own date, like the rest of v0.3.117. A shift that runs across midnight now sells on two dates (it used to be across 02:00 Zambia time); the shift is still listed on the one day it was closed.
//   - CHECKED: Shifts.dayReport's net total and sale count are the same sums the dashboard's "vs yesterday" line now works out from the ledgers (sales less returns made that day; a digest counts its n).
//   - NOT CHANGED: everything else in v0.3.117 below (ship it together), saved records, database rules. returns.js has still not been checked.
// Previous version: v0.3.117 (2026-11-23) — "today" follows Zambia time; the "vs yesterday" line no longer depends on shifts.js (index.html + pos.html + sales.js + sw.js; no new file, NO database RULES change)
//   - FIXED (dates): the app's date was the UTC date, so from 00:00 to 02:00 in Zambia "today" was still the previous day (sales, receipts, the till, the dashboard and the close-out all showed yesterday's date). It is now the device's own calendar date (a phone set to Zambia time is UTC+2). The same rule is used by index.html (today(), the sale / return / shift ledgers' dateOf, the stock-take stamp), pos.html and sales.js, so a sale and its Sales History row always land on the same day.
//   - FIXED (print period): "This month", "Last month", "This quarter" and "This year" in the print-period box and the assistant's date ranges started or ended one day early in Zambia (a local midnight turned into the UTC date). They now use the local date.
//   - FIXED (yesterday): the dashboard's "Up / Down N% vs yesterday" line now works out both days straight from the sale and return ledgers (the same sums as Sales History) instead of calling shifts.js. If the ledger has not been read from this device yet, the line is left out, so an empty list is never shown as "No sales yesterday". If shifts.js ever fails, the Sales today tile still shows (from the ledgers).
//   - NOT CHANGED: records already saved keep the date they were saved with (a sale made between 00:00 and 02:00 before this version stays on the earlier day), nothing is moved, database rules, what any button opens. shifts.js and returns.js are not part of this version; they take their date from the dateOf that index.html and pos.html pass in.
// Previous version: v0.3.116 (2026-11-22) — main dashboard: shorter alerts, one main action, headline numbers first (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (alerts): the alert box lists the worst first (stock or money wrong, then approvals, then act-soon), folds alerts of one kind into one row ("Low stock — 5 items" with the first three names) and shows three rows. "View all N alerts" opens the full list, "Show fewer" closes it. Every alert has one short button that goes to the fix (Review count, Open stock, Reorder list, Write off, View batches, Review). The "→" links inside the messages are gone: the buttons replace them. Item names in alert titles are now escaped.
//   - CHANGED (quick actions): two columns on a phone (four from 560 px wide), icon beside the label, quiet buttons. "Open till" is the one filled button (in the Till today card when that shows; otherwise the full-width button at the top of the quick actions). Without the till feature it stays a plain wide button with the lock.
//   - CHANGED (numbers): the row of tiles now sits right under the header and leads with Sales today (net, number of sales, and "Up/Down N% vs yesterday"), then Low stock (red if something is at zero, amber if low), then the commodity tiles (hidden when no commodity is set up), stock entries and staff logs. The Till today card no longer repeats Net sales today when the tiles show it. Money on the dashboard has thousands separators and no ".00" when there are no cents.
//   - NOT CHANGED: what each button opens, the figures themselves, the status banner, the period buttons, the staff and cashier home screens, every other screen (zm() is unchanged everywhere else), database rules.
// Previous version: v0.3.115 (2026-11-22) — main dashboard: one accent colour, fixed text sizes and corner radii, styles moved into classes (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (colour): the dashboard uses one accent (green) for its icons, links and main button. Cards and tiles lose the green/amber/blue/purple borders and numbers; figures are neutral. Red and amber now appear only for real warnings: an empty or low balance, a negative or short figure, an expiring or expired batch, an old open shift, and the alert icons (red = stock or money is wrong, amber = act soon, green = a task waiting).
//   - CHANGED (size and shape): five text sizes (15 / 17 / 19 / 23 / 31 px) and two corner radii (12 px cards, 10 px buttons and boxes) replace about eleven sizes and four radii. Cards are flat (no shadow). The "Issued vs received" bar now has a visible track.
//   - CHANGED (code): the dashboard's inline styles are now classes (.db-card, .db-tile, .db-qa-b, .db-al ...), all in one block at the end of the stylesheet and all scoped to .dash-pro. Only the bar widths stay inline (they come from the data). The old coloured quick-action styles (.qa-btn-*) were removed.
//   - NOT CHANGED: what the dashboard shows and does (same figures, buttons and handlers), the status banner, the period buttons, the staff and cashier home screens, every other screen, database rules.
// Previous version: v0.3.114 (2026-11-22) — main dashboard: no emoji, sentence case instead of ALL CAPS (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: on the admin/manager dashboard the emoji (alerts, quick actions, card titles, till card, recent activity, books) are now small flat line icons, and the forced capitals are gone: alert titles, the "N alerts need attention" heading, section headings, tile labels, the date line, the user name and role tag, IN/OUT/BAL/RSRV/AVAIL (now In / Out / Balance / Reserved / Available) and "UNITS IN STOCK AS AT TODAY" (now "In stock today (unit)"). Commodity and item names show as they were typed. Title-case labels on the dashboard are now sentence case.
//   - FIXED: "1 ALERT REQUIRE ATTENTION" and "2 ENTRYIES AWAITING APPROVAL" now read "1 alert needs attention" and "2 entries awaiting approval".
//   - NOT CHANGED: the status banner at the top (online / trial / offline: shared by other screens), the staff and cashier home screens, every other screen, the Display Preferences list, stored data (a commodity's chosen icon is kept, it is just no longer shown on the dashboard), database rules.
// Previous version: v0.3.113 (2026-11-22) — sign-in screen: removed the "general-purpose tool" sentence under the Terms checkbox (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: the line "I understand this is a general-purpose tool and all data I enter is my responsibility." no longer shows under the Terms of Service / Privacy Policy checkbox. The unused .au-check-sub style was removed with it.
//   - NOT CHANGED: the checkbox itself and how it is checked, the Terms of Service and Privacy Policy pop-ups (their wording is the same), every other screen, database rules.
// Previous version: v0.3.112 (2026-11-22) — no emoji on the sign-in, sign-up and recovery screens (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: the messages and buttons on Sign in, Create account (including the "Before you continue" notice) and Account recovery no longer start with an emoji: terms not accepted, wrong username or password, too many attempts, no account data, cannot reach the server, account on a different shop, "Verifying…", "Restoring data…", fingerprint messages, the free-trial welcome and the password-reset pop-up. The wording is the same.
//   - NOT CHANGED: every screen after sign-in (a few pop-ups there still carry an emoji), the license and trial banners, the blocked-account screen, IDs, function names, database rules.
// Previous version: v0.3.111 (2026-11-22) — sign-in screens say "shop", not "depot" (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: the words on the Sign in, Create account and Account recovery screens: the two lines in the PC side panel ("Set up your shop in minutes", "Smart shop management") and the sign-in message for an account that belongs to a different shop ("different shop", "that shop", "shop admin").
//   - NOT CHANGED: every other screen, the Terms and Privacy text, stored data (including a company's saved name), IDs, function names and code comments, database rules.
// Previous version: v0.3.110 (2026-11-22) — Account recovery screen: same look as Sign in (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: the recovery screen now uses the sign-in look: a plain "Account recovery" heading with one short line, one card, normal-case labels, 48px fields and buttons, one error box, no emoji and no coloured option boxes. When a Recovery PIN and a recovery email are both set, the two ways sit under their own headings with an "or" between them.
//   - CHANGED: the messages on that screen lost their emoji; the "Code sent" message is shown in green and a later error is shown as an error again (before, the box stayed green).
//   - NOT CHANGED: how recovery works (PIN check, email code, lockout after wrong tries, the new password rules), every ID and function name, database rules.
// Previous version: v0.3.109 (2026-11-22) — sign-in screens: the PC side panel uses the landing page's line icons (index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED: on a PC or wide tablet, the left panel of Sign in, Create account and Account recovery now shows the landing page's three points (Works offline, Till on every plan, Any phone or PC) with flat line icons instead of the coloured emoji tiles. The panel is flat (no gradient). Each screen keeps its own title and short line.
//   - CHANGED: the line-icon set moved out of the landing screen so the sign-in screens can use it while the landing page is hidden.
//   - NOT CHANGED: phone layout, every ID and function (sign in, sign up, username check, fingerprint, recovery), database rules.
// Previous version: v0.3.108 (2026-11-21) — the cash drawer opens by itself when cash changes hands (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - NEW: Printer > "Cash drawer (plugged into the printer)": Off (default), standard connection, or the other pin. It sends the ESC p drawer pulse through the printer, so it needs a drawer in the printer's drawer socket and RawBT or Bluetooth printing (the browser print dialog cannot send it). Per device, like the rest of Printer.
//   - NEW: the drawer opens (1) when a sale has cash in it (any cash tendered, also in a split payment), (2) when a void or refund hands cash back, (3) when a shift is opened (the float goes in) and (4) when a shift is closed (the cash comes out). On a sale or a return that prints by itself, the pulse is the first thing in the receipt's / slip's own print job, so RawBT gets one hand-off; otherwise the pulse goes alone.
//   - NOT OPENED: MTN, Airtel, card or credit-only sales, practice sales, reprints, X and Z reports, the receipt preview. An Admin or Manager's Test print also opens the drawer so they can check it; a cashier's Test print does not.
//   - LIMIT: a drawer shuts by hand. The app cannot close it or tell whether it is open (most drawers have no sensor). Pulse timing is 100 ms on / 500 ms off; if a drawer stays shut, try the other pin.
//   - NOT CHANGED: every figure, receipts, slips, reports, the main app's printing (index.html only has its version number changed), database rules.
// Previous version: v0.3.107 (2026-11-21) — X and Z reports carry a barcode, like the receipt (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - NEW: the X report and the Z report end with a Code 128 barcode of the shift number (the "No." under the title), under the closing line and a dashed line, in the same place and size as the receipt's barcode of its number. On screen and in print it is drawn by barcode.js; on a thermal printer (RawBT and Bluetooth) it is printed as a picture.
//   - CHANGED: Settings > Printer, the barcode tick box now reads "Print a barcode at the bottom: the receipt number, or the shift number on X and Z reports". It is the same switch: off means no barcode on thermal receipts and reports. (The void/refund slip has no barcode, as before.)
//   - NOT CHANGED: every figure, the rest of the report, receipts, slips, the day's Z report in the main app, database rules. If barcode.js cannot draw the shift number, the report prints without the barcode, as a receipt does.
// Previous version: v0.3.106 (2026-11-21) — X and Z reports are built like the receipt and the void/refund slip (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - CHANGED (screen and print): the report's head is the receipt's: big bold X REPORT / Z REPORT between double dashed lines, "No. <shift id>" under it, then the till, cashier and dates as centred lines, then the FINAL / READING ONLY tag (and COPY), as the receipt puts its number, date and tag.
//   - CHANGED: amounts have the symbol (K) in its own column with the figure on the right, like the receipt's item lines; the key totals (TOTAL SOLD, NET SALES, TOTAL COLLECTED, CASH EXPECTED) are bold capitals like TOTAL AMOUNT, and the money-collected lines, CASH COUNTED and SHORT / OVER are bold capitals like CASH / CHANGE. Sections are separated by dashed lines and each is kept whole on one page when printed.
//   - CHANGED: items sold read "2x Name" / "6 bag x Name" on one row with the amount (the same line as on a receipt), instead of a bold name with the quantity under it.
//   - CHANGED: the closing is the slip's: signature lines (Z only), a big KEEP THIS REPORT (Z) / READING ONLY (X) and one small line with the shift id.
//   - CHANGED (thermal, RawBT and Bluetooth): the report is now drawn with the same printer kit as the receipt and slip (escposKit): same title size and wrapping, the symbol column, bold capitals for totals, items as the receipt prints them, and the same closing. The COPY mark prints as [COPY], like the receipt's tag line.
//   - CHANGED (wording only): "Offers applied (n)" and "Discounts given (n)" no longer carry ", already off the total" in the label; that sentence is its own small line under the section (the thermal report already worked that way).
//   - NOT CHANGED: every figure, what each report records, who may take or reprint one, the audit entries, the day's Z report in the main app (a full-page A4 document), receipts, slips, payslips, labels, receipt numbers.
// Previous version: v0.3.105 (2026-11-21) — receipts and slips: the lines v0.3.103 / v0.3.104 dropped are back; layout, fonts and sizes unchanged (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - BACK: the unit price under each item ("2 × 185.00") on the till's receipt and void/refund slip (screen, print and thermal) and on the main app's sale receipt, till-sale receipt and void/refund slip.
//   - BACK: the "N items / N units" line under the total of the till's receipt (screen, print and thermal).
//   - BACK: the "Powered by Shop Inventory & Sales Manager" line (with the shop name) at the foot of the main app's sale receipt, till-sale receipt and void/refund slip.
//   - BACK: the full wording "Thank you for your business!" where the receipts only said THANK YOU (till receipt, thermal receipt, main app sale receipt and till-sale receipt). Same big style as before; the thermal title now wraps at half the width (double-width letters), which only matters for a long title like this one.
//   - NOT CHANGED: the template layout, Arial, the sizes, the title, the symbol column, TOTAL AMOUNT, CASH / CHANGE, the barcode, the Z report, payslips, labels, receipt numbers and every figure. Not restored (not asked for): the "PAID - SETTLED IN FULL" box and the initials box.
// Previous version: v0.3.104 (2026-11-21) — receipts and slips follow the receipt template: Arial, large text that fills the paper, a big title, a barcode (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - NEW: the till's receipt, void/refund slip and X/Z report, and the main app's sale receipt, till-sale receipt and void/refund slip share one layout taken from the template: a big bold RECEIPT / REFUND / VOID title between double dashed lines, "2x Name" with the symbol (K) in its own column and the figure on the right, TOTAL AMOUNT, CASH / CHANGE in bold capitals, a big THANK YOU and a Code 128 barcode of the receipt number (drawn by barcode.js).
//   - NEW: every size is a multiple of 1% of the paper's width (never below a readable minimum), so the text fills the paper whatever its width: 58 mm, 80 mm, a phone screen or an A4 page. In print the paper is the whole page.
//   - NEW: the thermal printer prints the same lines with a double-size title and THANK YOU, dashed lines, the symbol column, and the barcode as a picture (Printer settings > "Print a barcode of the receipt number", on by default; Test print shows it).
//   - CHANGED: the unit price ("2 x 185.00") is no longer printed under each item (the template has none); the "N items / units" line and the "Powered by ..." line are gone.
//   - NOT CHANGED: the day's Z report, payslips, staff cards, labels, Books documents and A4 reports (full-page documents), the receipt numbers and every figure.
// Previous version: v0.3.103 (2026-11-20) — one paper style for receipts and slips: the sample receipt on the sign-in page (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - NEW: the till's receipt, void/refund slip and X/Z report, and the main app's sale receipt, till-sale receipt and void/refund slip, all use the sample receipt's look and wording: business name, "Receipt K7F2-000123" on one line, dashed rules, the item name and its amount on one row with "2 × 185.00" under it, "Total" with the symbol (K586.00; lines and payments are plain numbers), the payments and "Change", one footer line. On screen the paper is monospace on cream with a torn edge. The thermal text (RawBT and Bluetooth, and the main app's text style) has the same lines.
//   - CHANGED: no initials box when the shop has no logo (the sample has none); the "N items / N units" line, the "PAID - SETTLED IN FULL" box and the "Powered by ..." footer line are gone from receipts; "SALES RECEIPT / #number" became "Receipt number".
//   - NOT CHANGED: the day's Z report, payslips, staff cards, labels, Books documents and A4 reports (they are full-page documents, not slips), the receipt numbers and every figure.
// Previous version: v0.3.102 (2026-11-20) — Receive stock on the till: the whole Scan Receive form and Save, from the till screen (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - NEW: each scanned item on the till's Receive stock screen is a card with the same fields as the main app's Scan Receive: quantity, cost, damaged, expiry, batch / lot and "Another batch of this item". Below the list: supplier, date received and payment, and the total cost.
//   - NEW: "Save delivery" runs the same checks as the main app (a quantity on every line, damaged not above the quantity), asks once, then the main app opens for a moment, stores the delivery exactly as Scan Receive always does (stock, cost price, Audit line, cloud sync) and brings the till back. No second form, no second question. "Open in main app" is still there for a new product or an unknown code.
//   - WHY THE MAIN APP STILL DOES THE WRITE: received stock lives in DATA.generalInventory, one blob, last write wins, and only index.html writes and syncs it. A till-side write would need a new append-only ledger plus an import in the main app: not done here.
//   - NOT CHANGED: a normal Scan Receive in the main app (its Save still asks "Proceed?"), sales ledger, shifts, sync, database rules, gate.js, sales.js, shifts.js, returns.js.
// Previous version: v0.3.101 (2026-11-20) — Receive stock: scan on the till itself (also with a linked scanner phone) and print the stickers (pos.html + index.html + sw.js; no new file, NO database RULES change)
//   - LIMIT 1 FIXED: v0.3.100 opened the main app's Scan Receive, so a WiFi-linked scanner phone (which feeds the till, not the main app) could not be used. Now the till's "Receive" button opens a Receive stock screen on the till: its scan box / hardware scanner, its camera and a linked scanner phone all add to the delivery (exact barcode, SKU or pack barcode, one scan = one more, the same rule as the main app's _srScan; items with no price can be received; commodities are received in the main app).
//   - The delivery is kept as the SAME unsaved draft the main app keeps (localStorage mdm_srdraft_<install>_<user>, same shape), saved after every scan. "Continue in main app" (manager PIN while a shift is open, like Main app; the open sale is parked) opens Scan Receive with that draft already loaded, without the "continue it?" question, for cost, damaged, expiry, supplier and Save. Close keeps the draft; Discard throws it away.
//   - While Receive stock is open no scan can reach the sale: the sell box, the camera and the linked phone all go to the delivery.
//   - LIMIT 2 FIXED: after Save from the till an Admin gets the same sticker offer as in the main app (items with an in-store barcode, copies = quantity received): "Print stickers" opens the label printer, closing it brings the till back; "Back to till" skips. No offer (not an Admin, nothing to print): back to the till on its own, as in v0.3.100.
//   - NOT CHANGED: a normal Scan Receive in the main app, sales ledger, shifts, sync, database rules, gate.js, sales.js, shifts.js, returns.js.
// Previous version: v0.3.100 (2026-11-20) — Receive stock from the till, first form: the button opened the main app's Scan Receive (v0.3.99 was never released). Its notes: — Receive stock from the till (pos.html + index.html + sw.js; no new file, NO database RULES change). v0.3.99 was never released.
//   - NEW: a "Receive" button in the till's header (Admin and Manager only, hidden for a Cashier). It uses the same manager-PIN rule as "Main app" while a shift is open, parks an open sale, then opens the MAIN APP's Scan Receive straight away.
//   - WHY NOT INSIDE THE TILL: received stock is DATA.generalInventory. The till never writes DATA (one blob, last write wins; its cloud sync and audit belong to index.html), so a second Scan Receive in pos.html would fight the main app. This is the same hand-off Change password uses (sessionStorage mdm_till_sr, like mdm_till_cp).
//   - Save: the delivery is saved exactly as Scan Receive always saves it (stamped, audit line, cost prices), pushed to the cloud now (8 s at most), then back to the till, which reads the new stock on load. Cancel: straight back. Refused (read-only, no permission): the usual message, then back.
//   - CHANGED in a normal Scan Receive: nothing. Only when opened from the till is the barcode-sticker question skipped (stickers stay in the main app).
//   - NOT CHANGED: sales ledger, shifts, sync, database rules, gate.js, sales.js, shifts.js, returns.js.
// Previous version: v0.3.98 (2026-11-20) — Landing page blank with no explanation: a loading screen now shows at once, then names the missing file or the exact start-up error, with retry buttons (index.html + sw.js; no new file, NO database RULES change)
//   - SYMPTOM: the page stayed dark with only the full-screen button. The landing page is hidden until index.html's main script runs, and that script sits behind five plain <script src> downloads (gate, sales, shifts, returns, barcode) that block one after another. On a weak signal, or when the main script threw an error before showLanding(), nothing was drawn and nothing was said.
//   - FIX 1 (index.html): boot splash right after <body>. Shows the app name and a spinner immediately. After 6 s it says which of gate.js / sales.js / shifts.js / returns.js is still missing and shows "Try again" and "Clear saved app files and try again" (service worker + caches only, never the shop's data). If the main script throws before the landing page is up, the splash shows the error text and file:line instead (take a screenshot). The main script removes it with __bootOk() right after showLanding().
//   - FIX 2 (index.html): <link rel="preload"> for the five shared scripts, so they download together instead of one after another.
//   - FIX 3 (sw.js install): the best-effort precache step (manifest, sales, shifts, returns, qrcode, barcode, pos.html, fonts) now has a 20 s limit. A download that hangs on a weak signal used to hold the install, and skipWaiting(), back with no limit. The shell and gate.js are still required first, as before.
//   - NOT CHANGED: fetch rules, the load guard, pos.html, sync, database rules.
// Previous version: v0.3.97 (2026-11-19) — Blank screen on a dead or weak signal, round 2: the start-up waits no longer add up, a script that cannot be had now fails with a message instead of hanging, index.html's guard now covers all four files (sw.js + index.html; no new file, NO database RULES change)
//   - WHY v0.3.96 STILL FAILED (measured, headless Chromium, every request hanging as on a WiFi router with no internet): with everything cached the app took 24 s to start, not 4.5 s. The 4 s wait of v0.3.96 was paid by EACH file in turn (page, gate.js, sales.js, shifts.js, returns.js, barcode.js: a <script src> blocks the next one). And if one script was not in the cache (its precache download had failed on a weak signal) the page hung with no message at all, because with nothing cached the worker waited for the network without a limit.
//   - FIX 1 (sw.js, netOrCache): once a wait has run out and the cache has answered, the network counts as slow for NET_SLOW_MS (60 s): cached files are then answered after NET_SLOW_WAIT_MS (0.3 s) instead of 4 s. Downloads still carry on in the background and refresh the cache. A good answer from the network ends the slow state at once. Dead network, everything cached: 24 s -> 6 s.
//   - FIX 2 (sw.js, networkFirst): a script or the manifest with NO cached copy waits at most NET_HARD_MS (10 s; 5 s while the network is known to be slow). It then looks in the cache once more and, if still empty, fails. The download carries on in the background and fills the cache, so the page guard's automatic reload usually finds it. The page itself (a navigation) is never cut off this way: with nothing cached there is nothing else to show.
//   - FIX 3 (index.html): the load guard now sits after returns.js and checks gate.js, sales.js, shifts.js and returns.js, like pos.html's. One automatic reload, then a message naming the missing file, with "Try again" and "Clear saved app files and try again" (service worker and caches only, never the shop's data). Retry flag is still _gate_retry. Before, a missing sales.js, shifts.js or returns.js left the page half-working.
//   - NOT CHANGED: install and activate, pos.html (its guard from v0.3.96 is as it was), the sync, the database rules. The 4 s wait for the page itself (NET_WAIT_MS) is as in v0.3.96.
// Previous version: v0.3.96 (2026-11-19) — Blank screen on a weak signal: a slow network no longer holds the page back, the till page gets a load guard (sw.js + pos.html + index.html; no new file, NO database RULES change)
//   - SYMPTOM A (pos.html): if gate.js, sales.js, shifts.js or returns.js did not load, the till page stayed completely blank ("Gate is not defined", "Sales is not defined", ...). v0.3.95 guarded only index.html.
//   - SYMPTOM B (sw.js): navigations and the shared scripts were network-first with NO time limit. On a weak signal the browser waited for the shell (or a synchronous <script src>) while a good copy sat in the cache, and the screen stayed blank until the network gave up.
//   - FIX 1 (pos.html, right after returns.js): same guard as index.html, but for all four files the till cannot start without. One automatic reload, then a plain message that names the missing file, with "Try again" and "Clear saved app files and try again" (service worker and caches only; the shop's data is not touched). Its retry flag is _pos_retry, separate from index.html's _gate_retry.
//   - FIX 2 (sw.js netOrCache): the network still goes first, but if it has not answered within NET_WAIT_MS (4 s) and a cached copy exists, the cached copy is served at once. The download carries on in the background and refreshes the cache, so the next visit has the new files. With nothing cached the page still waits for the network, as before. A bad answer (404 / 5xx) is replaced by the cached copy; a redirect is passed through untouched.
//   - FIX 3 (sw.js): barcode.js and qrcode.js were precached but never served from the cache (the fetch rule only matched gate|sales|shifts|returns), so offline they never loaded. They now use the same rule.
//   - FIX 4 (sw.js): a copy of a good answer is now made BEFORE the answer is handed to the page. Cloning afterwards can fail with "body already used" and silently skip the cache update.
//   - FIX 5 (index.html CSP): connect-src had no 'self', which silently blocked the page's own cache.add() calls for the shell and pos.html. 'self' added; nothing else in the policy changed. pos.html makes no same-origin requests, so its policy is unchanged.
//   - NOT CHANGED: install and activate, gate.js and the other files, the sync, the database rules, index.html's own gate guard (it still checks gate.js only, as in v0.3.95).
// Previous version: v0.3.95 (2026-11-19) — Blank white page fix: a failed gate.js can no longer be answered with index.html (sw.js + index.html; no new file, NO database RULES change)
//   - SYMPTOM: the page opened blank except the full-screen button. gate.js is the one file the app cannot start without. When its request failed (weak signal) and it was not in the cache, networkFirst() handed back the app shell, so the browser tried to run HTML as a script ("Unexpected token '<'", then "Gate is not defined") and the main script stopped before it drew anything. Reproduced in a headless browser.
//   - HOW A PHONE GOT THERE: the install step cached the files one after another, so one slow download (the 2 MB shell) skipped every file after it, skipWaiting() still ran, and activate deleted the previous cache. The phone was left with no cached gate.js.
//   - FIX 1 (sw.js networkFirst): a failed request with nothing cached now fails honestly (Response.error()); the shell is never returned for a script or the manifest. A bad answer (404 / 5xx) is replaced by a good cached copy when there is one.
//   - FIX 2 (sw.js install): the shell and gate.js must be cached or the install FAILS, so the previous version and its cache keep running and the browser tries again on the next visit. Everything else stays best-effort, and one failed file no longer stops the files after it. Same-origin files are fetched with cache:"reload" so a deploy never caches a copy the host's HTTP cache is still holding from before.
//   - FIX 3 (index.html, right after gate.js): if Gate is still missing, one automatic reload, then a plain message with "Try again" and "Clear saved app files and try again" (service worker and caches only; the shop's data is not touched). No more blank page.
// Previous version: v0.3.94 (2026-11-19) — Extra sites, step 10 (till and stock checked against pos.html, sales.js, shifts.js, returns.js, gate.js, till_verify.js): the depot switch now uploads this phone's till records first (index.html + sw.js; no new file, NO database RULES change)
//   - CHECKED, NO CHANGE NEEDED: the till keeps everything per depot, so a site's till never meets the main depot's. Till code + receipt counter: localStorage mdm_till_v2:<depot> (gate.js receiptNumbering); sales, returns and shifts: IndexedDB records and upload queues indexed by depot; held baskets, cart drafts and the scanner target: keyed by depot; the shift lock: mdm_shift_<depot>. A site claims its own till code in depots/<site>/tills/. Signing out never deletes the till stores (only the main-data database is cleared by a reset). till_verify.js reads any depot node, and an export with an empty site depot gives 0 errors.
//   - GAP FOUND AND FIXED: the main app uploads till sales and returns only while that depot is open (salesSync), and the switch only saved the data blob. Sales made offline on this phone stayed in its queue until you came back to the depot. siteSwitchPrepare now, after the data is saved, runs salesSync() and pushes the shifts (best effort, 8 seconds at most, it never blocks or fails the switch) and counts what is left. If any are left the sign-in notice says how many and that they go up on return. Nothing is lost either way.
//   - GUIDE: one more row in the Extra sites messages table.
//   - NOT CHECKED: scripts/mdm-backup.mjs was not uploaded. The nightly check (mdm-nightly-backup.yml) covers a site only if that script exports every depot, not a fixed list.
//   - TESTS: sites_test.js section 3c: order (sync, sales upload, shifts upload, sign out, login), a failing or hanging upload does not stop the switch, the left-over count and the notice, no till calls when the sync fails or offline. 
// Previous version: v0.3.93 (2026-11-19) — Landing page headline now says "shop" (index.html + sw.js; no new file, NO database RULES change)
//   - LANDING: the headline reads "Run your shop\u2019s stock, sales and staff from one app" (was "depot\u2019s"). Nothing else on the landing page was changed; other "depot" wording there (Depot Assistant, "when your depot needs more", sign-up and login subtitles) is left as it was.
// Previous version: v0.3.92 (2026-11-19) — Extra sites, step 13 (in-app part): User Guide chapter "Extra sites: more than one shop" (index.html + sw.js; no new file, NO database RULES change)
//   - USER GUIDE: new Admin-only chapter after "Plans, limits and read-only mode": what a site is, before you start, add a site (4 steps), switch between depots, plans and prices for a site, stock/till/staff, and a table of the messages you can meet. Three new explanations (extra_site, site_login, site_switch) and a Go button (set_sites -> Settings > My Sites).
//   - SHOWN ONLY WHERE SITES ARE ON: the chapter carries gate:'sites' and the guide's visible() now asks sitesVisible() (switch ON, or the depot is a site, or it has sites). With the switch off nothing about sites appears in the guide, in its search, or anywhere else. The chapter is also left out of the Play build (np:true, no prices).
//   - NOT CHANGED: every other chapter, the Words and Troubleshooting chapters (adding site text there would show it with the switch off), signupFinish, doLogin, the sync, gate.js, the admin, the database rules.
//   - TESTS: sites_test.js section 8 (11 checks): gate on/off, Play rule kept, every [[i:..]] link and the Go button resolve, no other chapter mentions sites. 178 checks pass in all.
//   - STILL TO DO: step 13 outside the app (landing and pricing cards, Ask NEXLITE answers, WhatsApp post: needs the website and worker files) and step 14 (All sites summary).
// Previous version: v0.3.91 (2026-11-19) — Extra sites, steps 4-12 of 14: Add a site, My Sites, the switcher, extra-site prices in a site, admin badge and checks, expiry warning (index.html + mdm-admin.html + sw.js; no new file, NO database RULES change)
//   - RULES: none. v0.3.90's siteOf rule is all this needs. The creation steps were walked, in order, through a stand-in that mirrors the rules for every path they touch (usernames, licenses, licenseContacts, authorizedUids, auth, data, meta, and the rollback deletes).
//   - ADD A SITE (Settings > My Sites; main depot Admin only; needs internet; switch ON; up to 10 sites): site name + the owner's password. The steps run in the order signupFinish uses: reserve the login name (owner login + site, e.g. mutale_mansa), licence (normal free trial), contact email, Firebase login (made on a second app instance, so this phone stays signed in as the main owner), this phone and then the site owner authorised as admins of the new depot, login copy, the new depot's data (owner user, currency, parentSite), and LAST the row in DATA.sites. The depot is named "Main depot \u2013 Site name", so receipts and the till show that name.
//   - IF A STEP FAILS: after the authorising step everything is rolled back (login name, then the new depot, are deleted: this phone is an admin of it by then). Before that step nobody is an admin of the new depot yet, so it cannot be undone: the login name may stay reserved and the message says so (try a slightly different site name; an orphan trial licence is operator-only to delete). Either way the site never appears in the main list half-made.
//   - SWITCHER: a header chip (admins, once there is a second depot) and Settings > My Sites list the main depot and every site with its status (Trial / Active, days left, View-only, Free plan). Open = save this depot to the cloud (if that fails you are NOT signed out), sign out, open the login screen with the other depot's owner login filled in. After that login a site refreshes its copy of the site list (DATA.parentSite.sites) from a one-use hand-off in localStorage (mdm_site_handoff, 15 minutes, only accepted by the depot it names and only from its own main depot). A site also has Back to main depot.
//   - PRICES IN A SITE: every logged-in plan screen (limit-reached, upgrade, plan picker, My Plan, locked-feature card, subscription form) quotes planPriceOf(), which is extraSiteQuote() in a site and the plan price everywhere else. The request carries siteOf, planPrice (the extra-site price quoted) and the label "(extra site)". Play build: still no prices.
//   - ADMIN: a site request shows "Extra site of <main>", the quoted price next to the expected extra-site price, and an automatic check that the depot is in the main depot's own site list (read from depots/<main>/data/sites). Approval is unchanged (Lifetime still has no expiry); the confirmation adds a warning when the check fails or the price differs. Depot cards show "Extra site of" / "Its sites"; MRR counts a site at the extra-site price. Links are read only for depots with the switch ON (plus any main depot a pending request names).
//   - MAIN DEPOT BANNER: statusBanner() adds a warning when a site has 7 days or fewer left, or is already view-only. Each site keeps its own licence, so an unpaid site goes view-only on its own; nothing else was needed.
//   - NOT CHANGED: signupFinish, doLogout, the sync, fbSet/fbGet, gate.js, the till (pos.html and sales.js were not part of this change and were not available to check). doLogin has exactly one added line (the after-login hook). With the switch OFF and no sites nothing is drawn and no new request is made.
//   - NOT DONE YET: step 13 (User Guide chapter, landing and pricing cards, Ask NEXLITE answers, WhatsApp post: needs the website and worker files) and step 14 (All sites summary).
// Previous version: v0.3.90 (2026-11-19) — Extra sites, steps 1-3 of 14: rules field, admin rollout switch, data fields and helpers (database_rules.json + mdm-admin.html + index.html + sw.js; no new file)
//   - RULES CHANGE (publish database_rules.json BEFORE deploying the rest): subscriptionRequests/{id}/{ts} accepts an optional siteOf (a string, up to 64 characters: the main depot's install id). Nothing else changes in the rules.
//   - ADMIN: every depot card has an "Extra sites: OFF / ON" button (licenses/<id>/extraSitesOn, true or removed). The licence's $other rule already lets only the operator write it. Off by default.
//   - APP: LICENSE.extraSitesOn is read with every licence check and kept in the offline copy. New helpers beside hasFeature(): sitesSwitchOn, parentSite, siteList, isSiteDepot, siteRole, sitesVisible, canAddSite, MAX_SITES (10). New optional DATA.sites (main depot) and DATA.parentSite (site depot), not in DEFAULT.
//   - NOTHING IS SHOWN YET: no screen uses the helpers until step 4 (Settings > My Sites). With the switch off for every depot this release changes nothing a customer can see.
// Previous version: v0.3.89 (2026-11-18) — Plans: the flat K600 Multi-Site plan is gone; new Lifetime plan (one payment, never expires); the admin sets what an extra site costs (index.html + gate.js + mdm-admin.html + database RULES + index.html SW_VERSION + sw.js; no new file, no new field on any depot record)
//   - REMOVED: the Multi-Site plan (it was never sold) from the plan list, prices, limits, tier ladder, admin price box and the tierPrices rules. A licence that still says tier 'multisite' is read as Pro (gate.js normTier), in the app, the till and the admin, so nobody drops to Free. The first price save in the admin deletes the old stored tierPrices/multisite value.
//   - NEW PLAN Lifetime (tier 'lifetime'): exactly Pro's features, one payment (default K1900, set in the admin), no end date (activeUntil 0 = active with no expiry, as gate.js already treated it). Shown on the landing page, Plans & Pricing, sign-up and upgrade screens as "K1900 once-off"; the Plan card says "never expires"; no renewal banner. Admin: approving a Lifetime application sets tier lifetime with no expiry, Renew says nothing to renew, and Lifetime is not counted in monthly revenue (MRR).
//   - NEW PRICE SETTINGS (admin, Plan Prices): Extra site price = a percentage (0-100) of the plan's monthly price, rounded to the nearest K5 (Free is worked out from Starter so Free is not a way to get free sites); Lifetime extra site = its own once-off price. A live table shows what each extra site costs on every plan. The app reads them (EXTRA_SITE, extraSiteQuote) but does not sell extra sites yet: nothing about extra sites is shown to customers until the sites feature itself ships.
//   - RULES CHANGE: tierPrices accepts lifetime, extraSitePct (0-100) and extraSiteLifetime; multisite is no longer accepted. Publish database_rules.json BEFORE deploying: until then saving prices in the admin is refused (the admin says so) and the apps keep their built-in prices.
// Previous version: v0.3.88 (2026-11-18) — Till: the cart bar is no longer pushed off the bottom of the screen in the installed app (pos.html + index.html SW_VERSION + sw.js; no database RULES change, no new file, no new field on any record)
//   - Cause: some Android windows report a page height taller than the part you can see, so the bottom-anchored cart bar sat below the screen until the person pinch-zoomed. 100dvh was trusted as the height.
//   - Fix: fitView() sizes the page (and the full-screen sheets: receipt, payment, scanner camera, lock) to the visual viewport, re-checks on resize, rotate, return to the app and 0.3/1/2.5 s after load, and if the cart bar is still below the visible edge it takes the difference off. A zoomed-in page is left alone.
// Previous version: v0.3.87 (2026-11-18) — Phone scanner on a PC till: the till shows a QR with its own till code and the scanner phone scans it (pos.html + index.html SW_VERSION + sw.js; no database RULES change, no new file, no new field on any record)
//   - pos.html: 📲 on the till has Show till QR for a phone (starts receiving, then shows a code holding only the 4-character till code, which is not a secret). 📲 on the scanner phone has Scan till QR: a strict parser takes only MDM1:t|CODE, then the dialog opens with the code filled in and the person taps Start scanning, so every existing check still runs. No webcam is needed on the till.
//   - pos.html: a browser that cannot read QR codes (Chrome on Windows and Linux, iPhone) now says so, instead of waiting silently, when Pair a phone by QR or Scan till QR is used.
//   - Limit, unchanged: Pair by QR with no internet needs the till to READ the phone's QR code, so a PC without a QR reader cannot do it. Scanner-phone Start scanning still checks the till code online.
//   - index.html User Guide: new section Using a PC as the till, one new tip (till_qr), three screen messages, updated steps.
// Previous version: v0.3.86 (2026-11-18) — User Guide: new chapter "Using a second phone as a scanner" (index.html + pos.html + sw.js; no database RULES change, no new file, no new field on any record)
//   - index.html User Guide: new chapter (setup, QR pairing, screen messages, safety habits), five new tips, one step in Selling at the Till, three Troubleshooting steps, one Words row. Fixed text only, no internals (no database paths, record names or QR contents) shown.
//   - pos.html Till help: new item 13 Phone as scanner (Stay safe is now 14).
// Previous version: v0.3.85 (2026-11-18) — Phone scanner: link the two phones by QR code with NO internet (pos.html + index.html SW_VERSION + sw.js + NEW FILE qrcode.js; no database RULES change; no sale record changes)
//   - NEW FILE qrcode.js (Kazuhiko Arase's qrcode-generator, MIT licence, unchanged): pos.html loads it and sw.js precaches it. Deploy it next to pos.html.
//   - Scanner phone: a Pair by QR button on its camera screen shows a QR. Till: 📲 then Pair a phone by QR scans it and shows its own QR, which the scanner phone then scans. The QR holds only the WebRTC details (about 200 characters); nothing goes through the database, and the till can now start receiving with no internet.
//   - Needs both phones on the same router. Android Chrome reads QR codes natively; the iPhone camera reader (barcode.js) does not read QR.
// Previous version: v0.3.84 (2026-11-18) — Phone scanner over the shop WiFi: the two phones link directly (WebRTC), so scans keep working with no internet (pos.html + database RULES + index.html SW_VERSION + sw.js; no new file, no new field on any sale)
//   - Pairing goes through the existing scans node (records with code '@offer' / '@answer'), so it needs internet ONCE per link. After that the phones talk directly over the router; the till answers each scan at once (item name or error). If the link drops, scans go through the internet as in v0.3.83, with the same id, so a scan is never added twice.
//   - The receiving till keeps its screen on while receiving (wake lock). No STUN server: both phones must be on the same router; guest WiFi often blocks phone-to-phone traffic.
//   - RULES CHANGE: one optional field on a scan record, sdp (a string, up to 6000 characters). Publish database_rules.json BEFORE deploying. Not part of till_verify.
// Previous version: v0.3.83 (2026-11-18) — Phone scanner: a second phone scans with its camera and sends the barcodes to a till through the database (pos.html + database RULES + index.html SW_VERSION + sw.js; no new file, no new field on any sale)
//   - NEW in pos.html: a \uD83D\uDCF2 button in the search bar. "Start receiving" on the till; on the scanner phone type that till's 4-character code and "Start scanning" (the usual camera screen, but it sends instead of adding). Needs internet on both phones; offline use stays with a Bluetooth/USB scanner.
//   - NEW database node depots/<depot>/scans/<till code>/<id> (RULES CHANGE: publish database_rules.json BEFORE using it). Transient: the till deletes each scan as it takes it, and clears the node when receiving starts. Not part of till_verify.
//   - Safe by design: a scan is added at most once (taken by deleting first), goes through resolveCode() like the scan box, is dropped after 15 s if the till is paying or locked, and the scanner phone tells you if the till did not take it.
// Previous version: v0.3.82 (2026-11-18) — In-app User Guide, Till help, and two small fixes (index.html + pos.html + sw.js; no database RULES change, no new field on any record, no new file: nothing new to precache)
//   - NEW: 📖 User Guide in index.html. Opens from the ☰ menu (every role), Settings > Help & About / Account & Help, the Setup Checklist pop-up, and the Cashier home card. Chapters are filtered by role (Admin, Manager, Staff, Cashier; "Show all chapters" shows the rest), with search, a 15-step set-up in order with live ticks, Till, stock, staff, money, security, plans, offline and troubleshooting chapters, and ⓘ buttons that explain a word or setting in a sheet.
//   - SAFE BY DESIGN. All text is fixed in the code and built with createElement + textContent (no innerHTML, no inline handlers). An ⓘ or a "Go to" button carries only a key into a fixed list. It reads DATA / TIER_* for ticks, plan limits and 🔒 tags and writes nothing, calls no network, stores nothing on the phone. Go-to buttons call the normal screens, which keep their own admin checks. It closes itself on sign-out. Play mode leaves out the Till, prices and plan chapters. Plan prices in the guide come from TIER_META (so they follow tierPrices).
//   - NEW: a ? (help) button at the start of the till header (pos.html, kept small so the header does not get tighter): a short 13-line "how to use the Till" sheet, the same read-only way, so a cashier can find help without the main app. Closed by the lock screen. Counts as an overlay (anyOverlay) and Escape closes it.
//   - FIX: the Setup Checklist step buttons called switchTab(), which was never defined (a ReferenceError on tap). They call showTab() now.
//   - FIX: Settings > Wholesale prices was drawn for the Admin but no Settings category matched its title, so it never appeared and wholesale could not be switched on. 'Wholesale prices' is now listed with Account & Security, next to Till discounts.
//   - Not changed: database rules, sales.js, returns.js, shifts.js, gate.js, barcode.js, till_verify.js, what any screen writes to DATA, the audit log.

// Previous version: v0.3.81 (2026-11-17) — Till settings: theme, stay logged in with a lock screen and PIN, PIN, and change password (pos.html + index.html + sw.js; no database RULES change; sales.js, returns.js, shifts.js, gate.js, barcode.js untouched)
//   - NEW: a Settings button (and, once a PIN exists, a Lock button) in the till header. Settings holds four things, all for the till only.
//   - THEME. Auto / Light / Dark, kept in this phone's localStorage mdm_pos_theme (the main app keeps its own mdm_theme). The till stays Dark until someone changes it, as before. The receipt paper and the camera view are the same in both.
//   - STAY LOGGED IN. Per login, on this phone. Switched on: the till is never logged out for being idle. It LOCKS after 1 / 2 / 5 (default) / 10 / 15 / 30 minutes and the same login types its PIN. It also keeps the sign-in across an app restart (same record as the main app's Stay Signed In).
//     The lock survives a reload (mdm_pos_locked), and a phone that was put away, or an app that was closed, for longer than the idle time opens locked. A password or fingerprint login in index.html counts as use, so a fresh sign-in is not met by the lock.
//     Wrong PINs: 5 in a row pause the pad 30 seconds, 10 pause it 2 minutes, 15 log the user out (password needed again). The lock screen also has Log out. The cart, the open shift and any open sale screen stay as they were behind the lock.
//   - PIN. 4 to 6 digits, saved on this phone as a salted PBKDF2 hash (never the PIN), per login. Setting, changing or removing it needs the account password (checked on the phone; the cloud only for an old password format). It is NOT the manager PIN (Settings > Manager PIN in the main app), which still approves discounts, refunds and leaving the till.
//   - PASSWORD. Settings > Change password opens the main app on a small box (current password, new password, confirm), saves it exactly as Settings > Change Password does, pushes the sync, and returns to the till. Leaving the till this way follows the same "manager PIN to leave the till" rule as Main app / Log out.
//   - NOT changed: the database rules (nothing new is written to the cloud), what a till writes to DATA (nothing), the audit log (no new event names).
// Previous version: v0.3.80 (2026-11-17) — Plan prices are set in the admin app and every price in the main app follows (index.html + sw.js + mdm-admin.html + database_rules.json: RULES CHANGE, publish database_rules.json)
//   - NEW NODE tierPrices/{starter,growth,pro,multisite,updatedAt} in the database. Public read (the landing page shows prices before anyone signs in), written only by the operator account. Free is always K0 and has no price record.
//   - ADMIN APP: new "Plan Prices" panel (set the four monthly prices, with a confirmation that shows old and new). The Subscription Revenue panel (MRR, revenue by plan) and the application cards now use the same prices instead of their own copy.
//   - MAIN APP: the numbers in TIER_META are now only the fallback. refreshTierPrices() reads tierPrices at the landing page, the Plans & Pricing page, and with every licence check (login, coming back to the app, the manual refresh), and when the phone comes back online. The last prices seen are cached in localStorage (mdm_tier_prices_v1), so an offline phone shows the most recent ones. Screens that are open when prices change repaint themselves.
//   - Two prices were typed into the page instead of read from TIER_META and are now live: the plan dropdown in sign-up, and "plans from K150/month" in the trial-ending banner (it is the Growth price).
//   - An upgrade application now records planPrice (what the screen quoted), the subscription receipt prints that amount, and the admin app shows it, so a price change never alters an application already submitted. New optional field planPrice on subscriptionRequests/{id}/{ts}: it needs the new rules to be accepted.
//   - Not changed: till, returns, shifts, gate.js, barcode.js, pos.html, till_verify.js and the nightly backup (the backup copies tierPrices with the rest of the database; till_verify only reads depots).
// Previous version: v0.3.78 (2026-11-17) — Barcodes: label printing, a camera button in the item form, and camera scanning on iPhone (index.html + pos.html + sw.js + NEW FILE barcode.js; no database RULES change, no new field on any record)
//   - NEW FILE barcode.js (index.html AND pos.html load it, like sales.js): EAN-13 / UPC-A / EAN-8 / Code 128 drawing, A4 label sheets, thermal label pictures, and a camera reader. Deploy it next to index.html. It is in the sw.js precache list.
//   - LABELS. Item list (Manage or the Inventory Item Names tab) > Labels, and Details > Print label. Tick items, set the number of stickers, choose: A4 paper (sticker sheets 24 / 14 / 65 up, or plain A4 with dotted cut lines; "first free label" lets a part-used sheet be reused;
//     browser print dialog or Save as PDF) or a thermal roll through RawBT (a picture per label, whole-dot bars so they scan, dotted cut line). Shows name, selling price (optional), shop name (optional), bars and digits.
//     Items with no barcode: "Make in-store barcodes for them" gives each a number starting with 2 and saves it. After Scan Receive, items with an in-store barcode offer stickers (copies = quantity received).
//     Admin only, plan feature pos_till (same as Scan Receive; one line in openLabelPrinter()). Per-device settings in localStorage mdm_label_prefs. Printing a label changes no record; it writes one audit line.
//   - CAMERA IN THE ITEM FORM. A camera button beside the Barcode box (and each pack/carton barcode box) reads one barcode into the box. It refuses a code another item already uses.
//   - IPHONE / DESKTOP CAMERA. Browsers with no BarcodeDetector (Safari on iPhone, desktop Chrome on Windows/Linux) now get one from barcode.js, so the camera buttons of the Till, Scan Receive, Scan Count and the item form appear there too. Browsers that have their own (Chrome and Samsung Internet on Android) keep using it.
//   - LIMITS. The fallback reader reads EAN-13, EAN-8, UPC-A and Code 128 only (not QR, Code 39, ITF, UPC-E), needs the barcode roughly upright or on its side and a fair size in the picture, and is slower than the native reader. A USB/Bluetooth scanner is still best at a busy till.
//     Thermal labels need the printer paper width set in Settings > Printer and RawBT; ESC/POS printers only (not label printers that speak TSPL/ZPL). The Bluetooth-direct printer of the Till is not used for labels yet.
//     Sticker sheets differ between makes: check the sheet size on the pack; use "plain A4" if unsure and print at 100% (Actual size).
// Previous version: v0.3.77 (2026-11-17) — Till roadmap step 35: thermal receipts over Bluetooth, and X/Z reports on the thermal printer (pos.html + index.html SW_VERSION only + sw.js; no database RULES change, sales.js, returns.js, shifts.js and gate.js untouched)
//   - WHAT WAS ALREADY THERE. Receipts and void/refund slips already printed as ESC/POS through the free RawBT app (v0.3.52-v0.3.57). That is the Bluetooth bridge for printers RawBT can reach, classic SPP printers included. It still works exactly as before.
//   - NEW 1: Till > Printer > Print with > "Bluetooth thermal printer, direct". The same ESC/POS bytes go to a Bluetooth LOW ENERGY printer with Web Bluetooth, so no helper app. Connect printer opens Chrome's device chooser (needs a tap);
//     the link then stays open while the page lives and re-opens by itself if it drops; after a reload getDevices() finds the printer again where Chrome has it, otherwise one tap on Print or Connect printer. Auto-print after a sale never opens the chooser:
//     if the printer is not connected the receipt stays on screen and Print connects and prints. Data goes in small pieces (100 bytes, stepping down to 60 then 20 if the printer refuses), one job at a time.
//   - LIMITS. Web Bluetooth sees only Bluetooth LE printers; many cheap 58 mm printers are Bluetooth Classic and will not appear: pair those in Android settings and use RawBT. It needs Chrome: it works in the browser and is expected to work in the PWABuilder
//     (Trusted Web Activity) app, which runs on Chrome, but that is to be tested on a real printer; it does NOT exist in a WebView app such as the old Median build, which must keep using RawBT. The main app (index.html) prints through RawBT or the browser as before: it reads only mode 'rawbt' as "printer on".
//   - NEW 2: X reports, Z reports (and the Z copy) print on the thermal printer. Before this, the Till's report Print button always opened the browser print dialog, even with RawBT switched on. Same layout as the screen, as text, at the chosen paper width and text size.
//     The item list is capped at 60 items as on screen; Z reports carry two signature lines. Reports are not auto-printed (Chrome allows the RawBT hand-off and the Bluetooth chooser only right after a tap); the Print button prints.
//   - Settings stay per device (localStorage mdm_till_printer, new field bleName). No new file, no new field on any record, nothing uploaded. Tills can update one at a time.
// Previous version: v0.3.76 (2026-11-17) — Cloud sync of the shared data blob (doFbSync / fbRestoreData) now MERGES instead of overwriting (index.html + sw.js; no database RULES change: depots/{key}/data has no .validate, so id-keyed paths and _devTs/{phone} are allowed)
//   - WHAT IT SOLVES (8 data-loss limits). Two phones adding to the same list wrote the same position and erased each other; a phone that was behind uploaded its whole old copy over newer data; after two simultaneous saves the phone that wrote last never downloaded the other's row; the 60 s pull replaced the whole local copy and dropped an edit still waiting in the 2.5 s push delay; a phone brought back to the foreground pushed without pulling; a save with nothing to save still moved _syncTs; the 2000-entry audit log re-wrote every position on each event (2000 paths, ~287 KB).
//   - ROWS BY ID. A list whose rows all have an id (users: a username) is stored as  <list>/r~<seq>~<id>  instead of <list>/<position>. Two phones adding rows write different keys. An audit event is 2 paths (add + trim). A list the cloud still holds as a plain array is read as if it had those keys and is converted only when that list next has something to write (rows written under their keys, old numeric slots nulled in the same update). Lists with an id-less row stay whole, as before.
//   - STAMPS. Besides _syncTs every phone writes _devTs/{its id}. A phone that sees _syncTs or ANY other phone's stamp different from what it last saw reads the cloud and merges it piece by piece (a row, a scalar, a whole list): only-the-cloud-changed -> taken, only-this-phone-changed -> kept and sent, both changed -> this phone's version kept (and a toast says so); a delete never beats an edit. After a write it looks at the stamps again and merges again if another phone wrote meanwhile.
//   - NOTHING TO SEND = NOTHING WRITTEN (_syncTs does not move). _lastFbSync, _v and _syncTs are local bookkeeping and are no longer synced as data. The pull reads two tiny stamps first and only downloads the blob when something changed (it used to download the whole blob every 60 s).
//   - RESUME. Foreground now pulls (merge) and then pushes. Download from Cloud / new-phone login read the blob through _fbDecode so lists come back as arrays.
//   - ROLL-OUT. A phone still on v0.3.75 cannot read a list that has been converted to id keys (it expects an array). The update flow reloads every open tab, so this only affects a phone that has not been online since the deploy; it is fixed by opening the app once with data. Do not roll back to v0.3.75 on a depot whose lists have been converted.
//   - KNOWN RESIDUAL. Two phones writing the SAME row at the same instant is still last-writer-wins (the loser is told by a toast). Positional lists that are stored whole (staff roles, reasons ...) are still last-writer-wins at list level.
//
// Previous version: v0.3.75 (2026-11-16) — Till roadmap step 33: older days of the sales ledger are held as day totals in memory (sales.js + shifts.js + pos.html + index.html + sw.js; no database RULES change, no change to any record, returns.js and gate.js untouched).
//   - WHAT IT SOLVES. Both pages read the WHOLE sales ledger into memory and rebuilt every row whenever a sale arrived. With the real sales.js and 3-line sales over 400 items that held about 175 MB at 100,000 sales and 530 MB at 300,000,
//     and the rebuild alone took 0.35 s and 1.1 s. The first two clauses of step 33 were already true (steps 9, 16, 19: one IndexedDB record per sale, pushed one by one to sales/{saleId}, create-only). This step is the third: archive old days.
//   - NOTHING IS DELETED, here or in the cloud (the rules still only allow a sale to be created). Every record stays in IndexedDB. What changes is what a phone holds in MEMORY: the last N days (default 120, Admin sets 30-730 in Sales History >
//     "Older days", kept in depotInfo.ledgerHotDays, written to the audit log) as the real records, older days as DIGESTS: one pseudo sale per day, till, shift and cashier (Sales.foldCold). Its lines are that group's per-item totals, its payments
//     the per-method totals, `n` the sales it stands for. Every engine reads it like a sale, so stock, batches, expiry, margin, reorder, the Z item list and every total come out the same (sums in whole ngwee, quantities to 3 places).
//   - KEPT AS REAL RECORDS, for ever: a sale with a customer, anything on credit or part-paid, a discount a person allowed (the audit log names who), a wholesale basket, any sale a void / refund points at, and any record that looks odd.
//     A refund made against a folded sale brings that sale back as a real record on the next load.
//   - THE CACHE. sales.js load() keeps the folded days in this device's IndexedDB (meta cold:<depot>), so a start does not read the whole ledger: the first load folds the days (3-5 s for 300,000 sales in the test on a computer; a phone will be slower), later ones took 0.2-0.4 s in the same test. It is DERIVED, never a source:
//     checked against the records (count per day) once per start and rebuilt if they disagree; a record that arrives dated before its boundary (late upload, restore) marks its day to be worked again; a longer window gives the days back.
//   - IndexedDB "mdm_sales" goes to version 2: a day index (['depot','rec.date']) is added in place, existing records are indexed as it is made, nothing is rewritten. A tab still running the OLD code cannot open version 2 (VersionError) until it reloads:
//     the update flow reloads every tab. Do not roll back to v0.3.74 on a phone that has opened v0.3.75 without clearing the site data.
//   - SALES HISTORY. A cold day is one row per till, shift and cashier marked DAY TOTAL (n sales, items, payments). A new "Find a receipt" box prints ANY receipt by its number, read from the phone on demand (the plan's history limit still applies).
//     The till's refund screen does the same for a full receipt number. The backup export writes EVERY sale (all()), not the day totals.
//   - shifts.js counts a digest as the n sales it stands for (saleCount, noShift, the offer count promoN), so day reports and shift summaries keep their counts.
//   - WHAT AN OLDER DAY NO LONGER SHOWS: the list of its anonymous paid receipts (find one by number), the time of each sale (a day total sits at its last sale's time, so stock "as at" a minute INSIDE a cold day is only exact to the day), per-sale payment
//     references and the price mix of one item within a day (revenue and quantity are exact; a price is the day's average). The figures the engines produce were compared with the full ledger and matched (see Tests); the screens were not run in a browser here.
//   - MEASURED (same 400-item benchmark): 100,000 sales: 175 -> 86 MB; 300,000 sales: 529 -> 171 MB (1,500 items: 193 MB); a reload with 100,000 sales takes about 0.25 s. The saving is a FACTOR (sales per day / distinct items per day), not a ceiling: memory still
//     grows with the number of days. If it ever matters, the next lever is monthly totals for days older than a year (not built).
//   - Tests: test_cold.js (132,420 checks: 25 random histories against the full ledger for stock at any day, issuedRows, day reports, shift summaries and item lists, audit lines, batches with backdated and mid-day deliveries, margin, reorder; the store
//     against the pure fold through a new day, a second tab, a longer window, a refund, a late sale, a damaged cache, two loads at once) and test_cold_idb.js (a fake IndexedDB: the v1 -> v2 upgrade, range / each / countBefore, the store on top).
//     scripts/till/ may keep its copy of sales.js and shifts.js: till_verify.js reads the cloud records, which have not changed.
// Previous: v0.3.74 (2026-11-16) — Till roadmap step 32: reorder suggestions from minimum stock and stock cover (sales.js + index.html + sw.js; no database, rules, pos.html, returns.js, shifts.js, till_verify.js or gate.js change).
//   - REORDER LIST. General > Stock > "Reorder" (also in the header menu, in the dashboard's low-stock alert and in the Till Today card), Admin and Manager: which items to order and how many. Nothing is stored about the list:
//     Sales.reorderBook() (sales.js) works it out from the records stock already reads. AVAILABLE = genStock's balance (the one stock formula) less the item's reserved quantity and less stock past its expiry date (the till will not
//     sell it). RATE = what customers took per day over the last N COMPLETE days (today is left out): till sale lines + priced Issue Item rows, less void / refund lines of any kind; internal issues and write-offs are not demand.
//     A young item is averaged over the days it has existed (marked "only N days of sales to go on" under 7 days). COVER = available / rate.
//   - THE RULE. Safety = the item's minimum stock. REORDER POINT = safety + rate x supplier days: an item is listed when what is available is at or below it. ORDER UP TO = safety + rate x (supplier days + days to hold); the order is that
//     minus what is available, rounded up to a whole base unit. An item at or under its minimum is always listed (the old low-stock alert's test, on the smaller available figure, so the list is never shorter than the alert). Status: OUT, LOW,
//     ORDER SOON; an item with no minimum and no sales in the window is never listed. At its minimum with no recent sales there is nothing to size an order from: it is listed with no quantity.
//   - THREE NUMBERS, set by the Admin on the screen (defaults 3 / 14 / 30 days): days the supplier takes (0-90), days of stock to hold after a delivery (1-180), days of sales to average (7-365). Kept in depotInfo
//     (reorderLeadDays, reorderCoverDays, reorderLookDays) inside the DATA blob like the discount limits, so they sync like any setting and database_rules.json needs no change. Saving is written to the audit log.
//   - SHARE and PDF. Share sends the list (item and quantity only, no cost) through the phone's share sheet, or copies it. PDF is the usual export (needs export_csv). The estimated cost uses each item's current purchase price; items
//     with none are left out of the total and counted.
//   - Not plan-gated (no new feature key, gate.js unchanged): it reads the same stock and minimums the Low stock alert does. Staff and Cashier logins do not see it (it shows purchase prices).
//   - NO CHANGE TO RECORDS: no new fields on sales, returns or items; nothing uploaded; pos.html does not call reorderBook, so the tills do not have to update together. Only index.html calls Sales.reorderBook, so sales.js and
//     index.html must go out together (both are precached; the CACHE bump above refreshes them). scripts/till/ may keep its copy of sales.js: till_verify.js does not use reorderBook.
//   - Test: test_reorder.js (the engine against the real sales.js and returns.js: hand-worked cases, the stock figure from stockBook with returns, 400 random histories against a brute-force day-by-day calculation).
// Previous: v0.3.73 (2026-11-16) — Till roadmap step 31: margin reports using cost (sales.js + index.html + sw.js; no database, rules, pos.html, returns.js, shifts.js, till_verify.js or gate.js change).
//   - MARGIN. General > Finance > "Margin" (also in the header menu): gross profit and margin % by item or by category, for the period buttons' period, from COST. Nothing is stored: Sales.marginBook() (sales.js)
//     sums the records stock already reads. Revenue = what was really taken (line totals after discounts, offers and wholesale prices) less voids / refunds on the day they were made, plus priced Issue Item rows
//     (internal issues carry no price, so they are never margin). COST of a sale = the average price paid for the PRICED stock received up to that moment (approved, not rejected, purchasePrice > 0; at the same minute
//     a receive counts first, as in stockBook), so a later price rise never rewrites an old margin. Nothing priced received yet: the item's current cost, marked EST. No cost at all: NOT COSTED, shown on its own and
//     left out of the margin %, never guessed (coverage says what share of the revenue has a cost). A refund takes back the cost the SALE had; goods that come back damaged (restock:false) keep their cost.
//     Packs and cartons cost their base units. Money is worked in whole ngwee per line, so rows, categories and totals add up to the ngwee.
//   - NOT INCLUDED: commodities (bought in bulk, shown under purchases in the P&L; their revenue is reported apart), write-offs and stock-count losses. VAT is not separated (amounts as entered).
//   - DIFFERS FROM THE P&L on purpose: the P&L costs every sale at the average of ALL receipts ever (also later ones); the Margin report costs each sale as at its own moment. They agree while prices are steady.
//   - Pro, behind the same switch as the P&L (profit_loss): no new feature key, so gate.js is unchanged. The period is the app's own filterPeriod (one call over the days that have records, one memo entry), so it covers
//     exactly the days Sales History and the P&L do, history limit included. Export: the existing PDF button (General > Margin), following the grouping and filter on screen; the total row is always the whole period.
//   - NO CHANGE TO RECORDS: no new fields, nothing uploaded, no database rules, and pos.html does not call marginBook, so the tills do not have to update together. Only index.html calls Sales.marginBook, so
//     sales.js and index.html must go out together (both are precached; the CACHE bump above refreshes them). scripts/till/ may keep its copy of sales.js: till_verify.js does not use marginBook.
//   - Tests: test_margin.js (the engine against the real sales.js and returns.js: hand-worked cases, real validated sale and refund records, 300 random histories against a brute-force calculation) and
//     test_margin_main.js (the screen, period rule, memo cache, escaping and export, cut out of index.html and run against the real sales.js).
// Previous: v0.3.72 (2026-11-15) — Till roadmap step 30: expiry dates and batches (sales.js + pos.html + index.html + sw.js; no database, rules, returns.js, shifts.js, till_verify.js or gate.js change).
//   - BATCHES. A batch is what one delivery brought in: the optional Batch / Lot No. (new on the Receive and Edit Receive forms; Scan Receive already had it) and the Expiry Date of its received row. Same batch no. + same date = one
//     batch; a row with neither is the undated batch (stock that does not expire, and every delivery before this version). Nothing is stored: Sales.expiryBook() (sales.js) replays the records the stock formula reads, in date/time
//     order, and gives every sale and issue to the batches FIRST-EXPIRED-FIRST-OUT, so the batches of an item always add up to its stockBook() balance (property-tested over 300 random histories).
//     A sale takes the batch that expires first and is still in date on the day of the sale (undated stock last); expired stock only when nothing in date is left. A return that goes back on the shelf goes to the batches its sale
//     line came from. An issue that names its batch (batchNo / expiryDate on the generalIssued row, as the write-off below does) comes off that batch only; an issue that names none goes FEFO, expired stock first.
//   - EXPIRED = the expiry date has arrived (today or earlier), the rule the dashboard alert always used, on the app's own date (today() = the UTC date, so a date turns expired at 02:00 Zambia time).
//   - TILL (pos.html). An item with expiry data shows "N expired - do not sell" and, within 30 days, "N expire <date>" on its tile; "in stock" and the low-stock test count only stock that is in date (the main app still shows the full
//     stock, expired included); an item that is all expired reads "All expired". Charge is refused while the cart would have to be sold from expired stock (a line in the cart says so); the way out is to remove it, write it off, or
//     correct a wrongly typed date. There is no manager-PIN override: a PIN approval would need a new audit event in shifts.js and database_rules.json, and the sale record has nowhere to say who allowed it. Items with no expiry data
//     behave exactly as before, and commodities keep their own per-batch stock (v0.3.36).
//   - MAIN APP (index.html). General > Actions > "Expiry" lists the batches that are expired or expire within 30 days (or all batches with stock), with what is LEFT of each, and a Write off button on expired ones: one ordinary
//     internal generalIssued row (reason Expired, no price, never a sale) that names its batch, with an audit entry. The dashboard EXPIRED STOCK / EXPIRING SOON warnings now come from the same batches: a batch is flagged only while
//     it still has stock on the shelf, and the quantity is what is left (before, a batch stayed flagged for ever, even when it had all been sold, and showed what was received).
//   - ALL TILLS MUST BE UPDATED TOGETHER: pos.html now calls Sales.expiryBook, so a phone that still has the old sales.js cannot load the till catalog. sales.js and pos.html are both precached; the CACHE bump above refreshes them.
//   - Tests: test_expiry.js (the engine, 631 checks, run against the real sales.js and returns.js), test_expiry_till.js (the catalog, tile and Charge block cut out of pos.html), test_expiry_main.js (the Expiry screen, write-off and
//     dashboard alerts cut out of index.html). scripts/till/ (nightly check) is unaffected: till_verify.js and the records it reads did not change.
// Previous: v0.3.71 (2026-11-15) — Till roadmap step 29, follow-ups: stock counts are measured against the stock AT THE TIME OF THE COUNT, a count can be applied to stock, and a stocktake is approved in one tap (index.html + sw.js; no database, rules, pos.html, sales.js or gate.js change).
//   - FALSE SURPLUS FIXED. The Stock Count tab's "Latest Count vs System" table and the dashboard STOCK VARIANCE warnings compared the latest count with TODAY'S stock (itemAvail), so after a big count everything that sold
//     afterwards looked like a surplus. Both now compare with the system stock at the moment of the count (Sales.stockBook until that minute: the same formula and 'until' as the count history and the Scan Stocktake review).
//     _countSysFor(rows) works the counts out in time order, one stock book alive at a time, and keeps the answers while the records stay the same. The tab shows "System Now" and "System at Count" side by side; the
//     history table uses the same helper (2,000 counts: about 0.6 s, was about 5.8 s with one stock book per count).
//   - APPLY COUNTS TO STOCK (Admin, never automatic; General > Stock Count > "Apply counts to stock", asks for the admin password). Until now a count only measured the gap, so a shortage stayed in the system for ever. Applying a
//     count writes ordinary rows that the ONE stock formula (and the till) already read, so the formula itself is unchanged: adjustment = counted - system stock at the moment of the count (sales since stay as they are).
//     A shortage is a generalIssued row (internal, reason "Stock count shortage", issueType 'count': no price, no customer, never a sale); a surplus is a generalInventory row received at no cost (purchasePrice 0, so purchases
//     and the weighted-average cost do not move). Rows are dated now, carry countAdj = the count's id and have the id 'cadj_<count id>', so the same count can never be applied twice (two phones, a double tap). The rows ARE the
//     record that a count was applied: deleting them makes the count applicable again. Only the latest approved count of an item is offered, only if no newer count waits for approval and no adjustment is dated after it.
//     The Stock Count tab marks applied counts ADJUSTED and the dashboard raises no variance warning for them. The new issue type is hidden in the Issue Item forms. One audit entry per application: "Stock Count Adjustment".
//   - APPROVE BY STOCKTAKE. In Pending Approvals the pending rows of one stocktake (same stId) are ONE card: short / over / exact against the system at count time, the ten largest gaps, and Approve all / Reject all
//     (Admin or Manager, with a confirmation; one audit entry per stocktake). Single counts and one-row stocktakes keep their own cards.
//   - Not changed: the commodity batch variance warnings (batchAvail / batchPhysical), which the stocktake does not write.
//   Test: test_stocktake_followups.js (the new code cut out of index.html, run against the real sales.js; 37 checks).
// Previous: v0.3.70 (2026-11-15) — Till roadmap step 29: stocktake by scanning (index.html + sw.js; no database, rules, pos.html, sales.js or gate.js change).
//   - General tab > Actions > "Scan Count" (Pro, pos_till; Admin and Manager, like Scan Receive). Scan with a USB/Bluetooth scanner or the phone camera: one scan = one more of that item, in the unit whose barcode it was
//     (a carton scan counts its whole factor). Codes are found exactly as in Scan Receive and the Till; an unknown or shared code counts nothing and is listed. Each line has - / + and a typed quantity.
//   - The count is blind: while scanning the screen shows only what was counted. Review then shows system against counted per item, biggest gaps first, with the gap valued at cost where the item has a cost price.
//     A counted total can be typed over in Review; an item with no barcode (or none on the shelf) is counted from "Not counted yet" (type the quantity, or 0), filtered by category or name.
//   - Save writes ONE normal generalStockCounts row per counted item (the same shape the Stock Count form writes: physicalCount in the BASE unit, itemName, itemId, date, time, notes; stampEntry, so a Manager's counts wait for
//     approval) plus an additive stId that groups the rows of one stocktake. So the Stock Count tab, its history, the approval list and the audit log need no change. One audit entry: "Scan Stocktake".
//   - Each row's date and time are the moment THAT item was last scanned or changed, not the moment Save was pressed. The Stock Count history already works the variance out against genStock(until that moment), so a sale made
//     after the shelf was counted is never a shortage or surplus. Review uses the same book (Sales.stockBook until), built once per distinct minute.
//   - Items not counted are NOT saved and keep their last count; nothing is ever set to 0 for the user. No stock is adjusted (like every stock count, this measures the gap; whether a count should adjust stock is an open decision).
//   - Draft: the count is kept on this phone (localStorage, per depot and login) after every change, like Scan Receive. Pause closes the screen and keeps it; Discard (after the question) removes it; Save removes it.
//   - Known, not changed here: the Stock Count tab's "Latest Count vs System" table and the dashboard STOCK VARIANCE warnings compare the latest count with TODAY'S stock (itemAvail), so after a big count every item that sells
//     afterwards shows a false surplus there. The history table (count-time stock) is right. A Manager's stocktake makes one pending approval per item (there is no approve-all).
//   Test: test_scan_stocktake.js (the stocktake code cut out of index.html, run against the real sales.js).
// Previous: v0.3.69 (2026-11-15) — Till roadmap step 28, follow-up 2: Scan Receive keeps an unsaved delivery, and takes damaged, expiry and batch per line (index.html + sw.js; no database, rules, pos.html, sales.js or gate.js change).
//   - Draft: the scanned list, supplier, date and payment are saved on this phone (localStorage, per depot and login) after every change and when the app goes to the background. Opening Scan Receive again
//     offers to continue it (OK) or delete it and start fresh (Cancel). Save and Cancel (after the discard question) remove it. Another phone or login never sees it.
//   - Per line, under "Damaged, expiry, batch": Damaged (in the scanned unit, at most the quantity), Expiry date, Batch / lot no. Same convention as the Receive form: received = everything that came, good + damaged = received,
//     condition good / damaged / all-damaged. So damaged units are still counted in stock until issued as "Damaged / spoiled" (step 24), exactly as with Receive. Expiry goes in the row's expiryDate (the Received tab already shows it);
//     the batch goes in a new additive batchNo and in the notes (BATCH ...). Edit and reports keep working: the data node is open, no rule is needed.
//   - Not covered yet (step 30): expiry alerts, selling the oldest batch first, stock by batch. Two batches of one item in a delivery: use "Another batch of this item" on the line (it opens a new line; scans go to the newest).
//   Test: test_scan_receive.js also covers the draft and the damaged / expiry / batch rows.
// Previous: v0.3.68 (2026-11-15) — Till roadmap step 28, follow-up: scanning a code no item has (index.html + sw.js; no database, rules, pos.html, sales.js or gate.js change).
//   - Scan Receive: a code no item has is no longer a dead end. It is listed under the scan box (several can wait) and an Admin can CREATE the item with that barcode (name, unit; it goes into the delivery at once;
//     the Price List still needs its selling price) or GIVE the barcode to an existing item that has none. Both follow Manage's rules (Admin only, plan item cap, no duplicate name) and are audit-logged. A Cashier,
//     Manager or Staff login is told to ask an admin. Skip drops a code. An item that already has a barcode is never changed here: a second code for it is a pack or carton in item details.
//   Test: test_scan_receive.js now also covers the unknown code, new item and give-barcode paths.
// Previous: v0.3.67 (2026-11-15) — Till roadmap step 28: receiving stock by scanning (index.html + sw.js; no database, rules, pos.html, sales.js or gate.js change).
//   - Receive tab > "Scan Receive" (Pro, pos_till): scan a delivery with a USB/Bluetooth scanner (scan box + Enter) or the phone camera (BarcodeDetector, same rules as the Till camera). One scan = +1 of that item,
//     in the unit whose barcode it was (item, pack or carton, step 26). EXACT barcode / SKU / unit barcode only: an unknown or shared code adds nothing and says so. Each line: qty and cost (per the scanned unit,
//     prefilled from the last cost). One supplier, date and payment status for the delivery. Save writes one normal generalInventory row per line in the BASE unit (qty x factor, cost / factor, notes "SCANNED..."),
//     updates the item's cost, and logs one "Scan Receive" audit entry. Staff entries follow the usual pending-approval rule. Stock, Received tab, reports and the Till are unchanged.
//   Test: test_scan_receive.js (the scan and save logic cut out of index.html). Previous version below.
// Previous: v0.3.66 (2026-11-15) — Till roadmap step 27: retail and wholesale price levels (sales.js + shifts.js + pos.html + index.html + database_rules.json + sw.js).
//   - Prices: an item keeps its RETAIL price (Price List, as before) and may have a WHOLESALE price per base unit, plus an optional "wholesale from" quantity. Set in the Price List (two new boxes
//     under each item and commodity) or in the item's details (which also has an optional wholesale price for each pack / carton; blank = wholesale price x contains). Saved as
//     DATA.inventoryPrices[name].wholesalePrice / wholesaleMin, DATA.commodities[i].wholesalePrice / wholesaleMin and item.units[].wprice. A wholesale price that is not BELOW the retail price
//     (of that unit) is never used, and the editors refuse it.
//   - Customers: Contacts > a customer > "Price level at the till" = Wholesale customer (contact.priceLevel = 'wholesale').
//   - Settings > Wholesale prices (Admin): OFF until switched on (depotInfo.wholesaleOn), and who may make a sale wholesale (depotInfo.wholesaleBy): 'pin' (default: a Cashier or Staff login needs a
//     manager PIN, an Admin or Manager login does not) or 'any'. Takes effect on each till after it syncs.
//   - Till: a line is sold at the wholesale price when (a) the sale is a wholesale sale, chosen on the new "Wholesale prices" row of the cart (a wholesale customer needs no PIN and the payment
//     screen then starts with, and keeps, that customer), or (b) the item's total in the basket reaches its "wholesale from" quantity (counted in base units over every line of the item, so a carton
//     plus singles add up; the tile says "Wholesale K8.00 from 12" and the cart says what to add). Items with no wholesale price stay retail. The cart shows "Wholesale price (retail K10.00)" under
//     the line; the receipt, the printed slip and the Sales History reprint say it too.
//   - Offers (step 25) and wholesale are never added together: each line takes whichever is CHEAPER for the customer, the wholesale price or the retail price with its offer (a tie goes to wholesale).
//     A manual discount (step 18) is a share of the value after wholesale prices and offers. A held basket, a resumed one or one restored after a reload does NOT keep its wholesale prices
//     (like a discount): choose them again. Wholesale prices switched off, or a customer who stops being wholesale, put an open sale back at retail with a message.
//   - Record: a wholesale line is simply sold at its lower price (line.price is what was charged), so totals, stock value, voids and refunds, Sales History and every report need NO change.
//     New, additive: line.level ('wholesale') + line.listPrice (the retail price per sold unit, higher than price) and, when the sale was chosen as a wholesale sale, the header's priceLevel
//     ('wholesale') + priceLevelBy (the person, the manager whose PIN approved it, or "Customer: <name>"). A line that reached its quantity by itself is tagged but has no header (nobody chose it).
//   - Audit log: a WHOLESALE entry for every sale chosen as wholesale (who allowed it, how much below retail). Nothing else in the audit log changed.
//   - database_rules.json MUST BE PUBLISHED BEFORE the phones update: sale lines accept level and listPrice, the sale accepts priceLevel and priceLevelBy. Until it is published a wholesale sale
//     (or a line that reached its quantity) is refused by the cloud and waits in the phone's outbox; retail sales upload as before. DATA prices and contacts need no rule (the data node is open).
//     ALL TILLS MUST BE UPDATED before wholesale prices are switched on: a phone still on the old till would sell at retail and could drop a wholesale sale it downloads.
//   - scripts/till/ (nightly check) needs the new sales.js and shifts.js beside till_verify.js, which itself is unchanged (it runs sales.js validate(), which now checks the wholesale fields).
//     New Node tests: test_levels.js (engine, record, ledger, audit log, nightly check), test_pos_levels.js (the till's cart code cut out of pos.html), test_price_levels_admin.js (item details and
//     Price List saves cut out of index.html).
//   - Not covered yet: the CSV import / export has no wholesale columns; there is no third price level; the Z report and the day close-out do not show a "wholesale given" figure (the sale's
//     lines and the audit log do); the quantity break counts one item at a time (no "any 12 drinks" across items); margin reports are step 31.
//   Files: sales.js + shifts.js + pos.html + index.html (Price List, item details, Contacts, Settings card, reprinted receipt, SW_VERSION) + database_rules.json + sw.js. returns.js, gate.js and till_verify.js are unchanged.
// Previous: v0.3.65 (2026-11-15) — Till roadmap step 26: multiple units, each / pack / carton (sales.js + returns.js + shifts.js + pos.html + index.html + database_rules.json + sw.js).
//   - Item details (Manage Inventory Items): OTHER UNITS, up to 3 per item: name, contains (how many of the item's base UNIT), barcode (optional), price (optional; blank = selling price x contains).
//     Saved as item.units. Stock, receiving, issuing, stock counts and the Price List stay in the BASE unit. A barcode, SKU or unit barcode must belong to ONE item and ONE unit: the editor,
//     the CSV import and the till all check it (the till refuses an ambiguous scan, as before).
//   - Till: scanning a pack or carton barcode adds that unit; a line that has other units shows a unit picker (changing it re-prices the line and merges it into a line already in that unit);
//     the same item in two units is two lines; the tile lists the other units; "only N in stock" counts base units across all of an item's lines; offers are worked on the base-unit
//     equivalent of a line; held baskets and restored carts re-price each line from its own unit (a unit the item no longer has keeps its stored price and is named in the notes).
//   - Record: a line sold in another unit carries factor + base (additive; absent for the base unit and for every sale before this version). qty, price, total, discount and offers stay in the
//     SOLD unit. Stock (stockBook, soldById), issuedRows (rows for the main app's reports: in BASE units, with soldQty / soldUnit / soldFactor for display) and returns (Returns.forStock)
//     use qty x factor. A refund or void line copies factor/base from its sale line and must be in the same unit. X and Z item lists keep one row per unit. Commodities are not sold in units.
//   - database_rules.json MUST BE PUBLISHED BEFORE the phones update: sale and return lines accept factor (up to 100000) and base. Until then a sale in a pack or carton is refused by the cloud and
//     waits in the outbox; sales in the base unit upload as before. ALL TILLS MUST BE UPDATED before units are used: a phone still on the old sales.js would count a carton as one unit of stock.
//   - scripts/till/ (nightly check) needs the new sales.js, returns.js and shifts.js beside till_verify.js, which itself is unchanged. New Node tests: test_units.js (record, stock, returns, reports,
//     nightly check), test_pos_units.js (the till's unit code cut out of pos.html), test_item_units.js (the editor's save cut out of index.html).
//   - Not covered yet: the CSV import / export has no unit columns; Price List edits the base price only (a unit's own price is set in item details); price tiers are step 27.
//   Files: sales.js + returns.js + shifts.js + pos.html + index.html (item details, SW_VERSION) + database_rules.json + sw.js. gate.js and till_verify.js are unchanged.
// Previous: v0.3.64 (2026-11-15) — Till roadmap step 25: promotions (sales.js + shifts.js + pos.html + index.html + database_rules.json + sw.js).
//   - Settings > Promotions (Admin): offers the till gives BY ITSELF, so the cashier does nothing. Four kinds: a percentage off; a special price per unit; N for a price
//     (3 for K20); buy N get M free. Each covers chosen items (stock items and commodities, by id) and/or whole categories, between two dates (both days included, the shop's
//     own calendar), on chosen weekdays; percentage and special price can need a minimum quantity. An offer can be switched off (kept) or deleted. They are DATA.promotions
//     and reach the tills with the normal sync, like prices.
//   - The rules are Sales.promoApply() in sales.js, whole ngwee, the same code the editor's checks (promoCheck) and the till run. Each LINE gets the ONE offer that saves the
//     customer most (the first listed wins a tie); offers do not stack on a line. A percentage is rounded down; a bundle or free units apply to whole bundles only and the rest of
//     the line is charged normally; a special price or bundle can never raise a price; no offer can take off more than the line is worth. An offer works on one item's line at
//     a time: there is no "any 3 drinks for K30" across different items (not built; a later step).
//   - The till: the offer shows under the line ("Offer: Sugar 3 for K20  -K8.00"), a short hint when one more unit would earn it ("Add 1 more: 3 for K20.00"), a green tag on the
//     item tile, an "Offers applied" row above the total, and on the receipt, the printed slip and the Z report. Offers are judged at the moment the cart is drawn and again when
//     Charge opens (an offer that ended in between redraws the cart and says so before any money is taken), so the payment screen and the saved sale always agree. A held or
//     restored basket gets today's offers, like today's prices.
//   - The record: an offer is a DISCOUNT WITH A NAME. line.discount stays "all the money off this line", so line.total, netPrice(), stock value, Sales History and the returns maths
//     need no change. New, additive: line.promoDiscount / promoId / promoName and the header's promoDiscount (their sum). A sale whose whole discount is offers has discountBy =
//     "Promotion", so a phone still on the old sales.js accepts it instead of dropping it. A refund of part of an offer line gives back that share of what was paid (the existing
//     rule for discounted lines); the last unit takes whatever is left, so a whole line always comes back to exactly what was paid.
//   - A cashier's discount (step 18) is now a share of the value AFTER the offers (the cashier limit means "5% of what the customer would otherwise pay"). Z reports and the day
//     close-out show "Offers applied" apart from "Discounts given"; the Audit log lists only a person's discount (an offer is not something anyone allowed).
//   - database_rules.json MUST BE PUBLISHED, and BEFORE the phones update: lines accept promoDiscount / promoId / promoName and the sale accepts promoDiscount (each checked, and no
//     bigger than the discount). Until it is published a sale with an offer is refused by the cloud and waits in the phone's outbox (nothing is lost, the till shows its usual
//     upload warning); sales without an offer upload as before. DATA.promotions needs no rule: the data node is open to the depot like the rest of DATA.
//   - till_verify.js is unchanged: it runs sales.js validate(), which now also checks that the promotion fields add up. New Node tests: test_promos.js (engine, record, returns,
//     reports, nightly check), test_pos_cart.js (the till's own cart code cut out of pos.html), test_promo_admin.js (the Settings code cut out of index.html).
//   Files: sales.js + shifts.js + pos.html + index.html (Promotions card, close-out, reprinted receipt, SW_VERSION) + database_rules.json + sw.js. gate.js and returns.js are unchanged.
// Previous: v0.3.63 (2026-11-14) — Till roadmap step 24: Issue Item is for internal issues only (index.html + sw.js; no database, rules, pos.html or gate.js change).
//   - Where the Till is available (not the Play Store build, and a plan with pos_till) SELLING happens only at the Till. Issue Item now records stock that leaves WITHOUT a sale:
//     transfer to another site, staff use, damaged / spoiled, expired, lost / stolen, sample / donation, other internal use. It asks for a reason (and "Sent to", "Taken by" or
//     "Purpose" for transfers, staff use and other), shows what is available, warns when more than that is issued, and has no price, customer, payment status or receipt. It takes
//     no receipt number, so the till's receipt numbers are not used up. Multi Issue does the same for its general-item lines; its commodity lines are unchanged.
//   - Such a row is a normal generalIssued row with internal:true, issueType and issueTo, sellingPrice 0 and nothing owed. It reduces stock like any issue (stock = received - issued -
//     sold + returns is unchanged) but, having no price, it never reaches Sales History, the shift totals, the debts list or revenue. Edit (single or bulk) keeps it that way: price,
//     customer and payment cannot be added to it. The audit log line says "Internal: <reason> ... (not a sale)".
//   - Issued tab: an All / Internal / Sales filter, a reason badge and the destination on internal rows, no receipt button for them. CSV export gains Reason and To / For at the end.
//   - Sales History's "+ New Sale" now opens the Till. Where the Till is not available the old Issue Item form (price, customer, payment, receipt) is unchanged, so nobody loses the
//     ability to record a sale. Earlier priced Issue Item rows are untouched and still list in Sales History.
//   - Commodity issues (Commodities tab) are not changed by this step.
// Previous: v0.3.62 (2026-11-14) — Till roadmap step 23, part 2: Sales History is built from the ledgers (index.html + sw.js; no database, rules, pos.html or gate.js change).
//   - The list is one row per till receipt and one per void/refund (read from the sales and returns ledgers), over the period chosen above the tab (Today / week / month / year / all /
//     date range; newest 150 shown), instead of today's item rows only. The main app's own Issue Item rows that carry a selling price are listed with them, as before; issues with no price are not.
//     Printing a row prints the whole basket or the void/refund slip. Commodity sales made at the till now show too (they did not before).
//   - Today's card and the period summary are worked out from the same records: revenue = sales less voids and refunds, "Paid" = money taken less money handed back (all methods), credit = still owed.
//   - The overlay is NOT retired: stock, reports, P&L, cash flow, customers, search and the AI context still read the till rows it puts in generalIssued / commodityIssued.
// Previous: v0.3.61 (2026-11-14) — Till roadmap step 23: the Sales tab becomes "Sales History" (index.html + sw.js; no database, rules, pos.html or gate.js change).
//   - The tab under Stock > Sales is now "📜 Sales History", the back-office view of sales: today's figures, the daily close-out, receipts and the period summary. A line at the top
//     says so and points to the Till for selling and for voids and refunds. Nothing in the view's figures, close-out or receipts changed.
//   - The Pro lock screen says "Sales History". The upgrade prompt now has its own label for it (it used to show the raw key daily_sales and name the Growth plan; it is a Pro feature).
//   - The feature key is still daily_sales, so no plan, licence or saved setting is affected.
// Previous: v0.3.60 (2026-11-14) — Till roadmap step 22: the management dashboard (index.html + sw.js; no database, rules, pos.html or gate.js change).
//   - Dashboard, Admin and Manager only, Pro plan like the till: a "Till Today" card with the day's net sales (sales less voids and refunds, summed from the same ledgers as
//     the daily close-out), what was taken by cash / MTN / Airtel / card / on credit, the shifts open right now with what each drawer should hold (a shift still open from an
//     earlier day is flagged), the shifts closed today with their cash variance, the low-stock list, and the Open Till button.
//   - While the card shows it replaces the Quick Actions "Open Till" button and the LOW STOCK lines of the alert block, so nothing is listed twice. Settings > Dashboard
//     Widgets > "Till Today" switches it off, and both come back.
//   - Shift records are re-read when they change (other tills' shifts arrive every minute) and also while offline, from this device, and the dashboard redraws when they do.
// Previous: v0.3.59 (2026-11-14) — Till roadmap step 21, follow-up: depot delete, wrong phone clocks, and a nightly check of till records (gate.js + pos.html + index.html + database_rules.json + sw.js).
//   - Delete account (Settings): refused while the company has any till record (sales, voids/refunds, shifts, shift closes, audit entries). Those are append-only, and
//     the database rules now also stop a depot admin from deleting a depot that holds any. The app asks the cloud BEFORE it frees any username or wipes anything, so a
//     refusal changes nothing and says why; no signal also stops it cleanly. Support (the super-admin uid, mdm-admin) can still close such an account.
//   - Wrong phone clock: the rules refuse a sale, void/refund, shift open or shift close stamped more than 2 days ahead of the server (the audit log is exempt: it must
//     always be able to record). So the till measures its clock against the server (a tiny write to depots/<depot>/clock/<till>, every 5 minutes online, on coming back
//     online and before a shift is opened) and, while the phone is 6 hours or more out (the AM/PM mistake, a wrong day), pauses sales, voids/refunds and shift open/close
//     with a message to fix the date and time. A measurement counts for 10 minutes by the phone's own clock, so fixing the clock frees the till at once; no signal, or rules
//     not published yet, means "unknown", never "wrong". A phone that says it is before November 2026 is always refused. gate.js: restCloud.put + clockNote / clockDue / clockProblem.
//   - database_rules.json MUST BE PUBLISHED (and BEFORE the phones update): new depots/<depot>/clock/<till code>; `at` capped at server time + 2 days on sales, returns,
//     shifts and shiftCloses; the depot-delete rule. Until it is published nothing breaks: the clock check just cannot measure (so never blocks).
//   - Not fixable in the rules, so checked afterwards: line totals, lineCount, qtyTotal and payment sums (rules cannot add up a list). till_verify.js (Node, not shipped to
//     phones) re-checks every till record and the sums against sales / returns / shifts, for the nightly backup job.
//   Files: gate.js + pos.html + index.html (account delete check, SW_VERSION) + database_rules.json + sw.js. sales.js, returns.js and shifts.js are unchanged.
// Previous: v0.3.58 (2026-11-14) — Till roadmap step 20: audit-log entries for the till (shifts.js + pos.html + index.html + database_rules.json + sw.js).
//   - Settings > Audit Log (Admin) now shows what happens at the till, with who, when and who allowed it. It covers steps 14-19:
//       Shift opened; shift closed (expected, counted, SHORT / OVER, FORCED when someone else closed it, the note)
//       Discount given (amount, %, who allowed it, manager PIN or own limit, reason)
//       Void and refund (the sale, reason, who allowed it, money paid back)
//       X report taken (a manager's look at someone else's shift says so), Z report shown or reprinted (COPY), saved day Z printed (main app)
//       Manager PIN let a cashier leave the till (who allowed it); wrong manager PIN (what it was for, tries left); PIN pad locked
//       A login added or removed in Settings > Users (a Cashier included; the password is never logged)
//     Already logged and unchanged: Manager PIN set / removed, Till exit PIN switch, Till discount settings, Daily Close Out.
//   - HOW. The till cannot call logAuditEvent(): that writes into DATA, one blob where the last write wins, which is exactly why sales, shifts and returns live
//     outside it. So the till's lines reach the Audit log the same way its sales do:
//       1. Events that ALREADY have a record are not written twice. Shifts.auditEntries() reads them from the record itself (shifts/, shiftCloses/, the discount
//          fields on sales/, returns/), so the log cannot disagree with the ledger and a line cannot go missing.
//       2. Events with NO record of their own (X report, Z shown / reprinted, PIN let someone leave, wrong PIN, pad locked) are written by the till as new
//          append-only records, tillAudit/{id} (id K7F2-A<time><3 random>, create-only), through shifts.js log(). Same IndexedDB store, outbox and download as
//          the shifts (no schema change). The PIN typed is never stored.
//       3. index.html _auditAll() = DATA.auditLog + Shifts.auditEntries(...), read fresh each time. The viewer (newest 100) and the PDF export both use it. Nothing
//          is copied into DATA.auditLog, so two phones cannot double a line and the 2000-line cap cannot trim till lines. Main-app events still use logAuditEvent.
//     Best effort: a failed till log is a console warning only; it never stops a sale, a PIN or a report. A till that has not claimed its code logs nothing.
//   - database_rules.json MUST BE PUBLISHED: new depots/<depot>/tillAudit node (create-only, only for a registered till, event limited to the five above, every field
//     checked). Until it is published the till still sells, opens and closes shifts and uploads them as before; only the audit records wait in the outbox on the
//     phone (nothing is lost) and the till's shift-upload warning shows. Publish it BEFORE the phones update.
//   - Not logged: a discount put on a cart that was never sold; each press of Print (the report is logged when it is shown); idle auto-logout (nobody is there);
//     password resets. Till lines are readable by every signed-in phone of the depot, like shifts and sales; closing that is step 21.
//   - shifts.js: new 'audit' record kind (auditRecord / validateAudit), create(env).log(), auditEntries(); push sends audit records last, pull fetches them last.
//     shiftsOf() and openShiftOf() ignore them, so shifts behave exactly as before. sales.js, returns.js and gate.js are unchanged; shifts.js was already precached.
//   Files: shifts.js + pos.html + index.html (Audit Log viewer and export, user add / remove, day Z print, SW_VERSION) + database_rules.json + sw.js.
// Previous: v0.3.57 (2026-11-14) — Built-in printer, no more limits: pictures (logo, tables, ID cards, books), long jobs in parts, RawBT install link (index.html, pos.html, sw.js).
//   - Print style (Settings > Printer): Auto = receipts as text, documents as pictures; Plain text; Pictures for everything. A picture is the page drawn in black and white and sent as
//     ESC/POS raster, so the logo, tables and layout print. Wide tables fit best on 80 mm paper or at Normal size. If drawing fails the job prints as text instead.
//   - Staff ID cards and book/spreadsheet prints now go to the built-in printer too (ID cards as a white card with a black border to save ink).
//   - Long jobs are no longer sent to the browser print dialog: they are cut into parts of at most 200 KB; part 1 goes at once, a bar asks for a tap before each next part
//     (Chrome only allows the hand-off right after a tap). Auto prints a document that needs more than 3 picture parts as compact text to save paper.
//   - If RawBT is not installed, the hand-off now opens its Play Store page instead of doing nothing (index.html and the Till in pos.html). Settings > Printer has a Get RawBT link.
//   - pos.html: the Till's Printer dialog no longer wipes the Print style setting when it saves. No database or rules change.
// Previous: v0.3.56 (2026-11-14) — Built-in printer switch in Settings; Print buttons print straight to the terminal's printer (index.html, sw.js).
//   - Settings > Printer (Admin and Staff): Built-in printer tick, Thermal paper (Auto / 58 mm / 80 mm), Print size, Test print. Per device; same localStorage key as the
//     Till's Printer button (mdm_till_printer), so one switch covers both the Till and the main app.
//   - ON: receipts, void/refund slips, Z reports and the subscription receipt print by RawBT with no print screen. Payslips, reports and other documents keep their
//     screen, but its Print button prints straight to the printer. Needs the free RawBT app. OFF: the browser print dialog, as before. No database or rules change.
// Previous: v0.3.55 (2026-11-14) — Till roadmap step 19: voids and refunds as new records linked to the sale (returns.js NEW + sales.js + shifts.js + pos.html + index.html + database_rules.json + sw.js).
//   - returns.js (new, loaded by pos.html and index.html): returns/{returnId}, create-only and append-only like sales and shifts. A VOID takes back the whole sale in the shift it
//     was taken in; a REFUND takes back some or all lines at any time. Each has a reason, the manager who allowed it, and points at the sale. The customer's unpaid balance is
//     cleared first; only the rest is money handed back. A damaged return is not put back in stock. Numbers come from the till's receipt counter (K7F2-R000125).
//   - Till: new Returns button (find the sale, choose lines or void, reason, how the money goes back, manager PIN for anyone but Admin/Manager, slip prints in the browser or by RawBT).
//     Cash handed back comes off the drawer: expected cash, close shift, X and Z reports and My sales all show it.
//   - Main app: stock, reports, customer balances and the daily close-out count the returns (a return is booked on the day it is made, so a closed day never changes).
//   - database_rules.json: new returns node (create-only, only once its sale is in the cloud). Publish it BEFORE using Returns on more than one phone.
//   - sw.js: returns.js is precached. The offline rule for scripts now also covers shifts.js and returns.js (it only listed gate.js and sales.js, so shifts.js was not served from the cache offline).
// Previous: v0.3.54 (2026-11-13) — Printer text size: Font A forced, new Text size setting (default Large) (pos.html, index.html SW_VERSION only, sw.js).
// Previous: v0.3.53 (2026-11-13) — Printer paper width: new Auto option (default; 58 mm on a handheld), Test print adds a width ruler (pos.html, index.html SW_VERSION only, sw.js).
// Previous: v0.3.52 (2026-11-13) — Till auto-print on built-in thermal printers (pos.html, index.html SW_VERSION only, sw.js).
//   - Till header > Printer: choose Browser print dialog (as before) or RawBT thermal (ESC/POS, 58/80 mm), switch on auto-print after each sale, Test print.
//   - Settings are per device (localStorage mdm_till_printer). No database or rules change.
// Previous: v0.3.48 (2026-11-13) — Settings fix (index.html, sw.js).
//   - The Till discounts card (step 18) was hidden from every Settings category, so the Admin could never switch discounts on
//     and the till never offered them. It now shows under Settings > Account & Security, after Manager PIN. No data or rules change.
// Previous: v0.3.47 (2026-11-12) — Email-based accounts, editable company location (index.html, sw.js, database_rules.json, mdm-admin.html, mdm-mail.gs).
//   - Signup no longer collects a contact name or phone. Email is required and is the only contact detail (licenseContacts/<id>/contactEmail).
//   - Email is verified with a 6-digit code sent from support@nexlitedigitalsolutionslimited.digital by the Google Apps Script mailer (mdm-mail.gs).
//     Existing accounts and staff logins are prompted after sign-in until verified. Admin password recovery now uses an emailed code.
//   - Subscription applications carry the email (replaces phone). The admin app can reject an application and emails approvals and rejections.
//   - Company name stays permanent (it is the identity). Country, province and district are editable in Settings and never touch licenses/<id>.
//   - Needs: deploy mdm-mail.gs and paste its URL into MAIL_ENDPOINT (index.html and mdm-admin.html); PUBLISH the new database_rules.json.
// Previous: v0.3.46 (2026-11-12) — Landing page refresh (index.html + sw.js).
//   - New landing page: top bar with Sign in, hero with a sample till receipt, then the Till (scan, cash / MTN Money / Airtel Money / card,
//     credit sales, hold and resume, numbered receipts, discount limits), shifts and cash-up, and the rest of the app's features, plan cards
//     built from TIER_META / _TIER_BULLETS (renderLandingPricing), a closing sign-up call to action and the support links.
//   - The 30-day trial wording is no longer shown on the landing page or the Plans & Pricing page. Trial logic, the signup note and the
//     in-app trial banners are unchanged. The Text size control moved to the landing page footer.
//   - No new files, no database_rules.json change. gate.js, sales.js, shifts.js and pos.html are unchanged.
// Previous: v0.3.45 (2026-11-12) — Till roadmap step 18: discounts with caps or a manager PIN (sales.js + shifts.js + pos.html + index.html + database_rules.json).
//   - The Admin switches discounts on in Settings -> Till discounts (OFF by default, so nothing changes until then): "a cashier may give up to X% of the
//     basket" (default 5) and "nobody may give more than Y%, even with a PIN" (default 20, never above 90). depotInfo.discountOn / discountCapPct / discountMaxPct.
//   - The till shows a Discount button in the cart (only when switched on). One discount for the whole basket, as a percentage or an amount, with an optional
//     reason. A Cashier or Staff login gives up to X% alone; more, up to Y%, asks for a manager PIN on the same PIN pad as step 15 and the approver is saved;
//     an Admin or Manager login gives up to Y% alone; nobody gives more than Y%. With no PIN set, a cashier simply cannot go above X%.
//   - The discount is shared over the lines in whole ngwee and saved on the sale: each line's `discount`, the sale's `discount`, `discountBy` (who allowed it)
//     and `discountReason`. line.total is the amount AFTER the discount, so the sale total, the Z report's item list, stock value and the main app's revenue
//     (issued x selling price: the overlay now carries the price actually charged) all stay right. A sale with no discount has none of these fields.
//   - A percentage is rounded down per line, so a limit of 5% can never be tipped over by rounding. A PIN approves a percentage: adding items keeps it;
//     removing items so the same amount becomes a bigger share takes it off, with a message. It is checked again when Charge opens and when payment
//     completes, and a policy switched off or tightened takes it off too. It is NOT kept when a sale is held, resumed or restored after a reload (it must be
//     allowed again), and the till says so.
//   - Receipt (till preview and print, and Sales History print): lines at their value before the discount, then Subtotal, Discount, TOTAL. The reason is
//     not printed. X and Z reports, the day close-out and the saved day Z show "Discounts given", already inside the total.
//   - sales.js: validate() checks the line discounts, that the sale's discount equals their sum, and that a discount names who allowed it; Sales.discountPolicy /
//     discountSplit / discountJudge are the rules, shared by the till and the tests. shifts.js: report() and dayReport() add discountGiven / discountCount.
//   - database_rules.json MUST BE PUBLISHED: sales/{id} gains optional discount, discountReason, discountBy, and lines/{i} an optional discount (never more
//     than price x qty). Until it is published, only a sale WITH a discount is refused by the cloud (it stays on the phone and is retried); every other sale uploads as before.
//   - Soft control, like step 15: the PIN is checked on the phone against the PIN records that travel with the depot data. It stops the casual over-discount,
//     not a determined attacker with the phone; the cloud rules cannot know the cap (it is a setting), they only keep the numbers consistent.
//   - Not in this step: a discount on one line (the record already allows it), the discount in the Audit log (step 20), a discount on a void/refund (step 19).
//   Files: sales.js + shifts.js + pos.html + index.html (Settings, receipt, close-out, SW_VERSION) + database_rules.json + sw.js. gate.js is unchanged.
// Previous: v0.3.44 (2026-11-12) — Till roadmap step 17 follow-up: a shift that crosses UTC midnight is counted on ONE day (shifts.js + index.html).
//   - FIX: a shift that ran across UTC midnight (02:00 Zambia time) was listed on both days' close-outs, so its variance and its count were added into both days,
//     while its sales sit on the days they were taken. Now a shift is listed on exactly one day: the day it was CLOSED (when its drawer was counted), or the day it
//     was OPENED while it is still open. Sales are not touched: each stays on the date it was taken, so the day's sales and cash figures are unchanged.
//   - A shift opened on an earlier day and closed today shows "(opened <date>)" in the close-out and on the printed day Z, with one line saying it is counted in full
//     on the day it was closed (its count includes cash taken on the earlier day). The saved close-out keeps openedDate for each shift; older records have none and print as before.
//   - A shift left open from an earlier day stays the amber "Also still open from an earlier day" warning. It is no longer also a "NOT CLOSED" row in the record of a later day.
//   - shifts.js: dayReport() only. No new records: database_rules.json, gate.js, sales.js and pos.html are unchanged.
//   - Still not in: cash paid out of the drawer (19), manager PIN for reprints / discounts (18), reprinting the Z of any earlier shift and the shift list for managers (22/23).
//   Files: shifts.js + index.html (close-out, SW_VERSION) + sw.js.
// Previous: v0.3.43 (2026-11-12) — Till roadmap step 17: X and Z reports, and the daily close-out becomes the day's Z (shifts.js + pos.html + index.html).
//   - X report: a printable reading of the shift that is open now (sales, items, money by method, float, cash that should be in the drawer). Records nothing,
//     changes nothing, any number of times. Button "X report (does not close)" in the shift sheet; an admin or manager can also take it for another cashier's open shift.
//   - Z report: the final figures of a closed shift, taken from its shiftCloses record (so it equals what was counted), plus the item list from the ledger.
//     "Z report (print)" appears right after Close shift; "Reprint last Z report" (marked COPY) is on the Open shift screen. The shift id is its number: no Z counter exists.
//     If the phone does not hold every sale of that shift, the totals still print and the item list is left out rather than shown wrong.
//   - Both use the receipt paper (logo, brand colour, print rules, Save as PDF). pos.html: paperTop() is now shared by receipt and reports.
//   - shifts.js: report('X'|'Z'), dayReport(date, ...), itemsOf(): pure functions, nothing stored. No new records, so database_rules.json is unchanged.
//   - Main app (index.html loads shifts.js and reads the shift records, synced every minute with the sales): the daily close-out is now the DAY'S Z.
//     FIX: expected cash used to treat every paid till sale as cash, so MTN, Airtel and card sales inflated it. It is now the cash payment lines of the till's sales
//     + the main app's own cash issues. Mobile money, card and credit are shown separately. Commodity sales at the till are now included (they were not before).
//     The day cannot be closed while a shift opened that day is still open ("Close out anyway" for a shift that cannot be closed; the record lists those shifts).
//     An empty cash-counted box is refused (it used to save as 0). The saved record keeps the old fields and adds zRef ('Z-' + date), till figures and one line per shift.
//     "Print Z report" on the closed card prints the saved day Z (shifts, difference per shift, items). Audit line extended.
//   - Not in this step: cash paid out of the drawer (19), manager PIN for reprints / discounts (18), shift list for managers (22/23).
//     Known limit: a shift that spans UTC midnight (02:00 Zambia time) is listed on both days but its sales land on the day they were taken.
//   Files: shifts.js + pos.html + index.html (loads shifts.js, close-out, SW_VERSION) + sw.js. gate.js, sales.js and database_rules.json are unchanged.
// Previous: v0.3.42 (2026-11-11) — Till roadmap step 16: open and close shifts, expected versus counted cash (shifts.js NEW + pos.html + sales.js + database_rules.json).
//   - A shift is one cashier on one till: Open shift (the float, the cash already in the drawer) -> sales -> Close shift (the cash counted).
//     Header button + pill: "Open shift" / "Close shift". A till with no shift opens straight onto the Open shift sheet (Close = browse only).
//   - A real sale needs an open shift of the person logged in; every sale record now carries shiftId (sales.js, optional: older sales have none).
//     A practice sale needs no shift. Checked again, under a lock, at the moment of saving, so a second tab cannot sell into a shift just closed.
//   - Close: shows sales, total, money by method, credit, float, cash sales and "cash that should be in the drawer" (= float + CASH taken on that
//     shift's sales, change already out). The cashier types the count; short / over / balanced shows live; optional reason. The close record keeps
//     expected, counted, variance, totals, first/last receipt. Final: no edit, no reopen.
//   - One shift per till at a time. A shift left open (idle logout, phone put away) is still there at next login: the same cashier carries on; anyone
//     else is blocked and an admin or manager can close it for them (record says forced:true, closedBy). The float for the next shift starts at the last one.
//   - Step 15 now uses the real thing: shiftOpen() = the person logged in has an open shift on this till and is not an admin/manager. Closing the shift is
//     the way out that needs no PIN. A cashier blocked by someone else's shift is not asked for a PIN.
//   - Records: shifts/{id} (open) and shiftCloses/{id} (close), create-only, uploaded and downloaded like sales (IndexedDB "mdm_shifts", own database).
//     Rules: database_rules.json needs publishing, it adds shifts, shiftCloses and the optional shiftId on sales. Until published, shift and sale uploads
//     that carry a shiftId are refused by the cloud, retry and wait in the outbox; nothing is lost on the phone.
//   - Also: the stale cart hint "Sales are not saved yet" is gone (it now shows the shift hint). shifts.js is in the precache list.
//   - Not in this step: X/Z reports and print (17), cash refunds / pay-outs in the drawer (19, shifts.js already takes them as `out`), audit-log lines (20),
//     the management view of shifts in the main app (22/23). Known limit: a till whose browser storage was cleared gets a new identity and an open shift
//     of the old one stays open in the records (an admin closes it with step 22).
//   Files: shifts.js (new) + pos.html + sales.js + database_rules.json + sw.js + index.html (SW_VERSION only). gate.js is unchanged.
// Previous: v0.3.41 (2026-11-11) — Till roadmap step 15: manager PIN to leave the till (gate.js + index.html + pos.html).
//   - An admin or manager sets a 4-6 digit PIN in Settings → Account & Security → Manager PIN (asks for their account password;
//     stored as a salted PBKDF2 record on their user, u.pin; never in clear). Changes are audit-logged (the PIN itself never is).
//   - The Admin switches on "Require a manager PIN to leave the till while a shift is open" (depotInfo.tillExitPin, off by default,
//     can only be switched on once someone holds a PIN). Then a Cashier or Staff login in the till gets a PIN pad when it taps Log out
//     or Main app; an admin or manager PIN unlocks it. Cancel stays in the till. Admin and Manager logins are never asked.
//   - 5 wrong PINs in a row lock the pad for 1 minute on that phone (counter in localStorage 'mdm_pin_lock').
//   - NOT asked: idle auto-logout, a logout made in the main app, and the "till unavailable" cards (no till, so no shift).
//   - Shifts do not exist yet (step 16). shiftOpen() in pos.html is the one place that decides "a shift is open"; until step 16 it
//     means "a Cashier or Staff login is signed in at the till". Step 16 swaps in the real shift state.
//   - gate.js gained the shared PIN rules (Gate.pinRecord / pinCheck / pinFindApprover / pinRequired / pinLockState / pinFailed).
//   - Takes effect on a till phone once it has synced the depot data (the PIN record and the switch travel in it). Before that sync
//     that phone does not ask. Soft control: the record travels with the depot data, so it stops the casual walk-away, not a
//     determined attacker with the phone; the real lock-down of data access is step 21.
//   - Known gap until step 16: a cashier who opens index.html directly (not via the till) can use its Log out card without a PIN.
//   Files: gate.js + index.html + pos.html + sw.js. sales.js and database_rules.json are unchanged.
// Previous: v0.3.40 (2026-11-11) — Till roadmap step 14: the Cashier login (index.html + pos.html).
//   A new role, "Cashier", for the person who only sells. Admin adds it in Settings → Users → Add User (role "Cashier (till only)").
//   - Signs in and goes straight to the Till (pos.html). Waits for the licence check first, so a suspended / pending / grace account
//     shows a card with the reason instead of a till that will not open. If the till refuses to open and sends the cashier back, the
//     card stays (no redirect loop): the guard is a 15-second mark in sessionStorage.
//   - Sees nothing else: bottom nav, menu, global search and the Assistant are hidden, every tab is forced back to the home card
//     (showTab and render), and the home card has only Open Till, Log out and Change password. The till's "Main app" button is
//     hidden for a cashier and replaced by "My sales": today's sales by this cashier (count, total, collected per payment method,
//     still owed on credit, each sale), from the ledger on the phone, read-only. A full shift report (float, counted cash) is
//     roadmap steps 16-17.
//   - The till's own hints that say "in the main app" (no items yet, no price, no customers, till not set up) tell a cashier to ask the
//     admin / log in online instead, since a cashier has no main app.
//   - changePw() now writes "Password updated" to the live element: updateData() re-renders the page hosting the card (the cashier's
//     home card), so the message used to land on a detached node and the cashier saw no confirmation. Same fix helps any role.
//   - Exempt from the pending-approval rule: stampEntry() stamps a cashier's entries 'approved'. Till sales were already approved
//     (the ledger overlay in sales.js), and a cashier has no entry forms in the main app, so nothing changes for sales; the rule is
//     now explicit.
//   - The cashier's cloud access is the least-privilege 'staff' entry in authorizedUids (_grantAuthorizedUid), which the existing
//     database rules already allow to create sales. No rules change.
//   - Per-role auto-logout (Settings) now lists Cashier. Not offered in the Play version (the till is off there).
//   Limit: this scopes what the cashier SEES. Like the Staff role, the phone still holds the depot's data and the cloud session can
//   reach the whole depot node; closing that is roadmap step 21 (database rules), not this step.
//   Files: index.html + pos.html + sw.js. gate.js, sales.js and database_rules.json are unchanged.
// Previous: v0.3.39 (2026-11-11) — Till step 13: the till's printed receipt (pos.html).
//   The till already showed one multi-line branded receipt per basket (logo or initials, brand colour, shop name, district, phone,
//   receipt number, date, cashier, every line, total, payments, change, balance, customer). This version fixes what stopped it
//   being a receipt you can hand over:
//   - BUG: the receipt of a SAVED sale was stamped "PREVIEW — NOT A SALE". finalizeSale passes an empty tag for a real sale, and
//     showReceipt() turned '' into the preview text (tag||'PREVIEW...'). Now only a missing tag means preview; '' means no stamp.
//   - A fully paid sale now carries a "PAID IN FULL" tag in the brand colour, next to the existing ON CREDIT / PART PAID tags (not
//     on practice sales).
//   - Print layout: @page margin 0, so Chrome adds no URL/date header and footer; the receipt carries its own padding. Compact
//     spacing so a 9-line basket fits one page. Each item (name + price line) is kept whole across page breaks and the totals,
//     payments and footer block is kept together, so a long basket breaks between items and the footer is never left alone.
//     Checked at Letter and at an 80 mm roll width.
//   - Brand colour: a light brand colour (yellow, pale tones) now gets dark initials and a dark TOTAL instead of white-on-yellow
//     and yellow-on-white. Dark colours, the default green included, print exactly as before.
//   - Print sets the page title to "Receipt <number>" while the print dialog is open, so "Save as PDF" proposes that file name; it
//     is restored after printing.
//   Files: pos.html + index.html (SW_VERSION only) + sw.js. gate.js, sales.js and database_rules.json are unchanged.
// Previous: v0.3.38 (2026-11-11) — Till step 12: camera barcode scanning (pos.html).
//   New camera button in the Sell screen's scan bar. It opens a full-screen scanner that uses the browser's own BarcodeDetector
//   (Chrome / Samsung Internet on Android, installed PWA included; no library, works offline). The button is only shown where
//   BarcodeDetector exists; Safari and desktop Chrome on Windows/Linux keep the scan box (USB/Bluetooth scanner or typing).
//   The camera stays open for a whole basket. Each read goes through the new resolveCode() (pos.html), which the scan box now
//   uses too, so a camera read follows the same exact barcode/SKU rule: no name search, two items with one code add nothing.
//   Only a barcode near the middle of the picture counts; two different ones in view add nothing. A code that stays in view is
//   added once. EAN/UPC/Code 128 are accepted on one frame, other formats must be read twice in a row. A 13-digit read that
//   starts with 0 also matches the same product stored as a 12-digit UPC-A, and the other way round (camera only). Beep and
//   vibration on each read, torch button where the camera has one, stock warning in the scanner. Camera is switched off on Done,
//   Escape, app to background and page hide. Scans count as activity for the idle logout.
//   Files: pos.html + index.html (SW_VERSION only) + sw.js. gate.js, sales.js and database_rules.json are unchanged.
// Previous: v0.3.37 (2026-11-11) — Till scanning is exact (pos.html) + version constants brought back in step.
//   Scan box, on Enter: a code must equal a barcode or SKU exactly (case-insensitive). Before, a code with no exact match fell
//   back to the typing search and was added if exactly one item was left, so a short or unknown scanned code that sat inside
//   another item's barcode, SKU or name could add the wrong item. Now a value with no space and a digit in it (4006381333931,
//   SB-001) counts as a code and never falls back; only words (sugar, coke 500) keep the one-item-left shortcut. If two items
//   share a code nothing is added and the message names them (the item form and the CSV import already refuse a shared code,
//   so this only guards data that got in another way). Also: v0.3.36 raised CACHE here but left index.html's SW_VERSION at
//   v0.3.35, which drives the Median ?_mv= reload, the shell cache name and the version shown in Settings. Both are v0.3.37 now;
//   always bump them together. Files: pos.html + index.html (SW_VERSION only) + sw.js.
// Previous: v0.3.36 (2026-11-11) — Commodity stock per BATCH now follows the same formula.
//   Till sales of a commodity name no batch, so until now they sat in a pseudo batch "TILL SALES" (negative stock) while the
//   real batches never went down. Sales.batchBook (sales.js, NEW) splits the one formula by batch: batch stock = received -
//   issued - sold, with each sale line allocated to the batches FIFO (oldest stock first) by replaying the records in date/time
//   order. Nothing is stored, so a backdated receive simply re-works the allocation; the batches always add up to the commodity
//   total the till shows (stockBook). A sale bigger than the stock at that moment shows as a negative on the batch it last took
//   from, and the TILL SALES row only appears if a sale happened before any stock was recorded. index.html now uses it for
//   batchAvail (variance warnings, Issue and stock-count forms), the Available column on the Received/Issued tables (a till-sale
//   row shows the commodity's total after the sale), the Variance screen (including stock "at the count date"), the Batch Summary
//   (sold quantity and sales money now land on the real batch, so batch profit is no longer overstated) and the batch list used
//   for work-log stock tags. Period reports are flows over a date range, not balances: they already include till sales and are
//   unchanged. Files: sales.js + index.html + sw.js (pos.html, gate.js and database_rules.json are unchanged).
// Previous: v0.3.35 (2026-11-11) — Till step 10, ONE stock formula: stock = received - issued - sold + returns.
//   Sales.stockBook (sales.js) is now the only place stock is worked out; the till (pos.html) and the main app (index.html,
//   genStock) both call it, so they can never disagree. Nothing is stored: every figure is summed from records. Only approved
//   entries count (pending and rejected never do), sold is read straight from the ledger (the in-memory _sale overlay rows are
//   skipped, so a till sale is never counted twice), and returns are a real term, fed by void/refund records from roadmap step 19
//   (none exist yet). Replaced the copies of the old rec-minus-iss sum behind the dashboard stock cards and alerts, the Inventory
//   cards and stock value, the Issue form's "Available", stock counts (stock AT the count) and the inventory CSV. Those copies
//   disagreed: some counted pending entries, some did not. Now one rule, so one item shows one number everywhere.
//   Period reports (received/issued over a date range) are flows, not balances, and are unchanged. Commodity per-batch stock is
//   unchanged; the till totals a commodity with the same formula.
//   Files: sales.js + pos.html + index.html + sw.js (gate.js and database_rules.json are unchanged since v0.3.34).
// Previous: v0.3.34 (2026-11-11) — Till step 9, the append-only sales ledger (sales.js NEW + pos.html + index.html +
//   gate.js + database rules). Completing a sale in the till now RECORDS it: one record, sales/{saleId} (saleId = the receipt
//   number), written once and never changed. It is saved on the phone first (IndexedDB "mdm_sales", with its "to upload"
//   mark, in one transaction) and only then does the cart empty and the receipt show; if that fails nothing is recorded and
//   the cart stays. It is then uploaded to depots/<depot>/sales/<saleId> (create-only in the rules, retried until it works,
//   a double upload is harmless) and the other tills' sales are downloaded. Sales are NOT written into the DATA blob, so two
//   tills selling at once cannot overwrite each other. Stock on the till = received - issued - sold (by item id). The main
//   app overlays the ledger on DATA in memory (rows flagged _sale, never saved or synced as part of DATA) so stock, reports,
//   close-out and customer balances include till sales; those rows cannot be edited or deleted. Sales are in JSON backups.
//   Until roadmap step 10 replaces the overlay with stock = received - sold + returns. NOT YET: receiving payment on a till
//   credit sale (it needs its own append-only record). PUBLISH database_rules.json (new sales node) BEFORE using the till.
//   sw.js: sales.js is precached and served network-first, exactly like gate.js.
// Previous: v0.3.33 (2026-11-10) — Till step 8, receipt numbers (gate.js + pos.html + index.html + database rules).
//   A sale gets a number like K7F2-000123 = this device's till code + its own counter. The code is CLAIMED IN THE CLOUD
//   (depots/<depot>/tills/<code>, create-only in the rules), so two tills can never share one: no more 1-in-thousands
//   chance. The claim needs the network once per device; until then the till will not number a sale (a practice sale,
//   which uses no number and is not counted, still works) and the main app keeps the old #XXXXXX. The counter is saved
//   and read back before the number is handed out, under a cross-tab lock, so tabs share it and a crash leaves a gap but
//   never a repeat; a wiped or damaged record gets a NEW code. The main app's single and multi issue now use the same
//   series and print it. PUBLISH database_rules.json (new tills node) BEFORE using the till. sw.js logic unchanged.
// Previous: v0.3.32 (2026-11-10) — Till: Firebase start-up fix + live-cart autosave (pos.html).
//   (1) The till's inline script ran before its `defer`red Firebase SDK tags, so firebase.initializeApp never ran:
//   App Check was never activated and POS.idToken() always returned null. Init now waits for DOMContentLoaded (the page
//   still paints without waiting for the SDK; with no SDK it carries on without a cloud session, as before).
//   (2) The open cart is autosaved on the device after every change and restored after a reload; a cart left by a tab
//   that died (browser killed, phone restarted) is moved into Held, marked "recovered", by the next till tab that opens.
//   A tab still in use is never robbed of its cart (Web Locks tell live tabs from dead ones). Not a sale: nothing is
//   recorded and no stock moves. pos.html change + version bump; no sw.js logic changes.
// Previous: v0.3.31 (2026-11-10) — Till step 7, held sales: "Hold sale" in the cart parks the basket, and a
//   "Held (n)" button under the search box lists the parked baskets and resumes or discards one. Baskets are kept on
//   the device (localStorage, one list per depot), so they survive a reload, a logout or an offline spell and are
//   shared by every till tab. Resuming parks any cart that is open, then re-reads the prices from the Price List.
//   A cart left open at logout / idle timeout is parked instead of lost. A held basket is not a sale: nothing is
//   recorded and no stock moves until it is paid (steps 8-9). pos.html change + version bump; no sw.js logic changes.
// Previous: v0.3.30 (2026-11-10) — Till step 6, payment: Charge opens a payment screen (pos.html) with cash
//   received + change, MTN Money / Airtel Money (reference required), card, split payments, and the balance on a
//   customer's account (credit / partial, same creditStatus values as the main app). The paid receipt lists the
//   payments. NOTHING IS SAVED YET — the receipt is tagged "NOT RECORDED YET"; steps 8-9 commit the sale.
//   pos.html change + version bump; no sw.js logic changes.
// Previous: v0.3.29 (2026-11-10) — Open Till shortcuts: a row at the top of the hamburger menu's Quick
//   Actions and a full-width button under the dashboard Quick Actions tiles, both calling openTill() (same
//   plan/read-only checks as the Till tab). Hidden for Staff and in the Play build, like the Till tab.
//   index.html change + version bump; no sw.js logic changes.
// Previous: v0.3.28 (2026-11-10) — Prices are preset before any sale: every issue (single, multi,
//   commodity) is blocked until the item/commodity has a price on the 💲 Price List; a blank sale price now
//   takes the list price, a typed price is a one-off override. Sales and edits no longer rewrite the list price
//   (only the Price List does). The Price List also lists stock that has records but no item-master entry.
//   index.html change + version bump; no sw.js logic changes.
// Previous: v0.3.27 (2026-11-10) — Price List: new 💲 Prices button (Admin) on the General and Commodities
//   tabs opens one screen to set the selling price of every stock item and every commodity before any sale,
//   with search, an "only unpriced" filter, Enter-to-next-field and a single save. Stock items keep using
//   inventoryPrices[name].sellingPrice; commodities get a new sellingPrice on the commodity record. The
//   commodity Issue form and the multi-issue form now pre-fill from the list, and the Till prices commodities
//   from it (no more guessing from the last sale). index.html + pos.html change + version bump; no sw.js logic changes.
//
// v0.3.26: (2026-11-10) — The Till (pos.html) is now on every plan: pos_till moved from the
//   Pro list to the Free list in gate.js (Free, Starter and Growth get it too, and it keeps working after the
//   trial ends). The Till now also sells commodities: they appear in the item list with stock summed over all
//   batches and the latest sale price from their issue records. gate.js + pos.html + index.html change +
//   version bump; no sw.js logic changes.
//
// v0.3.25: (2026-11-09) — Item CSV import/export: Import CSV and Export CSV buttons in
//   Manage Inventory and the Item Names tab. Import matches rows to items by name and fills barcode,
//   SKU, unit, category, cost, price and VAT (optionally adding items not yet in the list), with a
//   preview before anything is written. Long item lists get a search box. index.html change +
//   version bump; no sw.js logic changes.
//
// v0.3.24: (2026-11-09) — Item master (step 1 of the point-of-sale roadmap): each
//   inventory item can now carry an id, barcode, SKU, unit, category and VAT code, edited from the new
//   Details button in Manage Inventory and the Item Names tab. Cost and selling price are edited in the
//   same form but stay in inventoryPrices (no second source of truth). No data migration: ids for
//   existing items are derived from the name. index.html change + version bump; no sw.js logic changes.
//
// v0.3.23: (2026-11-08) — App Check: reCAPTCHA site key corrected to match the console
//   exactly (two look-alike characters were swapped: "lI" should be "Ii"); Google's script reported
//   "Invalid site key". Key fixed in index.html (3 places) and mdm-admin.html. Bump only.
//
// v0.3.22: (2026-11-08) — App Check debug (?acdebug=1): messages now stay in an
//   on-screen panel with a Copy all button instead of disappearing as toasts; first line shows
//   page version, host and the key in use. Diagnostics only. Bump only.
//
// v0.3.21: (2026-11-08) — App Check: a synchronous error from grecaptcha.execute
//   (e.g. "Invalid site key") is now caught and shown instead of waiting 10s and reporting only
//   "reCAPTCHA timeout". Faster failure, clearer toast. No sw.js logic changes — bump only.
//
// v0.3.20: (2026-11-08) — App Check debug (?acdebug=1): the "skipped" toast now shows
//   the earlier failure reason instead of hiding it. Diagnostics only — no logic changes. Bump only.
//
// v0.3.19: (2026-11-08) — App Check: the reCAPTCHA site key in the code was one
//   character short (39 chars, one 'A' missing; real keys are 40), so reCAPTCHA never issued a
//   token and App Check showed 0% verified. Key corrected in all places. No sw.js logic changes — bump only.
//
// v0.3.18: (2026-11-08) — App Check fix: the reCAPTCHA→App Check token exchange
//   now sends the Firebase API key (?key=), as the SDK does — without it the exchange failed and
//   every request showed as unverified. Firebase Auth now also gets App Check tokens
//   (firebase-app-check-compat.js + activate in the <head> init block). Setup comment corrected.
//   No sw.js fetch/cache logic changes — bump only.
//
// v0.3.17: (2026-11-02) — Terms/Privacy wording: access levels and fees stated neutrally (no mention of arranging plans outside Google Play)
//
// v0.3.16: (2026-11-02) — footer reads "© <year> NEXLITE DIGITAL SOLUTIONS LIMITED"
//
// v0.3.15: (2026-11-02) — Play app (?src=play) consumption-only wording and screens; privacy policy and
//   terms brought in line with what the app actually sends to third parties. No sw.js fetch/cache logic changes — bump only.
//
// v0.3.14 (2026-11-01) — security hardening: contact details moved to a private node, depot
//   passwords no longer public for migrated depots, staff/admin roles, shared login lockout removed (Firebase
//   Auth throttles instead), App Check token on licence fetch. Needs the matching database.rules.json.
//   Play mode: the Google Play app opens /?src=play, which hides prices, payment screens and
//   payment links there (consumption-only); the website is unchanged.
//   No sw.js fetch/cache logic changes — bump only.
//
// v0.3.13: © Nexlite Digital Solutions Ltd footer links to the company site
//
// v0.3.12: photos, logos and contract scans are shrunk before they are stored
//
// v0.3.11: contact email is now support@nexlitedigitalsolutionslimited.digital
//
// v0.3.10: removed login debug output
//
// v0.3.10: removed TEMP DEBUG lines from login errors (they exposed internal depot IDs).
//
// v0.3.9 changes (2026-10-21) — Staff card: full work-log history:
//   - The staff card still opens with the 5 latest sessions; a "View all N sessions"
//     button swaps in every log for that staff member (date, task, quantity, net, paid
//     status, time in/out, deductions, notes, pending badge, edit button). Absence /
//     leave / sick entries and active shifts are labelled instead of showing 0 bags.
//     The list is built on first tap, so opening the card is no slower.
//   - Multi-role staff: each role box in "Work history by role" has its own
//     "View all N sessions as <role>" button (replaces the static "+N more" text).
//   - Display only — no data, pay or export changes.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v0.3.8 changes (2026-10-21) — Work Logs: subtotals per date and role:
//   - Work Logs table is grouped by date, then role. Each date + role block ends with a
//     Σ subtotal row: quantity per unit (bags / hours / days… never mixed), gross,
//     deductions and net. Counts approved, completed work logs only (same as the period
//     cards); pending / open logs are noted on the row. Shown when a block has 2+ logs.
//   - Subtotal rows are hidden while the search box is in use (they would not match
//     the filtered rows). Display only — no data, pay or export changes.
//   - When a date + role block has more than one task, a smaller row per task (same
//     quantity / gross / deduct / net columns) follows the overall subtotal.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v0.3.7 changes (2026-10-21) — Data-entry parity: every Edit form now matches its Add form:
//   - Edit Work Log: Role dropdown (multi-role staff) and Task list follow the chosen
//     staff/role, so a log can be moved to a task under another role; stock tag follows
//     the task; Overtime multiplier (was silently dropped on edit — OT logs lost their
//     OT pay when edited) and Notes are now editable. Priced-task check on save.
//   - Deduction lines (l.deductions[]) are kept in step with the edited total/reason.
//     Payslips read the lines first, so editing only the total used to be ignored.
//     Untouched multi-line deductions are preserved exactly (reason text no longer wiped).
//   - Attendance entries (absent / leave / sick) can now be edited (type, staff, date,
//     note); the matching leave-balance entry is updated with it.
//   - Bulk Edit Work Logs: "Task (same for all)" tick plus a Task dropdown on every row.
//     Quantity kept, earnings/rate unit recalculated at the new rate; logs whose role
//     has no such task keep theirs and are counted. Bulk edit now keeps OT pay, rate
//     unit and deduction lines consistent, and blocks attendance entries.
//   - Edit Issued Item: Customer. Edit Commodity Received: Supplier. Edit Commodity
//     Issued: Source Receive Record (traceability). Edit Staff: Date Joined.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v0.3.6 changes (2026-10-21) — Work log editing: tasks (Depot Assistant):
//   - Depot Assistant can now change the TASK on existing work logs in bulk
//     (new action bulk_edit_log_task), alongside bulk date and bulk quantity.
//     e.g. "change 20 August loading logs to stacking". Same date / task / staff
//     filters and the same edit-window + admin-password gates as the other bulk
//     edits. Quantity is kept; task, rate unit and earnings are recalculated from
//     the new task's rate. Logs whose role has no such task priced are skipped and
//     reported; the confirmation shows gross before → after.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v0.3.5 changes (2026-10-20) — Edit staff payments (single + bulk):
//   - Payments tab: ✏️ Edit beside 🗑 on every PAID row (admin only). Same guards as
//     delete: admin password + edit window. Staff is locked; date, amount, notes editable.
//   - Multi-task rows: tick / quantity / amount per task (same tick-list as Bulk Pay);
//     total is their sum; saves payTasks + payQtys. Old single-task payments open as
//     one row, plain payments as one "general, oldest first" amount.
//   - Each row's task is a dropdown of the priced tasks for that staff member's roles.
//     Switching task moves key/role/task/unit/rate together; money stays fixed and the
//     quantity is recalculated, or tick "keep quantity" to recalculate the money.
//   - One payment can be split across tasks (e.g. K300 loading + K200 stacking).
//   - Old label-only payments (task label, no payTasks): changing the task converts them
//     to targeted payments so the change really moves; the preview warns first.
//   - Review screen before saving: per task, how many entries go back to unpaid / become
//     paid. Overflow beyond a task's owed work falls into the general pool.
//   - Save keeps id, staffId, enteredBy, approvalStatus; writes an EDIT audit entry with
//     the old record. Paid/partial/unpaid is calculated live, so nothing else to fix.
//   - Payroll-run payments (runId): amount and task locked; only date and notes change,
//     so the run's payouts never go out of sync.
//   - Bulk edit: tick PAID rows (or "Select all paid" per staff) → "Edit selected" bar.
//     Change date, notes, amount (set / ± amount / ± %) and task for all; each row stays
//     editable. Payments outside the edit window, or staff without that task priced, are
//     skipped and listed. One save, one audit entry per payment, before → after total.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v0.3.4 changes (2026-10-20) — Cloud sync now sends only what changed:// v0.3.4 changes (2026-10-20) — Cloud sync now sends only what changed:
//   - Every sync used to upload ALL depot data (books, photos, contracts, logs).
//     Now the app remembers what the cloud last held and sends only the entries
//     that were added / edited / deleted (Firebase PATCH). First sync after
//     updating still sends everything once; after that only changes go up.
//   - Safe fallbacks to the old full upload: no baseline yet, another device
//     synced in between, cloud copy missing, or the server refuses PATCH.
//   - Offline edits no longer queue a full copy of all data each time (up to 50
//     copies re-sent on reconnect); the next sync sends just the changes.
//   - Full-upload time limit ceiling raised to 5 minutes for the one-off first sync.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v0.3.3 changes (2026-10-20) — Cloud sync fix ("Sync failing — signal is aborted without reason"):
//   - Root cause: the whole depot data blob is uploaded in one request and the
//     10s limit covered the entire upload, so on a weak mobile signal a large
//     blob (photos, contracts, logs) could never finish in time and sync stayed
//     broken. Not an HTTP/HTTPS problem — the database URL was already https.
//   - fbSet now scales its time limit with payload size (20s minimum, 3 min max).
//   - Timeouts now report "Connection too slow — timed out after Ns sending X KB"
//     instead of the browser's "signal is aborted without reason".
//   - No sw.js fetch/cache logic changes — bump only.
//
// v0.3.2 changes (2026-10-19) — Bulk Pay: tick the tasks to pay (staff with several roles / tasks):
//   - A person with more than one priced task now gets a tick-list instead of one amount box.
//     Every task has its own tick, quantity and amount. Type the quantity → the amount is worked
//     out from that task's rate; type the amount → the quantity is worked out. Tasks never affect
//     each other. Ticking the person ticks every task that has unpaid work; unticking clears all.
//   - The person's row shows the total of the ticked tasks: total quantity per unit (bags, days,
//     hours…) and total money. The row's amount box is read-only (it is that total).
//   - Works in every mode: Amount, From – To and Up to. In a period each task starts at its own
//     unpaid work in that period (its own quantity and money). Staff with one task are unchanged.
//   - The confirm dialog lists every ticked task (quantity + money), the person's total, then the
//     grand total quantity and money for everyone.
//   - Ticked tasks settle ONLY their own work entries: the payment is saved with payTasks and the
//     PAID / PARTIAL badges follow it (oldest entry of that task first). Money a task cannot absorb
//     falls back into the person's general pool. Payments without payTasks behave exactly as before.
//   - The Payments list shows each task's quantity + money and the total; the audit log lists tasks.
//   - Record Payment is unchanged (one task at a time).
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.3.1 (2026-10-19)
//
// v0.3.1 changes (2026-10-19) — Record Payment & Bulk Pay: pay for a period + total quantity:
//   - New "Pay for a period" box in Record Payment and in Bulk Pay, with three modes:
//       Amount   — the old way: type an amount (or a quantity).
//       From – To — pick two dates; the amount is the unpaid work dated between them.
//       Up to    — pick one date; it starts from the person's LAST PAY (the first work entry
//                  that is not fully paid yet) and pays everything up to that date.
//   - "Unpaid" is read from the same oldest-first allocation as the PAID / PARTIAL badges, so a
//     part-paid entry only counts what is still owed. In Bulk Pay each person gets their own
//     amount, quantity and start point; people with nothing unpaid are left unticked.
//   - The amount stays editable (part-payment); the quantity scales with it.
//   - Payments still settle the OLDEST work first. If a From – To period starts after older
//     unpaid work, a warning says that work will be settled first.
//   - Total quantity line at the bottom of both forms, totalled per unit (bags, hours, days,
//     trips, tons, custom units like month). Salaried staff show months (amount ÷ monthly salary).
//   - The period is saved on each payment (payMode / payFrom / payTo / payQtys), shown in the
//     Payments list, the confirm dialog and the audit log.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.3.0 (2026-10-19)
//
// v0.3.0 changes (2026-10-19) — Bulk Pay: pay by quantity of work (hours, bags, days…):
//   - Bulk Pay now has the same amount ⇄ quantity link as Record Payment. Every staff row
//     with a priced task gets a quantity box (Hours Worked, Bags Handled, Days Worked, Trips,
//     Tons or a custom unit, whatever that task is rated in) next to the amount. Type the
//     quantity and the amount is worked out from the task rate; type the amount and the
//     quantity is worked out. Staff with more than one priced task get a task picker, starting
//     on the task they last logged work under. Changing the task recalculates from whichever
//     box was edited last.
//   - New "Quantity of work — same for everyone ticked" field next to the same-for-everyone
//     amount. Use it with a role filter so everyone shares one unit (e.g. all loaders, bags).
//   - The quantity is saved with each payment (payQty / payTask / payUnit / payRate), shown in
//     the confirm dialog, the Payments list and the audit log, exactly like Record Payment.
//   - Salaried staff and staff with no priced task have no quantity box — amount only.
//   - Record Payment already had amount ⇄ quantity (v0.0.4) and is unchanged.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.9 (2026-10-19)
//
// v0.2.9 changes (2026-10-19) — cloud sync recovers from "HTTP 401 Permission denied":
//   - A 401 while a token was attached now force-refreshes the Firebase ID token and
//     retries once (fbGet / fbSet) before reporting a failure. Fixes stale tokens, including
//     phones whose clock is off so the SDK thinks an expired token is still valid.
//   - After a silent "Stay Signed In" start, requests wait up to 8s for the Auth session to
//     finish restoring instead of going out with no token (the old 4s limit was too short on
//     slow phones). Backs off for 30s after a miss so a truly lost session isn't slowed.
//   - The "not authorized" self-heal no longer loops. It used to clear its flag and re-sync
//     even when the grant write failed (which it always does for a uid not yet listed),
//     retrying every few seconds. Now one attempt per 10 min; the flag clears only if the
//     grant worked, so Settings and the pill show the real state.
//   - A successful cloud read clears stale "reconnect" / "not authorized" state, and the
//     Settings "Last cloud sync" label refreshes after every push instead of every 5 min.
//   - The "Not Authorized" dialog now shows the exact Firebase console path to add the uid.
//   - database_rules.json unchanged. No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.8 (2026-10-19)
//
// v0.2.8 changes (2026-10-19) — Payroll Run and the stock check are Pro plan features:
//   - Two new Pro feature keys: 'payroll_run' (Payroll Run) and 'stock_check' (Payroll
//     Stock Check). Both are added to TIER_FEATURES.pro, the upgrade-prompt labels and the
//     Pro card's bullet list, so the upgrade screen names them and sends people to Pro.
//     Trial still counts as Pro, so trial depots keep everything while the trial runs.
//   - Payroll Run gate: 🧮 Payroll (Staff tab) shows a 🔒 on Free / Starter / Growth and opens
//     the upgrade screen instead of Prepare Payroll. The steps that write data are gated too,
//     so a plan that lapses while the screen is open cannot finish: Review & lock run, the lock
//     itself, and Create payments (both the opening screen and the confirm button).
//   - Stock check gate: the 📦 Stock check tab inside Prepare Payroll shows a locked card, and
//     the "✓ 21,000 of 21,000 paid for" badge on stock rows is hidden (not locked, so stock
//     rows stay clean) with its breakdown screen refusing to open.
//   - Settings: the Stock Check Tolerance and NAPSA / NHIMA / PAYE sections show a locked
//     block with an Unlock button instead of the fields.
//   - Depot Assistant: "prepare payroll" says it needs Pro instead of opening the screen.
//   - NOT gated, on purpose: stock links on tasks, the commodity / batch tag on work logs,
//     who-entered-it records, the delete-stock warning, Advances & Loans and Labour Cost per
//     Bag. These are data entry and reports that were already there. Nothing stored is
//     touched or hidden: locked runs, payments already made and loan balances are kept and
//     still count in every other screen. They reappear in Payroll when the plan is Pro again.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.7 (2026-10-18)
//
// v0.2.7 changes (2026-10-18) — Advances & loans: reports, statements, Depot Assistant, staff view:
//   - GAP FIXED from v0.2.6: instalments taken from pay settle a person's work, but
//     several screens worked out "paid" / "unpaid" from staff payments alone, so a
//     withheld instalment would have shown as unpaid wages. Now counted everywhere:
//     Staff → Payments (per-role totals and each person's statement, which gets a
//     LOAN row "instalment withheld · run #n · no cash paid"), staff profile and profile
//     PDF, the monthly payslip (extra "Loan / advance instalment withheld" line and the
//     outstanding balance), the Staff Earnings CSV, and the period summary's payroll
//     table. Unpaid balances now agree with Prepare Payroll.
//   - Cash Flow: advances and loans handed to staff are cash OUT (breakdown row, totals
//     and the monthly trend); repayments received directly are cash IN. Instalments taken
//     from pay are not cash: they appear as a muted "withheld" line that is not counted,
//     because the staff payment is already net of them. Footnote explains this.
//   - Profit & Loss: no change to profit (a loan is not an expense); the "Staff actually
//     paid" note now also shows loan instalments withheld in the period.
//   - Depot Assistant: Admin accounts are given every loan with balance, repaid, status
//     and next instalment already worked out (loans are never date-trimmed, so an old loan
//     that is still owed is not missed) plus recent repayments, and the prompt explains
//     'payroll' (taken from pay, no cash) vs 'manual' (paid back directly) repayments.
//     Loan words (loan, advance, instalment, owe, repay…) pull in the staff topic. Manager
//     accounts get NO loan data — Advances & Loans is an Admin-only screen, so the Assistant
//     is not a side door. Staff logins get only their own loans (myLoans).
//   - Staff login dashboard: a "My Advances & Loans" card (own loans only) with what is
//     still owed and the next instalment; hidden when there is nothing outstanding.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.6 (2026-10-18)
//
// v0.2.6 changes (2026-10-18) — Advances & loans with automatic instalments:
//   - Staff tab → 🏦 Advances (Admin) and a 🏦 Advances & Loans button on each staff
//     profile (shows what the person owes). Record an Advance or a Loan: staff member,
//     amount, date given, how it was paid out (cash / Airtel / MTN / bank) and a
//     reference, then the repayment plan — number of instalments, one every month or
//     week, and the first due date (month-end by default). The form previews the
//     schedule (e.g. 4 × K225.00, 31 Oct → 31 Jan; the last instalment absorbs
//     rounding) and warns if the person already owes money. Admin password to save.
//   - Instalments come out of pay automatically. Prepare Payroll takes, per person,
//     everything scheduled up to the period end minus everything already repaid, so a
//     missed instalment is caught up by itself. It is capped at the pay available
//     (never makes net pay negative); whatever could not be taken stays due, is shown
//     on the person's card and listed under ⚠ Problems. A Pay-up-to hold is protected
//     first: instalments only come out of pay that is released in this run.
//   - Locking a run records the instalments (DATA.loanRepayments, source 'payroll')
//     and stores them in the run snapshot (loan, loan balance left, loanItems). They
//     settle the person's oldest work exactly like a payment does, so the pay-now
//     figure in Create payments is already net of the instalment and nobody is paid
//     the withheld amount twice. No cash moves, so they are not staff payments and do
//     not appear in the payments list or Cash Flow. Run cards, the review list and the
//     summary show the instalments; payslips (PDF and WhatsApp) show a "Loan / advance
//     instalment" line and the loan balance remaining.
//   - Per loan: ＋ Repayment (the person pays back directly — lowers the balance only,
//     wages untouched), 🗓 Reschedule (new plan for what is left, e.g. skip a month;
//     earlier repayments kept), ✂ Write off (partial or full, with a reason; the record
//     stays) and 🗑 Delete (only before any repayment). Each writes an audit entry.
//   - The loan itself is not a payment and never enters the oldest-first pool. A loan
//     paid out in cash lowers the Create-payments cash estimate; a cash repayment
//     received directly raises it. Problems also flags someone who has left while
//     still owing money.
//   - Stored in DATA.staffLoans / DATA.loanRepayments (both included in Clear All Data
//     snapshots). They sync inside depots/<id>/data, so database_rules.json is unchanged.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.5 (2026-10-18)
//
// v0.2.5 changes (2026-10-18) — Productivity report + Gang split:
//   - Staff tab → 📈 Productivity (Admin + Manager). Output per person per shift,
//     task by task, for the chosen period. A shift is one person's work on one
//     task in one day (two clock-ins the same day on the same task are one
//     shift). Per person: shifts, total, average per shift, best shift, output
//     per hour (only from logs that have time in/out) and the gap to the task's
//     average. A by-day table shows crew size against output and each person's
//     average that day. Filter: All shifts / Solo only / Gang only.
//   - Counts approved, completed work logs with a quantity. Day-rate and hourly
//     tasks, salaried staff and late/pooled stock-gap logs are left out; units
//     are never mixed across tasks. Read-only.
//   - Staff tab → 👥➗ Gang Split (Admin + Manager). One total for the whole gang
//     on one role, task and date, shared out as an ordinary work log per person:
//     equally, by hours worked (prefilled from time in/out, editable), or by a
//     custom share (e.g. 1.5 for a team leader). Shares always add up to the
//     total exactly; bag tasks can be split in whole bags (default).
//     Live preview of each person's share and the total pay before saving.
//   - Gang logs carry the stock tag (remembered like Bulk Log), the same approval
//     rules (Manager entries wait as pending) and an audit entry. Each log has a
//     gangId, so the Work Logs row shows a 👥 Gang split chip (people and total
//     worked out from the gang's own logs) and Productivity can separate them.
//     Pay, payments, stock check and payroll treat them as normal work logs.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.4 (2026-10-18)
//
// v0.2.4 changes (2026-10-18) — Stock rows: "paid for" badge + Labour budget:
//   - Received / Issued rows (commodities and general inventory) whose stock has a
//     linked task get a small badge, e.g. "✓ 21,000 of 21,000 paid for". Tap it for
//     the per-task breakdown (admin also sees labour earned, paid and per bag).
//   - "Paid for" = bags on approved work logs tagged to that commodity / item,
//     counted as paid in the same proportion as the staff member's payments have
//     settled them (oldest work first, as in Paid / Partial / Unpaid). Each task is
//     counted on its own, so offloading + stacking never add up. A log goes to the
//     stock record nearest its date (same batch when tagged); spill-over goes to the
//     next nearest, and bags beyond the stock show as "over". The stock-check
//     tolerance decides when a small gap still shows ✓. Hidden from Staff logins.
//     Amber = some bags not logged or not yet paid, red = more logged than stock.
//   - Budget targets get an optional Labour Budget. Budget vs Actual shows it against
//     Actual Pay (earnings − deductions on approved work logs tagged to the item in
//     the selected period) with a used-% bar, what is left or over, and how much of
//     it has been paid out. A Labour summary row totals every line that has one.
//     A target can now be saved with only a labour budget.
//   - Read-only apart from the new budget field; no pay figure changes.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.3 (2026-10-18)
//
// v0.2.3 changes (2026-10-18) — Profit & Loss: Labour cost per bag:
//   - The Profit & Loss view (General Inventory and Commodity tabs) gets a
//     Labour Cost per Bag section, under the Cost of Goods Sold breakdown and for
//     the same period as the rest of the report.
//   - Source: approved, closed work logs tagged to a commodity or inventory item,
//     grouped by commodity/item and direction (Received / Issued), then by batch
//     ("All batches" plus one line per batch; logs with no batch show as "No
//     batch"). Labour = earnings − deductions, the same measure as Staff Wages.
//   - Each task is worked out on its own (task cost ÷ bags that task logged) and
//     a line's per-bag figure adds its tasks together, so a bag that is offloaded
//     and then stacked is not counted twice. Tap a line for the task breakdown.
//   - Labour on tasks that logged no bags (day rate) is shown as "no bags logged"
//     and kept out of the per-bag figure. Salaried staff and untagged logs are not
//     in the section; the footnote says how many untagged logs and how much.
//   - Read-only; nothing is saved. No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.2 (2026-10-18)
//
// v0.2.2 changes (2026-10-18) — Payroll: Batch payslips:
//   - Each locked run in the Runs view gets a 🧾 Payslips button (Pro, admin).
//     The window lists everyone in the run with a tick box (all / none / only
//     people paid now).
//   - 📄 One PDF: every ticked person on their own page, from the run's locked
//     snapshot (earnings, salary, carried forward, deductions, unpaid leave,
//     earlier payments, advances, net payable, held to the next run, pay now,
//     and the payment method and reference once paid). Print / Save PDF, or
//     Share from the print window.
//   - Per person: 🧾 PDF (single page) and 💬 WhatsApp, which opens a chat with
//     the number on the staff profile (260XXXXXXXXX) with the payslip as text.
//     A WhatsApp link cannot attach a file; use the person's PDF + Share for that.
//     People with no usable phone number show "no phone number".
//   - Each export writes an audit entry. Run figures are never changed.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.1 (2026-10-18)
//
// v0.2.1 changes (2026-10-18) — Payroll: Mobile money CSV:
//   - New 📱 Mobile money CSV button in the Create payments form (the ticked
//     people paid by Airtel or MTN, before you pay) and on each locked run in
//     the Runs view (its recorded Airtel/MTN payouts).
//   - Columns: Name, Phone, Amount, Network, Reference. Phone comes from the staff
//     profile, written as 260XXXXXXXXX (0977… and 977… are converted). Rows are
//     sorted by network then name; download all, MTN only or Airtel only (portals
//     usually take one network at a time), or copy the CSV as text if downloads
//     are blocked. A real CSV file is built because the app's _csvDownload()
//     prints a PDF. Each download writes an audit entry.
//   - People with no usable phone number are left out and listed in red. A number
//     whose prefix looks like another network (MTN 96/76, Airtel 97/77, Zamtel
//     95/75) is flagged in amber but kept.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.2.0 (2026-10-18)
//
// v0.2.0 changes (2026-10-18) — Payroll: Cash notes + cash-balance warning:
//   - Create payments (from a locked run) gets a 💵 Cash block. It counts only
//     people paid in cash (the default method or a per-person override) and
//     updates live as you tick people or change methods.
//   - Cash note breakdown: the notes needed in total (for the withdrawal) and
//     per person (for envelopes), largest first, e.g. K100 × 12 · K50 × 3. The
//     note list is editable and defaults to 100, 50, 20, 10, 5, 2, 1 (1000, 500,
//     200, 100, 50 when the depot currency is KES). Anything below the smallest
//     note shows as "in coins".
//   - Cash available starts as an estimate from the app's records (all-time cash
//     sales in, minus stock purchases, minus cash staff payments; no opening
//     balance; payments with no method count as cash) and can be overwritten with
//     the cash actually held. A red warning shows when the cash payments are more
//     than it; an amber note shows when the whole payroll is more but the cash
//     part is not. The final confirm repeats the red warning. It never blocks.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.9 (2026-10-18)
//
// v0.1.9 changes (2026-10-18) — Payroll: Create payments from a locked run:
//   - Runs view: each locked run with people still owed shows 💸 Create
//     payments. The form has a payment date, a default method (Cash / Airtel /
//     MTN / Bank), a batch reference (prefilled RUN-<n>) and, per person, a tick,
//     a method override and an optional transaction reference.
//   - Admin password, then a confirm that says how many work entries get marked
//     paid. One staff payment is made per person (the run's pay-now figure), so
//     the existing oldest-first logic marks the oldest unpaid work as paid.
//   - Each payment stores method, reference, runId and runNumber, and shows
//     "RUN #n · METHOD · REF" in its note; one audit entry per payment.
//   - A person is paid once per run (run.payouts). Unticked people can be paid
//     later from the same run. The run's locked figures are never changed.
//   - Salaried payments get forDate = the run's period end, and Prepare Payroll
//     now counts a salaried payment by forDate (else its date), so paying a run
//     after the period ends does not reduce the next period's salary.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.8 (2026-10-18)
//
// v0.1.8 changes (2026-10-18) — Payroll: Review & lock the run:
//   - Pay view gets 🔒 Review & lock run (admin). The review lists each person
//     with their pay-now figure; every person must be ticked before Lock is
//     enabled. A warning shows if Problems still has items to fix. The lock
//     needs the admin password and refuses if the figures changed since the
//     review was opened, or if a locked run already covers the period/group.
//   - Locking saves an immutable snapshot to DATA.payrollRuns (synced and
//     snapshotted like other records): period, group, end date, Pay-up-to
//     limit, each person's earnings/salary/deductions/leave/paid/advance/net/
//     held/pay, the held entries (the carry-forward), totals and who locked it.
//     An audit entry is written. There is no unlock; fix things in the next run.
//   - New 🔒 Runs view lists locked runs, newest first, with each person's pay.
//   - Carry-forward and corrections: the next run (any period starting after a
//     locked run ended) adds "Carried forward" to net pay = unpaid work from
//     before its period. That is live, so it already holds the entries a run
//     held back and any later correction (a late, edited or newly approved log)
//     inside a locked period. The correction (live − snapshot) is shown beside
//     it. Before any run is locked nothing changes (old info-only line stays).
//   - Pay recording is unchanged: locking does not create payments (next step).
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.7 (2026-10-18)
//
// v0.1.7 changes (2026-10-18) — Payroll: End at last work day:
//   - New "End at last work day" switch under the period buttons in Prepare
//     Payroll. When on, the end date for work logs and stock becomes the latest
//     day any (non-rejected) work was logged in the period, and is shown next
//     to the switch. Stock recorded after that day is left out of the stock
//     check (and of the "pending stock records" problem) and waits for the
//     next run, so it no longer shows as a gap against work not yet done.
//   - Gap actions (late log) and the Pay up to date default use the same end.
//   - Salary proration, leave and payments are NOT shortened; they still use
//     the chosen period dates. Off by default; not saved between sessions.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.6 (2026-10-18)
//
// v0.1.6 changes (2026-10-18) — Payroll: Pay up to (cut-off):
//   - Payroll → Pay view gets a ⏸ Pay up to card (Off / Date-time / Bags).
//     Work is counted oldest-first (date, time, id); anything past the limit
//     is held and left out of this run. Review-only: nothing is saved or paid.
//       Date / time  holds work after the chosen date (and time of day, if set).
//       Bags         pays per-bag work up to N bags; the log at the limit is
//                    split (e.g. 80 paid, 20 held). The hold on that cut day
//                    comes from the last entries (default), is shared across
//                    the day in proportion, or is taken first from entries you
//                    tick. Entries after the cut day are held whole.
//   - Each person's card shows "Held back" and a PAY NOW figure; the summary
//     shows To pay (after holds) and Held back, with the held entries listed.
//   - Held amount per person is capped at their positive net, so a person paid
//     ahead is never shown as overpaid because of a hold. Salaried staff and
//     non-bag work are never held by a bags limit.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.5 (2026-10-18)
//
// v0.1.5 changes (2026-10-18) — Payroll: Problems list:
//   - Payroll screen gets a third view, ⚠ Problems (with a count; red when
//     something needs fixing). It follows the chosen period and group and
//     lists, in two levels:
//       Fix before paying — open shifts (also ones left open from before the
//         period; button: Clock out), missing rates (a task with no rate, a task
//         that no longer exists under its role, logs that earned nothing although
//         the task now pays, a salaried person with no monthly salary), and
//         negative net pay.
//       Check — pending entries (work logs, payments, leave, and the pending
//         stock records the stock check is waiting on), duplicates (identical
//         work logs or payments), zero quantities, and unusually high pay (a log
//         at 3x the task's usual quantity or more, or a person at 3x the group's
//         median earnings).
//   - Each item has a button to where it is fixed (clock-out form, staff
//     profile, pending approvals, Roles & Rates). Read-only: nothing is blocked
//     or changed by the list itself.
//   - "Unusually high" is deliberately cautious: it needs 6+ earlier logs of the
//     task (or 4+ people) to form a baseline, ignores day-rate tasks, ignores
//     late/pooled gap logs, and only looks at non-rejected entries.
//   - The Pay view shows a tappable banner when there are problems.
//   - Date and group changes now refresh the problem count too.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.4 (2026-10-18)
//
// v0.1.4 changes (2026-10-18) — Stock check: gap actions:
//   - Every gap row in Payroll → Stock check (a gap outside the tolerance) now
//     has four admin-only actions, so a gap can be fixed or explained on the spot:
//       ＋ Late log    add a missed work log for one person (stock > logged).
//                      Pick the person (and role), a date inside that month and
//                      period, and the bags (starts at the gap). Shows the pay
//                      and the gap that will remain.
//       👥 Pooled log  share the missing bags across the crew who logged that
//                      task on a chosen day (starts at the month's latest work
//                      day). Split equally or in proportion to bags logged that
//                      day; untick anyone to leave them out. Shares add up to
//                      the total exactly; each person gets their own log in the
//                      role they worked that day. Salaried staff are never pooled.
//       ✂ Write off   accept the gap with a reason (preset reasons for a +
//                      gap or a − gap, a note is required for "Other"). Partial
//                      write-offs are allowed. Needs the admin password. The row
//                      shows ✓ WRITTEN OFF once the rest is within tolerance,
//                      with an Undo (admin password) that keeps the history.
//       ⏸ Hold        park the gap as unresolved with a note; the row shows
//                      ⏸ HELD until a log fixes it, it is written off, or the
//                      hold is released. A hold changes no pay yet — it is the
//                      marker the payroll lock will read.
//   - Late and pooled logs are ordinary approved work logs, tagged to the same
//     commodity/item as the gap row (and marked gapAction late/pooled, with a
//     note), so they raise "logged" and the gap closes by itself. Each action
//     returns to the stock check afterwards.
//   - Write-offs and holds are stored in DATA.stockGapActions (synced with the
//     rest of the depot data, snapshotted by Clear All Data) and every action
//     writes an audit entry.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.3 (2026-10-18)
//
// v0.1.3 changes (2026-10-18) — Stock check tolerance:
//   - New Settings → Staff & Records Policy → "Stock Check Tolerance (%)",
//     default 0.5, 0–10, saved with the admin password (depotInfo.stockTolerancePct).
//   - In Payroll → Stock check, a gap within that % of the month's stock now
//     shows ✓ "WITHIN 0.5%" (the gap itself is still shown in the row text).
//     0 means exact match only. With no stock but logged bags, any gap is a
//     real gap — the tolerance is measured against stock.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.2 (2026-10-18)
//
// v0.1.2 changes (2026-10-18) — Stock check per task, per month:
//   - Payroll screen gets a 📦 Stock check view. For each per-bag task with a
//     stock link, and each calendar month in the chosen period: stock bags
//     (approved received/issued records of the task's commodities/items),
//     logged bags (approved work logs of that task) and the gap (stock −
//     logged). + = stock with no work logged, − = more logged than stock.
//   - Rows are per commodity/item so different commodities never get mixed;
//     logs with no stock tag show as "Not tagged". The same task name under
//     several roles is counted together. Tasks not paid per bag are listed as
//     not checked. Stock counted in a unit other than bags is flagged.
//   - Read-only; no tolerance yet (a gap shows ✓ only when exactly zero).
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.1 (2026-10-18)
//
// v0.1.1 changes (2026-10-18) — Prepare Payroll (review screen):
//   - Staff tab → 🧮 Payroll (admin). Choose a period (this month, last month,
//     last 7 days, custom dates) and a group (all staff or one role).
//   - Each person's net pay = earnings + prorated salary − deductions −
//     unpaid leave − paid already − advances, from APPROVED entries only.
//     Salary is prorated month by month (joined/left mid-period handled);
//     unpaid leave = "Absent (Unexcused)" days for salaried staff; "paid
//     already" and "advance" use the app's existing oldest-first payment
//     allocation. Unpaid work from before the period is shown, not added.
//   - Read-only screen: nothing is saved or paid yet (lock / payouts come in
//     later steps). Pending entries in the period are flagged, not counted.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.1.0 (2026-10-18)
//
// v0.1.0 changes (2026-10-18) — Warn before deleting stock that work logs depend on:
//   - Deleting a received/issued record (general inventory or commodity) now
//     warns when approved work logs are tagged to the same commodity/item in
//     the same direction (for commodities: no batch on the log, or the same
//     batch). Covers single delete, bulk delete and the Depot Assistant's bulk
//     delete preview. Shows the log count and bags; admin can still go ahead.
//   - Only APPROVED logs are counted — pending and rejected ones are not
//     official data yet. A log shared by several selected records counts once.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.0.9 (2026-10-18)
//
// v0.0.9 changes (2026-10-18) — Every record shows who entered it (admin too):
//   - ROOT CAUSE: stampEntry() only wrote enteredBy/enteredByRole/enteredAt
//     for non-admin accounts, so anything the admin entered carried no author.
//   - FIX: stampEntry() now stamps enteredBy, enteredByRole, enteredAt for
//     every account, plus enteredByStaffId (the staff profile linked to that
//     login, when there is one). Approval behaviour is unchanged: admin
//     entries are approved at once, others stay pending.
//   - index.html: new enteredByStaff()/enteredByLabel()/enteredByTag(). Every
//     row that shows approvalBadge() now also shows "✍ by <staff name> (login)"
//     and the Pending Approvals cards show the same, with the name opening the
//     staff profile. Older records without an author show nothing extra; if
//     only the login name was stored, the profile is looked up from the
//     login's current staff link.
//   - No sw.js fetch/cache logic changes — bump only.
//
// Current version: v0.0.8 (2026-10-18)
//
// v0.0.8 changes (2026-10-18) — Signup no longer depends on the phone's clock:
//   - ROOT CAUSE: a brand-new depot gets into depots/<id>/authorizedUids only
//     if licenses/<id>/createdAt is within 5 minutes of Firebase's clock
//     (rule: createdAt > now - 300000). signupFinish() wrote createdAt from
//     Date.now() on the phone, so a phone whose clock ran more than 5 minutes
//     behind could never claim its own new depot — the grant and the
//     depots/<id>/auth write were both refused.
//   - FIX: createdAt on the license record is now {'.sv':'timestamp'}, i.e.
//     stamped by the Firebase server. trialStart stays device time (the rules
//     don't read it).
//   - index.html: rules comment brought up to date — licenses/ and
//     subscriptionRequests/ operator-only read (published rules), and the old
//     "no real Firebase Auth / licenses write must be unconditional" KEY POINTS
//     replaced with what is true now.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.0.7 (2026-10-18)
//
// v0.0.7 changes (2026-10-18) — "Delete My Account" now really deletes cloud data:
//   - ROOT CAUSE: _executeAccountDeletion() issued DELETE depots/<id> as one
//     request, but the Firebase rules only granted .write on the CHILD nodes
//     (data, auth, meta, notifications, copilotChats, authorizedUids/<uid>),
//     never on depots/<id> itself. A delete of the parent node needs write
//     access at the parent, so Firebase refused it — and the app's
//     .catch(()=>{}) hid the error. The phone was wiped and "Account deleted"
//     was shown while the whole depot stayed in the cloud.
//   - RULES CHANGE (publish in Firebase Console → Realtime Database → Rules):
//     inside depots → "$depotKey": { ... } add as the first line
//       ".write": "auth.uid != null && data.child('authorizedUids').child(auth.uid).exists() && !newData.exists()",
//     Delete-only (!newData.exists()) and only for a member of that depot, so
//     it grants nothing beyond what data.write already allowed.
//   - index.html: usernames/ are now freed BEFORE the depot node is deleted
//     (the usernames delete rule needs authorizedUids, which lives inside the
//     depot — deleting the depot first would orphan the usernames). The depot
//     delete is no longer swallowed: if it fails, the error is shown and local
//     data is NOT wiped, so the admin can simply retry.
//   - Until the rules change is published, Delete My Account will show that
//     error instead of falsely reporting success.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.0.6 (2026-10-18)
//
// v0.0.6 changes (2026-10-18) — Bulk Pay (per role / multi-role):
//   - Staff tab now has a "💳👥 Bulk Pay" button (Admin only) next to Pay.
//     Tap one or more role chips to narrow the list (none = everyone), tick
//     who to pay and adjust each person's amount; amounts start at each
//     person's unpaid balance. Shared Date and Notes, a "same amount for
//     everyone ticked" quick-fill, Pay Full Balance / Select All / Clear All,
//     and a "hide staff with nothing owed" toggle (on by default).
//   - Each row shows what the amount will do to that person's oldest work
//     (✓ n entries paid · ◐ n part-paid · advance if it exceeds the balance),
//     and a running total sits above the Pay button. Only staff currently
//     shown by the filter are ever paid; ticked-but-hidden staff are flagged.
//   - Saving asks for the admin password once for the whole batch, then a
//     summary confirm (declining brings the form back as it was). It writes
//     one normal payment record per person — so each settles their oldest
//     unpaid work first — plus one audit entry per payment, in a single save.
//   - Salaried staff are listed (unticked, blank) with their monthly salary
//     shown; leavers appear only while they still have an unpaid balance.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.0.5 (2026-10-18)
//
// v0.0.5 changes (2026-10-18) — Payments settle earlier work, oldest first:
//   - Every approved payment for a staff member now goes into one pool that
//     is spent on that person's approved, completed work logs from the
//     OLDEST date forward (same date → creation order). A log shows ✓ PAID
//     when the pool covers its full net (earnings − deduction), PARTIAL when
//     it covers part (with "K x of K y"), and UNPAID when nothing has reached
//     it yet. Marks appear under Net in Staff → Work Logs, on WORK rows in
//     Staff → Payments, in a staff profile's recent sessions, and on a Staff
//     login's own dashboard. Searching the log table for "unpaid" filters to
//     the unpaid rows.
//   - The status is derived, not stored on each log, so it stays correct if a
//     payment is deleted, a log is edited, or an entry is approved later —
//     and payments recorded before this version settle work the same way.
//     Salaried staff are skipped (their pay isn't tied to work logs).
//   - Record Payment now shows the staff member's unpaid work (with a "Pay
//     all" shortcut) and, as an amount or quantity is typed, exactly which
//     earlier work entries it will settle — full or part, with the matching
//     quantity for a part-paid entry. The confirm dialog and audit log say how
//     many entries were marked paid / part-paid.
//   - Work-log CSV export gains "Paid Status" and "Paid Amount" columns.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.0.4 (2026-10-18)
//
// v0.0.4 changes (2026-10-18) — Record Payment: amount ⇄ unit quantity:
//   - Staff → Payments → Record Payment now has a "Paid For (task & rate)"
//     selector (defaults to the task the staff member last logged work
//     under) and a quantity field in that task's unit of measure (bags,
//     days, hours, trips, tons or custom).
//   - Type a money amount and the equivalent quantity fills in (amount ÷
//     rate); type a quantity and the amount fills in (quantity × rate).
//     Changing staff or task re-calculates from whichever field was edited
//     last. Salaried staff and staff with no priced task see the form as
//     before.
//   - The unit equivalent is saved with the payment (payQty/payTask/
//     payUnit/payRate), shown in the confirm dialog and in the payment row.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.0.3 (2026-09-22)
//
// v0.0.3 changes (2026-09-22) — Bulk Clock In/Out UX matched to Bulk Log:
//   - Bulk Clock Out now mirrors Bulk Log Work's layout: "same for
//     everyone" Quantity and Deduction quick-fill fields at the top
//     (still hand-editable per row), a per-row note indented under each
//     name, and a batch note that fills in for any row left blank.
//   - Bulk Clock In now supports multiple tasks in one batch: each staff
//     row gets its own Task selector, so a role with more than one task
//     no longer forces everyone onto the same one. A "Task (same for
//     everyone)" quick-fill at the top still fills every row in one go.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.0.2 (2026-09-22)
//
// v0.0.2 changes (2026-09-22) — Bulk Clock Out:
//   - Staff tab now has a "👥⏹ Bulk Clock Out" button (Admin only) next to
//     Bulk Clock In. Lists every open shift (optional role filter), and
//     closes out any selected combination with one shared Date/Time Out.
//   - Each row keeps its own Quantity (skipped for salaried staff),
//     Deduction (reason + amount), and Notes, since those vary per person.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.0.1 (2026-09-07)
//
// v0.0.1 changes (2026-09-07) — Depot Assistant topic-detection fix:
//   - "staff" topic keyword regex was missing task-name terms (stitch,
//     stitching, loader, loading, task), so a question comparing a work
//     task (e.g. stitching) against stock (e.g. maize received) only
//     pulled in the stock topic and left staffLogs out of scope.
//   - Added those terms to COPILOT_TOPICS.staff.keywords in index.html.
//
// v0.0.0 changes (2026-08-30) — Versioning scheme reset:
//   - Switched from the flat "v0.NN" counter to a three-segment "x.y.z"
//     scheme, each group capped at 10 (0-9) before rolling over to the
//     next — e.g. v0.0.9 → v0.1.0, v0.9.9 → v1.0.0. Reset to v0.0.0 to
//     start the new scheme; no functional changes in this bump.
//
// v0.29 changes (2026-08-30) — Bulk Edit Work Logs: per-record editing:
//   - The "Bulk Edit Work Logs" modal now lists every selected record as
//     its own row (Staff · Task · Date, plus editable Date/Qty/Deduction/
//     Reason/Notes), pre-filled with that record's current values — so you
//     can tweak individual logs, not just apply one shared value to all.
//   - The "same for all" tick-a-field controls at the top still work as
//     before: ticking a field there overrides that field on every row,
//     regardless of what's typed into the individual rows. Leave it
//     unticked to use each row's own (possibly edited) value instead.
//   - Earnings are recalculated per record from its own qty and task rate,
//     whichever qty source (bulk or individual) applied to it.
//
// Current version: v0.28 (2026-08-30)
//
// v0.28 changes (2026-08-30) — Bulk Edit Work Logs, more fields:
//   - The "Bulk Edit Work Logs" modal (Staff → work log table → select rows →
//     Edit Selected) previously only let you change Date. It now also
//     supports: Quantity (earnings are recalculated per record using that
//     record's own task rate — so mixed-task selections stay correct),
//     Deduction, Deduction Reason, and Notes. Same as before, only ticked
//     fields are applied; unticked fields are left as-is on each record.
//
// Current version: v0.27 (2026-08-30)
//
// v0.27 changes (2026-08-30) — Suspend/Reactivate Account:
//   - Settings → Data & Backup → My Account redesigned: header is now plain
//     "My Account" (not red), and the permanent-delete warning is no longer
//     shown by default. Two buttons sit side by side: "⏸ Suspend My Account"
//     and "🗑 Delete My Account" — each opens its own warning modal (with
//     admin password confirmation) only when tapped.
//   - New reversible "Suspend My Account" action: locks the entire app
//     read-only for everyone (including Admin) via the existing license
//     read-only banner/mode, without touching any data. Only an Admin can
//     reactivate it, from the same My Account screen ("▶ Reactivate My
//     Account"), which is exempted from the readonly button-lock so it's
//     never permanently stuck.
//
// Current version: v0.26 (2026-08-30)
//
// v0.26 changes (2026-08-30) — Settings now require admin password on every change:
//   - Company info, roles/tasks (add), shift hours, accent colour, logo
//     upload/remove, leave entitlement, edit window & staff edit window,
//     auto-logout & per-role timeouts, recovery PIN/email, add user, add
//     inventory item, and restoring a backup now all require the admin
//     password confirmation modal before the change is applied — matching
//     the gate already used for deletes.
//   - Fixed several Edit modals (Received/Issued Item, Transport Entry,
//     Commodity Received/Issued, Work Log) that showed a hardcoded
//     "Edits close 24 hrs after entry" message instead of reflecting the
//     actual configured Record Edit Window / Staff Records Edit Window.
//   - Bulk Log Work now supports an optional per-staff note on each row,
//     falling back to the shared batch note when a row has none.
//   - "My Account" danger-zone section (Settings → Data & Backup) relabeled:
//     button is now "🗑 Suspend/Delete My Account" (was "Delete Account & Data").
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.20 (2026-08-28)
//
// v0.20 changes (2026-08-28) — Depot Assistant: lean, on-topic context:
//   - Chat questions no longer get the entire depot dumped into every
//     request. buildCopilotContext() now scans the question for date
//     language ("last month", "in April", "today", "last 10 days", "all
//     time", etc.) and topic language (staff/pay, stock/commodities,
//     transport, finance/cash, books, contacts, audit) and sends only the
//     matching date window and data groups. No date or topic keyword
//     matched → falls back to sending everything, same as before, so
//     open-ended questions still get a full picture.
//   - Every log-style array is still hard-capped at 1000 records regardless
//     of window, so an "all time" question on an old depot can't blow the
//     payload back up.
//   - New "dataScope" and "dataCoversFrom" fields in the context tell the
//     model exactly what it was and wasn't sent; system prompt now has it
//     say so plainly (instead of guessing) when a question needs a topic
//     or date range that wasn't included.
//   - Root cause this addresses: the full-dataset payload sent on every
//     question was large enough to regularly blow past the 45s request
//     timeout on mobile data — this was the source of the repeated
//     "Request timed out" errors in Depot Assistant.
//   - Reconciliation mode is unaffected — still gets the complete,
//     untrimmed dataset (no question to scope against).
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.19 (2026-08-26)
//
// v0.19 changes (2026-08-26) — Bulk multi-record EDIT alongside bulk delete:
//   - The bulk action bar (Received, Issued, Commodity Received/Issued,
//     Work Logs) now has an "✏️ Edit Selected" button next to Delete.
//   - Opens a small field-picker modal per table (Date, Condition/Status,
//     Payment Status where applicable). Only ticked fields are applied to
//     every selected record — unticked fields are left untouched.
//   - Reuses the same admin-password gate and edit-window lock as single
//     edits, and writes one EDIT audit-log entry per affected record.
//   - Staff Work Logs also blocks bulk-editing any selected active/open
//     shift until it's clocked out.
//
// v0.18 changes (2026-08-26) — Bulk multi-select delete for entry tables:
//   - Added checkbox column (Admin only) to Received, Issued, Commodity
//     Received/Issued, and Work Log tables. A "Select All" checkbox sits
//     in the header; a floating action bar shows the selected count with
//     Delete Selected / Cancel buttons.
//   - Bulk delete reuses each table's existing safety rules: records
//     outside the edit window can't be selected, one admin-password
//     confirmation covers the whole batch, and every deleted record is
//     still written to the audit log individually.
//   - Selections are cleared automatically on every re-render (tab switch,
//     data sync, period change) so bulk deletes can never target a stale
//     row set.
//
// v0.10 changes (2026-08-25) — Time range added to Work History by Role:
//   - The Role History modal (Staff → Role History) now has its own
//     Daily/Weekly/Monthly/Yearly/All/Range period selector, reusing the
//     same filterPeriod/pBtns pattern as the rest of the app.
//   - Defaults to "All" so existing behaviour (everything, unfiltered) is
//     unchanged until the admin picks a narrower range.
//
// v0.9 changes (2026-08-25) — Login History now visible to Admin for every
// account, not just their own:
//   - Non-admin accounts still see only their own last 3 sessions.
//   - Admin's "Login History" card now lists every account on the depot,
//     each with its own last 3 sessions (timestamp + IP), so Admin can spot
//     an unfamiliar sign-in on ANY account, not just their own.
//
// v0.8 changes (2026-08-25) — Login History in Settings → Account & Security:
//   - Every sign-in (password, fingerprint, or silent "Stay Signed In"
//     restore) now records a session entry: timestamp + the IP address it
//     came from (via api.ipify.org, added to CSP connect-src). Recorded
//     fire-and-forget right after login so a slow/blocked IP lookup never
//     delays sign-in.
//   - New "Login History" card shows each account's own last 3 sessions —
//     nothing is shown across accounts. Read-only, so an unfamiliar sign-in
//     is easy to spot; no delete/clear control.
//
// v0.7 changes (2026-08-24) — Depot Assistant can now bulk-edit log quantities:
//   - New AI_ACTIONS tool bulk_edit_log_quantity — e.g. "edit 20 August
//     stacking logs to 77 bags each". Previously the Assistant could only
//     bulk-move dates or bulk-delete work logs, so a quantity change request
//     like this got refused with "I don't have a tool for that."
//   - Matches logs the same way bulk_edit_log_date does (date required,
//     optional task/staff filters, same 24h-edit-window gate, Admin-only,
//     admin-password-confirm before executing).
//   - Recalculates earnings per log using getEarnings() — same formula the
//     manual "Edit Work Log" modal's saveEditLog() uses — so each log prices
//     off its OWN task rate, not a single assumed rate across the batch.
//     rateUnit/bags are recomputed the same way too, in case a task's rate
//     unit changed since the log was created. The confirmation preview shows
//     the new total gross earnings so Admin can sanity-check before saving.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.6 (2026-08-24)
//
// v0.6 changes (2026-08-24) — Depot Assistant input: Enter now makes a new line:
//   - cop-input was a single-line <input> where Enter immediately sent the
//     message. It's now a multi-line, auto-growing <textarea> (up to ~120px
//     tall, then scrolls) — Enter inserts a line break instead.
//   - To send: tap Send, or Ctrl+Enter (⌘+Enter on Mac) as a keyboard
//     shortcut. Hint text added under the input to make this discoverable.
//   - editCopilotMsg() (Edit & resend on your own messages) now also resizes
//     the textarea to fit the restored text.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.5 (2026-08-24)
//
// v0.5 changes (2026-08-24) — Depot Assistant now has real conversation memory:
//   - Previously every chat question was answered in isolation — only that
//     single question plus the current depot data was sent to the model, so
//     follow-ups like "what about last week?" or "and for John Banda?" had
//     nothing to resolve against.
//   - askCopilot() now snapshots the last COPILOT_CONTEXT_TURNS (12) chat-log
//     entries and sends them as a short "Recent conversation so far"
//     transcript ahead of the new question on every call. The depot JSON
//     stays the current live snapshot regardless — the system prompt tells
//     the model to trust the JSON over the transcript if the two conflict.
//   - Reconciliation mode is unaffected (still a single-shot analysis job,
//     no conversation transcript sent).
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.4 (2026-08-24)
//
// v0.4 changes (2026-08-24) — Depot Assistant chat log capped at 50:
//   - The on-screen Depot Assistant chat log now keeps only the most recent
//     50 entries — older turns drop off the top as new ones come in, instead
//     of growing unbounded for the rest of the session.
//   - Purely a display/memory cap: each request to the Assistant was already
//     stateless (full depot context + the single question, no prior chat
//     history sent), so this doesn't change what the Assistant sees or answers.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v0.3 (2026-08-24)
//
// v0.3 changes (2026-08-24) — Depot Assistant message actions + longer edit windows:
//   - Depot Assistant chat: each message now has an action row under it —
//     assistant replies get Copy + Share (native share sheet, falls back to
//     clipboard copy), your own messages get Copy + Edit (drops the text
//     back into the input box to tweak and resend).
//   - Settings → Staff & Records Policy: Record Edit Window and Staff
//     Records Edit Window dropdowns now offer 7 days and 10 days in
//     addition to the existing 6h/12h/24h/48h/72h options.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v100 (2026-08-23)
//
// v100 changes (2026-08-23) — Role Work History: show tasks with no logs:
//   - A task under a role (e.g. "Loader" under the Loading role) with zero
//     logged entries so far was silently dropped from its role's Role
//     History section — admins had no way to see it existed as a defined
//     sub-role until someone logged work under it.
//   - Every task defined on a role now always shows as its own sub-role
//     section, even with zero entries — it just shows "No entries logged
//     under this task yet." when expanded, instead of not appearing at all.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v99 (2026-08-23)
//
// v99 changes (2026-08-23) — Role Work History: nest tasks as sub-roles:
//   - A role can define more than one task at different pay rates (e.g.
//     role "Loading" → tasks "Loader" @K1.70/bag and "Stacking"
//     @K0.90/bag). The Role History report previously merged every task
//     under a role into one combined role-level total, with per-task
//     figures only visible as a flat BY TASK list inside.
//   - Each task under a role is now its own separate sub-role accordion,
//     nested inside the parent role's section, with its own independent
//     BY STAFF, BY DATE, and RECENT ENTRIES breakdown — fully separate
//     from other tasks under the same role rather than folded together.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v98 (2026-08-23)
//
// v98 changes (2026-08-23) — Job Role(s) picker: flat list:
//   - "Job Role(s)" in Register Staff and Edit Staff Details was a
//     flex-wrapped grid of checkbox pills, which gets cramped and hard to
//     scan once several roles are defined (e.g. splitting a combined
//     "Loading" role into separate Loading and Stacking roles). Both
//     pickers now render as a plain flat vertical list — one role per
//     full-width row — instead of wrapped pills. No change to the
//     underlying multi-role selection logic, just the layout.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v97 (2026-08-23)
//
// v97 changes (2026-08-23) — Role Work History: accordion + by-date:
//   - Each role in the "📋 Role History" report (Staff tab) is now its own
//     collapsed accordion section — tap a role's header to expand/collapse
//     it, instead of every role's full breakdown being shown at once in one
//     long combined scroll.
//   - Added a BY DATE breakdown inside each role section: combined totals
//     (entries, quantity, net) per calendar date across all staff logged
//     under that role. Deliberately excludes staff names — it's a pure
//     day-by-day activity total, unlike BY STAFF / RECENT ENTRIES.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v96 (2026-08-23)
//
// v96 changes (2026-08-23) — Combined Role Work History (admin):
//   - Added a "📋 Role History" button to the Staff tab (admin only) that
//     opens a company-wide report grouping every staff member's work log
//     entries by job role (sub-role) instead of by individual staff member.
//     Each role section shows total entries/quantity/net, a per-staff
//     contribution breakdown within that role, a per-task breakdown, and
//     the 10 most recent entries across all staff for that role.
//   - This is separate from the existing per-role section inside an
//     individual staff member's own profile, which only covers that one
//     person's logs across their assigned roles.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v95 (2026-08-19)
//
// v95 changes (2026-08-19) — Hamburger menu + Global Search role scoping:
//   - The hamburger menu showed every row to every role — General
//     Inventory, Commodities, Books, Contacts, Reports & Records (P&L/Cash
//     Flow/Budget), Audit Log, Setup Checklist, Today at a Glance
//     company-wide stats, and Cloud Sync management — even to a Staff login
//     that's view-only and self-scoped everywhere else (showTab() already
//     bounces it back to Dashboard via STAFF_BLOCKED_TABS, and Audit
//     Log/Setup Checklist already refuse non-admins). Tapping those rows
//     just produced a bounce or a refusal alert — confusing dead rows.
//   - Menu rows now hide per-role to match what each account can actually
//     do: Staff no longer sees any of the rows above; Manager/Admin are
//     unaffected except Audit Log and Setup Checklist, which now show for
//     Admin only (matching their existing requireAdmin()/role checks).
//     Synced on login and every time the menu opens, so switching accounts
//     on one device always reflects the current role.
//   - Bigger fix: Global Search (_doGlobalSearch) searched the FULL depot
//     — every staff member, all commodities, all contacts, all General
//     Inventory — regardless of role. This was a real side-door around the
//     Staff role's self-only scoping (same class of bug as the v93/v94
//     Depot Assistant fixes): a Staff login could search for and read
//     anyone else's records even though every tab that data lives on is
//     blocked for that role. Staff logins now only ever search their own
//     staff profile and their own logs; General Inventory, Commodities,
//     and Contacts sections are skipped entirely for that role.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v94 (2026-08-19)
//
// v94 changes (2026-08-19) — Depot Assistant full role scoping:
//   - v93 only fixed account/user-roster leakage. The Assistant still handed
//     a Staff-role login (view-only everywhere else in the app) the FULL
//     depot dataset — every staff member's logs and pay, all inventory,
//     commodities, and financials — plus every data-entry tool (clock
//     in/out, log commodity moves, log payments, etc.), none of which a
//     Staff login can touch anywhere else in the UI.
//   - buildCopilotContext() now branches on role: a Staff login gets ONLY
//     its own linked staff profile, own logs/pay/warnings/leave/attendance
//     (mirrors renderStaffDash's existing self-only scope) — no other staff,
//     no inventory, no commodities, no financials exist in that payload at
//     all. Admin/Manager keep the full operational dataset as before.
//   - Data-entry tools are no longer sent to the model for a Staff login,
//     and _handleAIActionCall() independently refuses to resolve/execute any
//     tool call for that role even if one somehow arrives — belt and
//     suspenders, so no code path can let a view-only account write data
//     through chat.
//   - System prompts updated to explain the new "accessScope" field so the
//     model states plainly it doesn't have other accounts'/staff's data
//     instead of guessing.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v93 (2026-08-19)
//
// v93 changes (2026-08-19) — Depot Assistant account isolation:
//   - Fix: Depot Assistant's context payload sent the FULL user roster
//     (every account's recovery email, phone, linked staff member, role) to
//     whichever account was chatting, regardless of that account's own role.
//     A Staff or Data Entry login could ask "about my account" and get every
//     other account's details.
//   - Now the Assistant is only ever given a single "myAccount" object — the
//     record for the account actually chatting. No other account's data is
//     ever included, admin included; system prompts updated so the model
//     explains it can't see other accounts if asked.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v89 (2026-08-18)
//
// v89 changes (2026-08-18) — Manager/Staff role tiers + self clock-in:
//   - New "Staff" role (in addition to Admin and Manager/Data Entry): a
//     genuinely view-only tier — dashboards, own password, own earnings —
//     that cannot add or edit any records.
//   - Staff logins can now be linked to a specific Staff Profile and clock
//     THEMSELVES in only (no picking another staff member); clocking out
//     stays Admin-only as before.
//   - Self clock-ins by Staff go through the existing pending-approval
//     workflow; that Pending Approvals review is now visible to Managers
//     too, not just Admin.
//   - Login screen now has an on-screen "← Back" button to landing (was
//     missing; hardware back already worked, this adds the visible one).
//   - New "Create Login" shortcut on each staff profile card, pre-filling
//     role=Staff and the linked staff profile.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v81 (2026-08-12)
//
// v81 changes (2026-08-12) — Books editor action bar moved to top:
//   - Save / Download / Print PDF were large full-width buttons pinned to
//     the bottom of the Books editor (easy to lose behind the mobile
//     keyboard, and took up a lot of vertical space). Moved into a compact
//     row directly under the title bar instead, using the small button
//     style — same actions, same ids, just relocated and shrunk.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v80 (2026-08-12)
//
// v80 changes (2026-08-12) — Books pagination + global search navigation fix:
//   - Books (Word docs): editor now shows visible A4-style page breaks as you
//     type instead of one endless block, plus a live "N pages" badge in the
//     header. No actual size cap existed before or after — this was a visual
//     fix so long documents don't feel capped at one page.
//   - Books (Spreadsheets): new "🖨 Print PDF" button exports the grid as a
//     paginated multi-page PDF via the existing print engine, alongside the
//     existing CSV download. Grid itself was already uncapped.
//   - Fix: global search results for Staff, Staff Logs, and Contacts only
//     ever navigated to the parent tab (e.g. tapping a staff member's log
//     just opened the Staff list) instead of opening that specific record.
//     Staff/Staff Log hits now open the matching staff member's profile
//     directly; Contact hits now open that contact's card directly.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v79 (2026-08-07)
//
// v77 changes (2026-08-07) — Install App button:
//   - Settings → Help & Documentation now has an "Install on This Phone" card
//     with a real Install App button, wired to the browser's beforeinstallprompt
//     event (captured in index.html, replayed via .prompt() on tap). Previously
//     the manifest/SW/icons were all in place for installability, but nothing
//     in the UI ever triggered the actual install dialog — users had to
//     discover their browser's own install icon/menu entry on their own.
//   - Button auto-hides once already installed (display-mode: standalone/
//     fullscreen, or iOS's navigator.standalone) or before the browser has
//     signalled the app is installable, with a note explaining how to install
//     manually as a fallback (e.g. iOS Safari, which never fires the event).
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// Current version: v76 (2026-08-06)
//
// v76 changes (2026-08-06) — Depot Assistant proxy fix + graceful overload handling:
//   - Fix: mdm-copilot-proxy Cloudflare Worker was serving stale "Hello
//     World" stub code (never actually deployed with the real proxy logic),
//     and the GEMINI_API_KEY secret had been lost during a Worker
//     deployment-source change. Both root causes together were producing
//     "Failed to fetch" and then HTTP 401 errors in Depot Assistant.
//     Re-deployed the correct worker.js and re-added the secret directly
//     in the Cloudflare dashboard — key itself was never exposed in
//     index.html or chat.
//   - New: _callCopilot now retries once automatically (after a 2s delay)
//     on transient Gemini overload responses (429/500/503) before
//     surfacing any error to the user — most "high demand" spikes now
//     resolve silently.
//   - New: when an error is shown, it now parses the JSON error body and
//     displays the human-readable message field (e.g. "gemini-3.5-flash
//     is currently experiencing high demand...") instead of raw, often
//     truncated JSON.
//
// v75 changes (2026-08-03) — Depot Assistant auth fix + action support:
//   - Fix: Gemini Interactions API calls were sending GEMINI_API_KEY via the
//     x-goog-api-key header, which was intermittently rejected (401
//     "Expected OAuth 2 access token...") with this account's AQ.-format
//     key — while the same key worked fine via a ?key= query param in
//     another app on this same account. Switched to sending the key as a
//     query param as the primary method, with the header kept only as a
//     one-time fallback if that somehow 401s too.
//   - Fix: chat/reconciliation requests could abort with a raw
//     "signal is aborted without reason" browser message on slower mobile
//     connections. Timeout raised to a flat 45s for both modes, and abort
//     errors now show a clear "Request timed out — check your connection
//     and try again" message instead.
//   - Regular chat questions now send a trimmed context (most recent ~150
//     entries per log-style array — staff logs, warnings, payments, leave,
//     attendance, movements, transport, close-outs, audit log) instead of
//     the full dataset, for faster responses over mobile data.
//     Reconciliation still gets the complete, untrimmed dataset.
//   - New: Depot Assistant can propose clocking a staff member in via a
//     clock_in_staff tool call, but only ever as a Confirm/Cancel action in
//     the chat — nothing is written until the user taps Confirm. Reuses the
//     same stampEntry()/logAuditEvent()/updateData() path as the manual
//     Clock In form, so pending-approval workflow and the audit trail
//     behave identically; audit entries are tagged "via Depot Assistant".
//     Reconciliation mode has no tool access — read-only analysis only.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// v74 changes (2026-08-03) — stale-shell fix + login hardening:
//   - Navigate fetch now uses { cache: 'no-store' } instead of a plain
//     fetch(). "Network-first" only helps if the request actually reaches
//     the network — a plain fetch() still honors normal HTTP caching, so a
//     host sending cache-control headers on index.html could hand back a
//     stale response even though the SW "tried the network first". This
//     was likely why login fixes shipped in index.html weren't reaching
//     devices on redeploy without a manual cache clear.
//   - index.html: fbAuthSignIn/fbAuthSignUp now wrapped in the same
//     10s-timeout pattern as fbGet/fbSet, so a stalled Firebase Auth SDK
//     call can no longer hang doLogin() on "Verifying…" forever.
//   - index.html: doLogin() same-depot restore path now forces one
//     unconditional cloud re-fetch/merge if the usernames/ index confirms
//     an account belongs to this depot but it's still missing locally
//     after the normal version-gated restore — fixes sub-user accounts
//     that silently could never log in on a given device.
//
// Current version: v73 (2026-08-02)
//
// v73 changes (2026-08-02) — rate-change security, Depot Assistant (Gemini), OT fix:
//   - Security: changing a staff task's pay rate, rate unit, or custom unit
//     in Roles & Rates now requires the admin password confirmation modal
//     (requireAdminPassword), not just admin role — matching every other
//     destructive/sensitive admin action in the app.
//   - Depot Copilot replaced with Depot Assistant, powered by Gemini instead
//     of the Cloudflare Worker + Anthropic proxy. Calls Google's Gemini API
//     directly from the browser via the Interactions API (generativelanguage.
//     googleapis.com/v1beta/interactions) using a client-side GEMINI_API_KEY.
//     Now has full data access (staff, commodities, stock movements,
//     payments, attendance, transport, budgets, audit log) rather than a
//     capped/summarized snapshot — excluding password hashes and the
//     recovery PIN, which never leave the device. CSP connect-src updated
//     to allow generativelanguage.googleapis.com; the old worker-subdomain
//     placeholder origin removed.
//   - Fix: Overtime multiplier dropdown (Log Task and Complete Shift forms)
//     defaulted to "× 1.5 — Time & a half" selected in the HTML, so gross
//     pay was multiplied by 1.5 even when the OT section was hidden and no
//     actual overtime had been detected from time in/out (e.g. both fields
//     left blank). Default changed to "× 1.0 — No extra OT pay", and the
//     dropdown now explicitly resets to 1 whenever the calculated hours no
//     longer exceed the depot's Standard Shift Hours setting.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// v72 changes (2026-07-28) — signup ordering fix for Phase 4 readiness:
//   - Reordered admin signup: Firebase Auth account creation + Phase 3's
//     authorizedUids grant now happen BEFORE the depots/{id}/auth write,
//     not after. Previously the depots write went out unauthenticated
//     (before any UID existed for that depot), which works fine against
//     open rules but would reject every new signup once Phase 4's depots
//     rule requires auth.uid ∈ authorizedUids. No behavior change while
//     depots stays open — this only matters once that rule ships.
//
// v71 changes (2026-07-28) — Phase 3 & 5: ownership records + admin auth:
//   - Phase 3: new _grantAuthorizedUid(installId, uid) writes
//     depots/{installId}/authorizedUids/{uid}: true whenever a UID is
//     confirmed for a depot — at signup, sub-user creation, and both
//     login-time migration paths (already-Auth-confirmed backfill, and
//     silent migration on legacy-verified login). This is the record
//     Phase 4's tightened depots rule will check against once published;
//     it does nothing on its own until that rule ships.
//   - Phase 5 (mdm-admin.html only, not index.html, but versioned together
//     since they deploy as one release): admin panel login now goes through
//     real Firebase Auth (signInWithEmailAndPassword) instead of a
//     client-side SHA-256 password comparison. Every fbGet/fbPatch/fbDelete
//     in the admin panel now attaches the operator's ID token the same way
//     index.html's v70 change did for the main app.
//   - No rules changes shipped with this version — licenses and
//     subscriptionRequests operator-gating rules are published separately
//     once the admin panel above is confirmed working with the new login.
//   - depots deliberately NOT gated in this version — still open. Gating it
//     now would strand any account that hasn't completed the Phase 1 login
//     migration yet, since an unmigrated account has no auth.uid at all
//     during its own legacy-verification read. Held until migration
//     coverage is confirmed near-total.
//
// v70 changes (2026-07-27) — Phase 2: authenticated RTDB requests:
//   - fbAuthSignUp/fbAuthSignIn now go through the Firebase Auth SDK (loaded
//     via CDN — firebase-app-compat.js + firebase-auth-compat.js, deferred —
//     see index.html <head>) instead of hand-rolled Identity Toolkit REST
//     calls. The SDK persists the session and refreshes ID tokens silently
//     in the background (they expire hourly), which is what this phase
//     needed — reimplementing that with raw refresh-token REST calls would
//     just be a worse version of what the SDK already does.
//   - Every fbGet/fbSet/fbSetIfNotExists/fbDelete call now attaches
//     ?auth=<idToken> when a Firebase Auth session exists (_getIdToken()).
//     No rules changed yet, so this doesn't restrict anything on its own —
//     it just means requests are *carrying* proof of identity, ready for
//     Phase 4 to actually require it. A request with no Auth session (not
//     yet migrated, or the SDK failed to load) simply goes out
//     unauthenticated, exactly as every request did before this phase.
//   - Realtime Database and App Check both stay on the existing REST API —
//     only Auth itself moved to the SDK.
//   - Logout (_doLogoutNow) now also clears the Auth SDK session
//     (fbAuthSignOutSilently), so no stale token lingers into the next login
//     on a shared device.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// v69 changes (2026-07-27) — Phase 1: Firebase Auth migration:
//   - Real Firebase Authentication accounts now exist alongside the legacy
//     username/password-hash system, as the first step of migrating off the
//     current "no auth, public rules" Firebase security model.
//   - New signups (signupFinish) and admin-added sub-users (_confirmAddUser)
//     provision a real Firebase Auth account (synthetic email
//     {username}@mdm-depot.internal) immediately alongside the existing
//     password hash.
//   - Existing accounts migrate silently on their next successful login:
//     doLogin() tries Firebase Auth first, and on any failure (not-yet-
//     migrated, or a stale Auth password — see below) falls back to the
//     existing hash check exactly as before, then provisions/repairs the
//     Auth account using the plaintext password the user just typed.
//   - Any password reset that happens without the old password (email/PIN
//     recovery, admin reset, Settings > My Account change) now flags
//     authMigrated:false, since it can't push the new password to Firebase
//     Auth from the client — that needs either the old password or a
//     privileged server-side call. Login is unaffected either way (Auth
//     failures always fall back to the legacy check); fully closing this
//     gap is a Phase 5 (server-side) follow-up.
//   - No database rules changed yet — this phase only builds the dual-path
//     login system rules will eventually depend on (Phase 4).
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// v68 changes (2026-07-27) — Staff Date of Birth:
//   - Added optional Date of Birth field to Register Staff and Edit Staff
//     Details forms, shown on the staff profile card, and included as a
//     column in the Staff Roster CSV export.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// v67 changes (2026-07-09) — Crash fix (Staff tab blank/Display Error):
//   - ROOT CAUSE: in renderStaffLogs(), the per-staff cumulative running-
//     total map (cumMap) was rebuilt from approved entries only (v61
//     approval workflow). But the fallback used when a log had no entry
//     in that map — i.e. any PENDING log — was `{cumBags:0,cumNet:0}`,
//     while the render code actually reads `cum.cumQty` and `cum.cumUnit`.
//     Neither key existed on the fallback, so `cum.cumQty.toLocaleString()`
//     threw "Cannot read properties of undefined (reading 'toLocaleString')"
//     the moment any pending staff log existed — blanking the Staff tab
//     (and, via the app shell/SW interaction, sometimes the whole page).
//   - FIX: fallback corrected to `{cumQty:0,cumNet:0,cumUnit:''}` to match
//     what's actually read.
//   - Audited all other cumulative maps (general/commodity received &
//     issued) for the same class of bug — none found; their fallbacks are
//     plain `||0` against numbers, which is safe.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v63 changes (2026-07-09) — License activation not being picked up:
//   - ROOT CAUSE: checkLicense() only ever ran at the 3 login call-sites
//     (password login, quick/biometric login, session auto-restore). A
//     device that stayed logged in never re-fetched /licenses/{depotKey},
//     so activating/upgrading a customer in Firebase while their app was
//     already open went unnoticed until they fully logged out and back in.
//   - FIX 1: added a 🔄 refresh control on the trial/subscription banner
//     and on Settings → License & Connection, which calls checkLicense()
//     immediately and toasts the result (still trial / now active / etc).
//   - FIX 2: added a throttled automatic re-check (at most once every 5
//     min) on `visibilitychange`, so simply switching back to the app
//     after paying picks up the change without any manual action.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v62 changes (2026-07-09) — Approval workflow fixes:
//   - FIX: a rejected clock-in was still showing a green "🟢 ACTIVE" badge
//     and offering admin a "Clock Out" button, contradicting the REJECTED
//     badge. A rejected staff log is no longer treated as an active shift.
//   - FIX: rejection reason was only in a hover `title` attribute, invisible
//     on mobile (no hover). It's now shown as visible text under the
//     ❌ REJECTED badge on every list (received/issued/stock counts/
//     transport/staff logs/payments/leave), for staff and admin alike.
//   - FIX: the Pending Approvals modal kept showing already-actioned
//     entries until manually closed and reopened. Approve/Reject now
//     refreshes the list in place immediately.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v61 changes (2026-07-09) — Entry Approval Workflow:
//   - NEW: every entry created by a non-admin (staff/data-entry) account —
//     general received/issued, general stock counts, commodity
//     received/issued/stock counts, transport log, staff clock-in/work log,
//     staff payments, and leave/absence entries — is now stamped 'pending'
//     instead of joining official company data immediately.
//   - Pending entries still show in the account that created them (and to
//     admin) with a ⏳ PENDING badge, but are excluded from every balance,
//     stock-availability, sales, credit/debt, payroll, P&L and Cash Flow
//     calculation until approved.
//   - Admin gets a "Pending Approvals" screen (banner on Dashboard when
//     items are waiting → openPendingApprovalsModal()) to Approve or
//     Reject each entry, with an optional rejection reason shown to the
//     staff member (❌ REJECTED badge).
//   - Admin-created entries are approved immediately — no change to admin
//     workflow.
//   - Edits to existing records were already admin-only before this change
//     and remain so; this release only affects newly created entries.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v60 changes (2026-07-08):
//   - Cleanup: removed a dead `waMsg` per-tier WhatsApp message builder in
//     renderPaymentSection() (Settings → My Plan). It was leftover from
//     before the in-app "Apply to Upgrade" flow existed and was never
//     referenced — buttons already open openSubscriptionForm(), which
//     submits structured data straight to subscriptionRequests/ for the
//     admin panel. No behavior change; just removes confusing dead code.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v59 changes (2026-07-08):
//   - Fix: Settings → My Plan wrongly marked the Pro card as your "CURRENT"
//     plan while on trial (since trial grants pro-equivalent feature access),
//     which hid the "Apply to Upgrade" button — leaving no way to actually
//     apply for Pro during the trial. renderPaymentSection() now only treats
//     a tier as current when there's a real paid subscription (status
//     'active' or 'expired_grace'); trial/free/expired show no tier as
//     current, so Starter, Growth, and Pro all keep their upgrade buttons.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// v58 changes (2026-07-08):
//   - Fix: "Clear all data" (Settings → Danger Zone) wiped local data but
//     never pushed the change to the cloud — unlike every other delete in
//     the app, it didn't call scheduleFbSync(). The old data could sit in
//     Firebase until the next 5-minute periodic sync or a manual "Upload to
//     Cloud" tap, and another logged-in account could even pull the stale
//     un-cleared data back down in the meantime. clearAll() now pushes
//     immediately, same as every individual record delete.
//   - No sw.js fetch/cache logic changes — bump only.
//
// v57 changes (2026-07-08):
//   - Fix: multi-account Firebase sync used _v (a per-device local edit
//     counter) to decide which copy of the data was "newer". Since each
//     device/account increments its own _v independently, a device with more
//     historical edits could show a higher _v than a device holding the
//     actual most recent change — so deletes and other edits made from a
//     data-entry account (e.g. sdc1, sdc2) could be silently discarded by
//     other logged-in accounts, or even overwritten back into the cloud.
//     Sync now stamps every write with a Firebase SERVER timestamp
//     (_syncTs) and compares against that shared clock instead. Falls back
//     to the old _v comparison only once, for cloud data written before
//     this fix shipped.
//   - Added a 60-second background pull while a session is open (previously
//     the app only pulled from the cloud at login and pushed every 5
//     minutes, so an already-logged-in account could go a long time without
//     seeing another account's changes). Skipped automatically while a
//     modal is open so it never interrupts active data entry.
//   - Non-admin (data-entry/staff) accounts now get their own Settings tab
//     — previously hidden from them entirely. Scoped to only what's
//     relevant for them: display preferences, dashboard widgets,
//     fingerprint login, stay-signed-in, their own password, help/legal —
//     not company-wide, billing, or destructive admin controls.
//   - No sw.js fetch/cache logic changes — bump only, so the updated
//     index.html JS is fetched instead of served from the old cached shell.
//
// v56 changes (2026-07-05):
//   - Added Depot Copilot: Pro-tier AI assistant (🤖 FAB) for stock/staff
//     Q&A and a Fable-5-powered end-of-day/period reconciliation, proxied
//     through a new Cloudflare Worker (depot-copilot-worker.js) so the
//     Anthropic API key never lives in client code. CSP connect-src
//     extended to allow the worker origin once deployed. No sw.js cache
//     logic changes — bump only, so the new index.html JS is fetched
//     instead of served from the old cached shell.
//
// v55 changes (2026-07-03):
//   - Fix: clicking anything that re-rendered the current tab (adding,
//     editing, or deleting a record) reset scroll position to the top of
//     the page. render() now preserves scroll across data-driven re-renders
//     and only jumps to top on an actual tab switch (showTab).
//   - Added fixed monthly salary support for staff, alongside the existing
//     task/rate-based pay. New Pay Type field (+ Monthly Salary amount) in
//     Register Staff and Edit Staff Details. Salaried staff can still clock
//     in/out for attendance without accruing task-rate earnings. Payslips
//     for salaried staff use the fixed monthly amount, prorated for partial
//     months (joined/left mid-month); deductions still apply as before.
//     P&L and Cash Flow now include prorated salaried-staff cost for the
//     selected period. Staff tab's Earnings and Roster views show a SALARY
//     badge and the monthly amount instead of a misleading K0.
//
// v54 changes (2026-06-30):
//   - Branding in all prints: company logo and brand colour now appear on
//     every print surface (sale receipts, payslips, period summary, audit
//     log, CSV/data exports, books PDF, staff ID cards). New
//     _getBrandedHeader() helper reads di.logoDataUrl and di.brandColor;
//     shows logo image if uploaded, else a coloured initials box. CSS var
//     --accent injected into _pdfPrint() so table accents, borders, and
//     highlights all follow the depot's colour. Feature gate removed from
//     ID card print — stored logo/colour always prints regardless of tier.
//   - Sales tab gated to Pro plan. Free/Starter/Growth users see a lock
//     screen with upgrade prompt. daily_sales added to TIER_FEATURES.pro.
//     Sales tab button shows 🔒 for non-pro tiers.
//   - Inline "＋ New Customer" in issue form. Tapping the link opens a
//     name + phone panel inside the modal; "✓ Save & Select Customer"
//     creates the contact in DATA.contacts, logs to audit trail, and
//     auto-selects the new customer in the dropdown — no form re-open
//     needed. Duplicate names reuse the existing contact instead.
//
// v53 changes (2026-06-28):
//   - Payment details: Airtel Money number changed to +260 977 638 790 in the
//     subscription application form, the upgrade prompt screen, and the
//     copy-to-clipboard value. MTN MoMo number unchanged.
//   - Trading name updated: payment method labels ("MDM Developer" →
//     "Spike Trading and General Dealers"), Terms of Service (§1 Acceptance,
//     §7 Intellectual Property), Privacy Policy (§1 Who We Are), and both
//     modal footer copyright lines now read NEXLITE-DIGITAL-SOLUTIONS-LIMITED
//     (trading as Spike Trading and General Dealers) in place of
//     "Digital Frontier Technologies". Legal entity name unchanged.
//
// v52 changes (2026-06-28):
//   - Fix: Sales tab button not responding to taps. 'sales' was missing from
//     the gtab listener array in attachTabListeners(), so no click handler was
//     ever registered for #gtab-sales. Added 'sales' between 'issued' and
//     'stockcount' in the forEach list.
//   - Admin panel: subscription applications now received and actionable.
//     MDM app writes to subscriptionRequests/<installId>/<timestamp> but the
//     admin panel only read licenses/ — applications were silently lost.
//     Admin now loads subscriptionRequests/ in parallel with licenses/ on
//     every refresh. A "📋 Subscription Applications" section (with pulsing
//     badge count) appears above the depot list whenever pending requests
//     exist. Each card shows depot name, phone (tap-to-call), payment method,
//     transaction ID, and submission time, with three action buttons:
//     → Trial (sets status:trial), → Active (sets status:active with correct
//     tier + 30-day activeUntil), ✕ Dismiss (marks request dismissed without
//     touching the license). Field mapping fixed: MDM sends `phone`, admin
//     now reads phone || contactPhone when writing to licenses/.
//     Firebase rules note added to admin config block — subscriptionRequests
//     node must allow unauthenticated read/write per $installId.
//
// v51 changes (2026-06-28):
//   - Font stack updated: DM Sans → IBM Plex Sans, DM Mono → IBM Plex Mono.
//     Provides a more authoritative financial/data-entry feel throughout the app.
//     Syne (headings) retained. FONTS_CSS updated to match new Google Fonts URL.
//   - Customer linking: sales/issue transactions now accept an optional customer
//     from DATA.contacts (type=customer). customerId + customerName stored on
//     each generalIssued record. Customer column added to Issued and Daily Sales
//     tables. Customer name appears on printed receipts. Contacts tab customer
//     cards gain a 🧾 History button showing all linked transactions, total
//     spend, and outstanding credit. Debtor card shows customer name inline.
//     Cache bump only for sw.js — no SW logic changes.
//
// v50 changes (2026-06-24):
//   - Fix: when "Stay Signed In" is enabled on a device, inactivity
//     auto-logout is now fully disabled. _idleReset() returns early and
//     clears any pending timers if _checkStaySignedIn() returns a valid
//     session. The user is only logged out by an explicit Sign Out action
//     or by disabling the "Stay Signed In" toggle. The Settings card
//     description is updated to reflect this behaviour.
//   - Cache version bump to align sw.js with index.html v49 deploy.
//
// v49 changes (2026-06-21):
//   - Median appConfig hardened: keepScreenOn, portrait lock, PDF/CSV
//     downloads to public storage, tel/mailto/wa.me external routing,
//     pull-to-refresh disabled, Android hardware back confirm-exit,
//     allowInsecure:false, androidWebviewTextZoom:100.
//     No sw.js logic changes; cache bump only.
//
// v48 changes (2026-06-21):
//   - Fix: login delay (30+ seconds, spread evenly across steps). Root cause:
//     _getAppCheckToken() is called fresh before every single Firebase
//     request, and one login makes 5-6 sequential Firebase calls (lockout
//     check, username lookup, auth lookup, depot data restore, lockout
//     clear, post-login cloud restore). When the reCAPTCHA→App Check token
//     exchange is failing (it currently is — see Firebase Console App Check
//     metrics, 0% verified), each of those 5-6 calls independently re-paid
//     the full ~20s reCAPTCHA+exchange timeout before falling through to
//     "no token" and proceeding. Added a 30s negative cache: once the
//     exchange fails once, subsequent calls within that window return null
//     immediately instead of retrying, so only the first call in a login
//     pays the timeout cost. Does not fix the underlying App Check failure
//     itself (still being diagnosed via ?acdebug=1) — only bounds its cost.
//
// v47 changes (2026-06-21):
//   - New Settings → "Stay Signed In" toggle (off by default). Per-device,
//     opt-in: when on, skips the login screen on app relaunch for up to a
//     user-chosen number of days (7/14/30/60/90). Stores ONLY username +
//     expiry timestamp in localStorage — never a password or hash — so a
//     copied localStorage value can skip the login screen on that one
//     device only, never be replayed elsewhere or used to derive
//     credentials. Any explicit logout (button or remote cross-tab logout)
//     immediately revokes the persisted session; turning the toggle off
//     does the same. When "Stay Signed In" is active, inactivity
//     auto-logout is suppressed — the timers are not started so the user
//     is never kicked out involuntarily while the feature is enabled.
//
// v46 changes (2026-06-21):
//   - Cache version bump only (debug build for App Check diagnostics).
//
// v45 changes (2026-06-21):
//   - Security: login now verifies the password against a small new
//     depots/<id>/auth record (just username/passwordHash/role) BEFORE
//     fetching the full depot dataset. Previously the entire depot — every
//     commodity, staff record, transaction, and financial figure — was
//     downloaded as part of resolving the login, even on a wrong password.
//     The auth record is kept in sync automatically on every doFbSync() call
//     (derived from DATA.users) and written immediately at signup. Existing
//     depots self-migrate on their next sync; until then, login falls back
//     to the old full-data verification path with no behavior change.
//
// v44 changes (2026-06-21):
//   - Fix: login could hang forever with zero feedback on a slow/flaky
//     connection. _getAppCheckToken() (called before every Firebase request,
//     including the brute-force lockout check that runs first on login) had
//     no timeout on its reCAPTCHA promise or token-exchange fetch — both now
//     bounded to 10s and degrade gracefully like the rest of the Firebase
//     helpers. doLogin() also now validates the ToS checkbox and updates the
//     button to "Checking…" BEFORE making any network call, so a tap always
//     gives instant visual feedback instead of looking unresponsive.
//
// v43 changes (2026-06-21):
//   - Firebase App Check (reCAPTCHA v3) integrated. All Firebase REST calls
//     (fbGet, fbSet, fbSetIfNotExists, fbDelete) now attach an
//     X-Firebase-AppCheck token. Token is fetched from reCAPTCHA v3 and
//     exchanged via firebaseappcheck.googleapis.com, cached until near-expiry.
//     Degrades silently if reCAPTCHA hasn't loaded (offline start). CSP
//     updated to allow reCAPTCHA and App Check domains.
//
// v31 changes (2026-06-20):
//   - General-tab inventory item types now capped, in parallel with (but
//     independent from) the existing Commodity tab cap: Free = 1 item type,
//     Starter = 3, Growth+ = unlimited. Enforced at both entry points that
//     write to DATA.inventoryItems — the Manage Inventory Items modal and
//     the General tab's Item Names subtab — each swapping the add-form for
//     an upgrade card when the depot is at its limit.
//
// v30 changes (2026-06-20):
//   - Numeric tier caps now enforced (previously labels only). Free: 1 staff,
//     1 commodity type, 30-day visible history, contacts view-only (removed
//     contacts_edit from Free — was incorrectly granted before this release).
//     Starter: 5 staff, 3 commodity types, 90-day history, contacts editable
//     up to 50. Growth/Pro/Multi-Site remain unlimited on all four. Checked
//     at the point of creation (staff/commodity/contact add) with a
//     dedicated "limit reached" upgrade prompt, and at the point of display
//     for history (filterPeriod now clamps every period — including "All"
//     and custom date ranges — to the tier's visible-history window).
//
// v29 changes (2026-06-20):
//   - New Starter tier (K90/mo) inserted between Free and Growth in the
//     tiered licensing system. Same feature set as Free (no cloud sync,
//     exports, or reports) — raises numeric ceilings only: 5 staff profiles,
//     3 commodity types, 90-day visible history, edit up to 50 contacts.
//     Cap enforcement itself is not yet wired up; this release only adds
//     the tier to TIER_ORDER/TIER_META/_TIER_BULLETS and updates every
//     tier-aware UI surface (landing pricing ladder, upgrade modal, admin
//     payment panel, account status screen) to display and price it.
//   - Legal/identity update: Terms of Service, Privacy Policy, and the
//     Settings screen footer now name the NAPSA-registered company,
//     NEXLITE-DIGITAL-SOLUTIONS-LIMITED (trading as Digital Frontier
//     Technologies), as the operating entity in place of "MDM Developer."
//
// v28 changes (2026-06-12):
//   - Price per month updated from K100 to K300.
//   - Fix 13: Cross-tab logout synchronisation via BroadcastChannel (with
//     localStorage storage-event fallback for Safari <15.4). Logging out in
//     any tab now immediately logs out all other open tabs.
//   - Fix 14: SubtleCrypto (PBKDF2) fallback to mdm1 disabled for new
//     passwords. hashPassword now throws with a user-facing toast when
//     crypto.subtle.deriveBits is unavailable instead of silently falling
//     back to the weaker custom stretch algorithm. Legacy mdm1 hashes are
//     still accepted by verifyPassword for backward compatibility.
//
// v27 changes (2026-06-12):
//   - Fix 30: Dashboard Widget Customisation. New "Dashboard Widgets" section
//     in Settings lets users show/hide any of the 8 dashboard sections via
//     toggle switches: Alerts & Warnings, Quick Actions, Today Snapshot,
//     Commodities, Inventory Balances, Staff Summary, Recent Activity, Recent
//     Books. Preferences stored in localStorage (per-device, not cloud-synced).
//     All widgets default to on. "↺ Show All Widgets" reset button restores
//     all. Each toggle re-renders the dashboard instantly with a toast.
//
// v26 changes (2026-06-12):
//   - Fix 29: Staff ID Card Generator. "🪪 Print ID Card" button added to
//     every staff profile modal. Opens a print-ready pop-up with front and
//     back of a credit-card-sized ID card (85.6 × 54 mm). Front: initials
//     avatar, name, role, phone, date joined, location, colour-coded contract
//     type badge, employee ID, live status indicator. Back: emergency contact,
//     company info, employee ID in barcode style, authorised signature line.
//     Fully offline — pure HTML/CSS, no external dependencies.
//
// v25 changes (2026-06-12):
//   - Cloud upload/download icons on every nav tab. Two small SVG cloud
//     buttons per tab: ↑ Upload (doFbSync) and ↓ Download (version-gated
//     pull with confirm). Fade on hover; always visible on active tab;
//     45% opacity on inactive tabs on touch. Spins while syncing.
//   - Fix 27: First-Run Onboarding Checklist. 5-step modal auto-appears
//     after first admin login. Steps auto-check from live DATA state.
//     Navigates to relevant tab on tap. Permanently dismissible.
//     Re-openable from Settings → Help & Documentation.
//   - Fix 28: Inline ℹ️ Tooltips. mdmTip() helper with smart-positioned
//     singleton popup. 15 tooltips across key fields: Currency, Shift Hours,
//     Annual Leave, Edit Window, Auto-Logout, Recovery PIN, Purchase Price,
//     Selling Price, Batch Name, Deduction, Budget fields, and more.
//
// v24 changes (2026-06-11):
//   - Two-Stage Shift Log: "Log Work" button split into ⏵ Clock In and
//     ✏️ Manual. Clock In (Stage 1) saves an open shift with status:'open',
//     timeInTs, staff, role, task, date, time-in. Clock Out (Stage 2)
//     completes the shift: adds time-out, qty, earnings, deductions, notes,
//     sets status:'completed' + timeOutTs. Open shifts show a pulsing
//     🟢 ACTIVE badge and inline ⏹ Clock Out button in the logs table.
//     Active-shifts banner at top of logs lists all open shifts.
//     Duplicate open-shift guard blocks double clock-in with redirect to
//     Clock Out. Edit-window calculation now anchors to timeOutTs instead
//     of uid creation time for completed staff logs. Migration on load tags
//     all legacy logs as status:'completed' with timeOutTs from uid timestamp.
//   - Hotfix: missing `function openLogForm(){` declaration (eaten by str_replace
//     anchor) caused a parse-time SyntaxError → blank dark screen on load.
//
// v23 changes (2026-06-11):
//   - PC/tablet nav moved from left sidebar to bottom tab bar.
//     Tabs display icon + label side-by-side (row layout), 64px tall,
//     max 140px wide per tab, centred across full width. Active tab
//     retains green top-border indicator. Content area uses full screen
//     width with 28–40px horizontal padding. Book editor unlocked from
//     480px cap on PC. Extra-wide (≥1200px) breakpoint bumped to 68px
//     tab height and 40px content padding.
//
// v22 changes (2026-06-11):
//   - Light theme purified: all hardcoded dark hex backgrounds (#0a1628,
//     #001a2e, #002b1f, #081428, #0d1a40, #1a0d2e, #0d2a00, #2a1500,
//     #3d1515) replaced with CSS variables (var(--surface),
//     var(--overlay-dark-1), rgba tints). Screen gradients now use
//     var(--surface2). fs-mini, gsearch-overlay, pay-row, unp-row,
//     role badges, activity icons, error boxes and all JS-rendered cards
//     are theme-aware. Quick-action buttons get body.light tint classes.
//
// v21 changes (2026-06-11):
//   - Fix 23: Supplier picker added to General and Commodity receive forms.
//     supplierId + supplierName stored on every receive record; Supplier
//     Performance tab now auto-links without manual name matching.
//   - Fix 24: Vehicle / Transport Log added as new 🚛 Transport subtab inside
//     the Commodity tab. Fields: date, vehicle, driver, route, trip type,
//     cost, notes. Includes CSV export.
//   - Fix 25: Batch/lot traceability on commodity issues. Issue form shows
//     Source Receive Record dropdown (filtered by batch, shows date/qty/supplier).
//     sourceReceiveId stored on issue records. 🔍 Trace button on issue rows
//     opens a modal showing the full issue → receive chain with supplier details.
//
// v20 changes (2026-06-10):
//   - Fix 19: Credit/debt tracking on issue and receive records.
//     Issue form now captures payment status (paid/partial/credit) and
//     partial amount paid. Outstanding credit card shows all open debts.
//     Receive form captures supplier payment status (paid/partial/credit).
//   - Fix 20: Consolidated Profit & Loss view added as new P&L subtab
//     in the General tab. Shows revenue, COGS, gross profit, staff costs,
//     and net profit for the selected period, with a full COGS breakdown.
//
// v19 changes (2026-06-10):
//   - (index-4 release — see index.html changelog)
//
// v18 changes (2026-06-09):
//   - fbRestoreData now merges users instead of overwriting: cloud is
//     authoritative for users it knows, but local-only users (sub-users added
//     while offline or before sync caught up) are never dropped.
//
// v17 changes (2026-06-09):
//   - Any account from any depot can now log in on any device (no device binding).
//   - Pre-login restore always looks up username in Firebase usernames/ index first
//     to resolve the correct depot installId, then restores that depot's data.
//
// v16 changes (2026-06-09):
//   - Pre-login restore now always runs (not only when DATA.users is empty).
//   - On brand-new device/fresh install: looks up username in Firebase
//     usernames/ index to discover installId, then does a full depot restore.
//
// v15 changes (2026-06-09):
//   - Removed Depot Key as a recovery method entirely.
//   - Recovery is now PIN and email only.
//
// v14 changes (2026-06-09):
//   - Pre-login cloud restore when DATA.users is empty on fresh install.
//   - Better login error message when no local data exists on device.

// ────────────────────────────────────────────────────────────────────────────

const CACHE     = 'v0.6.2';   // ← bump this whenever you deploy a new version (x.y.z, each group 0-9 then rolls over)
const SHELL     = './';
const FONTS_CSS = 'https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&family=IBM+Plex+Mono:wght@400;500;600&family=Syne:wght@600;700;800&display=swap';

// ── HELPERS ──────────────────────────────────────────────────────────────────

// Strip _mv query param from a URL so cached entries are found regardless of
// whether the URL was stamped by the Median update check or not.
function stripMv(url) {
  try {
    const u = new URL(url);
    u.searchParams.delete('_mv');
    return u.toString();
  } catch (e) {
    return url;
  }
}

// Build a cache Request with the _mv param removed (used as the cache key).
function cacheKey(request) {
  const clean = stripMv(request.url);
  return clean === request.url ? request : new Request(clean, { mode: 'same-origin' });
}

function cacheFirst(req) {
  const key = cacheKey(req);
  return caches.match(key).then(cached => {
    // Serve cached immediately; revalidate in background (stale-while-revalidate)
    const revalidate = fetch(req).then(r => {
      if (r && r.ok) caches.open(CACHE).then(c => c.put(key, r.clone()));
      return r;
    }).catch(() => {});
    return cached || revalidate;
  });
}

// How long to wait for the network before answering from a cached copy (only when there is one).
const NET_WAIT_MS = 4000;
// How long a script may wait for the network when there is NO cached copy (v0.3.97). A <script src> blocks the page while it loads, so waiting for ever left
// the page stuck with no message. After this long the cache is checked once more and, if still empty, the script fails; the page's load guard then reloads
// once and shows a message naming the file. The download carries on in the background and fills the cache, so the retry usually finds it there.
const NET_HARD_MS = 10000;
// A page loads its files one after another (each <script src> blocks the next). If every cached file waited its own NET_WAIT_MS on a dead network, a start-up with
// six files took about 20 s (measured). So once the network has proven slow (a wait ran out and the cache answered), for the next NET_SLOW_MS cached files are
// answered after only NET_SLOW_WAIT_MS; the downloads still carry on in the background and refresh the cache. A good answer from the network ends this at once.
const NET_SLOW_MS = 60000, NET_SLOW_WAIT_MS = 300;
let netSlowUntil = 0;
const netIsSlow = () => Date.now() < netSlowUntil;

// Fetch from the network and keep a copy of every good answer. The copy is made BEFORE the response is handed on:
// cloning later can fail with "body already used" and the cache would silently stay old.
function fetchAndStore(e, req, key, init) {
  return fetch(req, init).then(r => {
    if (r && r.ok) {
      const copy = r.clone();
      e.waitUntil(caches.open(CACHE).then(ca => ca.put(key, copy)).catch(() => {}));
    }
    return r;
  });
}

// Network first, but a slow network must never leave the screen blank.
//   answer arrives in time         -> that answer (a redirect is passed through as it is)
//   slower than NET_WAIT_MS        -> the cached copy, if there is one (the download carries on and refreshes the cache); otherwise keep waiting
//                                     (a script or the manifest, hardMs set: after NET_HARD_MS look in the cache once more, then fail instead of waiting for ever)
//   a bad answer (404 / 5xx)       -> the cached copy for exactly this URL if there is one, else the bad answer
//   network down                   -> a cached copy (anyCached may add the shell), else Response.error()
// A script or the manifest is never answered with HTML: nothing cached means an honest failure (see v0.3.95).
function netOrCache(e, net, exactCached, anyCached, hardMs) {
  e.waitUntil(net.catch(() => {}));                                   // keep the worker alive until the download ends, even after the cache answered
  return new Promise(resolve => {
    let done = false, timer = null, hard = null;
    const answer = r => { if (done) return; done = true; clearTimeout(timer); clearTimeout(hard); resolve(r); };
    timer = setTimeout(() => anyCached().then(c => { if (c && !done) { netSlowUntil = Date.now() + NET_SLOW_MS; answer(c); } }).catch(() => {}), netIsSlow() ? NET_SLOW_WAIT_MS : NET_WAIT_MS);
    if (hardMs) hard = setTimeout(() => exactCached().then(c => answer(c || Response.error())).catch(() => answer(Response.error())), netIsSlow() ? Math.min(hardMs, 5000) : hardMs);
    net.then(
      r => { if (r && r.ok) netSlowUntil = 0; return (r && (r.ok || r.type === 'opaqueredirect')) ? answer(r) : exactCached().then(c => answer(c || r)); },
      () => anyCached().then(c => answer(c || Response.error()))
    ).catch(() => answer(Response.error()));
  });
}

function networkFirst(e, req) {
  const key = cacheKey(req), cached = () => caches.match(key);
  return netOrCache(e, fetchAndStore(e, req, key), cached, cached, NET_HARD_MS);   // scripts and the manifest: never wait for ever
}

// ── INSTALL: pre-cache the app shell ────────────────────────────────────────
// skipWaiting() is called unconditionally so a new SW always activates
// immediately — critical for Median where there may be no tab close/reopen.
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(cache => {
      const fresh = u => new Request(u, { cache: 'reload' });        // skip the browser's HTTP cache: a deploy must not cache the copy from before it
      const soft  = u => cache.add(fresh(u)).catch(() => {});        // best-effort: one failed download must not stop the others
      // The shell and gate.js are the two files the app cannot start without. If either cannot be cached (weak signal), the install FAILS, so the
      // previous version and its cache keep running and the browser tries again on the next visit. Before, a slow shell download skipped every file
      // after it, skipWaiting() still ran, and activate deleted the old cache: the phone ended up with no gate.js and a blank page.
      return Promise.all([cache.add(fresh(SHELL)), cache.add(fresh('gate.js'))])
        .then(() => Promise.race([new Promise(r => setTimeout(r, 20000)), Promise.all([   // v0.3.98: best-effort files get 20 s at most; a hanging download must not stop skipWaiting()
          soft('manifest.json'),
          soft('sales.js'),      // the sales ledger: index.html AND pos.html need it to start offline
          soft('shifts.js'),     // the shift ledger (step 16): pos.html needs it to start offline
          soft('returns.js'),    // voids and refunds (step 19): index.html AND pos.html need it to start offline
          soft('qrcode.js'),     // QR drawing for pairing two phones with no internet (v0.3.85): pos.html needs it to start offline
          soft('barcode.js'),    // barcodes (v0.3.78): drawing, labels, and the camera reader for iPhone: index.html AND pos.html need it to start offline
          soft('sheet.js'),      // the spreadsheet engine (v0.3.235, Books step 12): index.html (Books) AND pos.html (the Documents reader) need it for formulas offline; the app still starts without it
          soft('ooxml.js'),      // the Word and Excel file writer (v0.3.246, Books step 13): index.html needs it for the Download menu; the app still starts without it
          soft('pos.html'),      // the till page (best-effort; index.html also adds it)
          cache.add(FONTS_CSS).catch(() => {})   // fonts (best-effort, may fail offline)
        ])]))
        .then(() => self.skipWaiting());   // activate at once, but only once the two essential files are safely cached
    })
  );
});

// ── ACTIVATE: claim clients, purge old caches, notify tabs ──────────────────
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
      .then(() => {
        // Notify every open tab → index.html will handle Median reload or show toast
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true })
          .then(clients => {
            clients.forEach(client =>
              client.postMessage({ type: 'NEW_VERSION', version: CACHE })
            );
          });
      })
  );
});

// ── FETCH ────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = req.url;

  // Only handle GET — never intercept POST/PUT/DELETE (Firebase writes must go to network)
  if (req.method !== 'GET') return;

  // v0.3.215: the Android app file (app.apk) is a download, not a page. A tap on Install starts it as a navigation, and the rules below would
  // store the whole file in the cache and, on a slow signal, answer with the app shell instead of the file. Leave it to the browser.
  if (/\.apk(\?|#|$)/i.test(url)) return;

  // Firebase REST & auth endpoints — network-only, never cache
  // Caching auth/data responses would serve stale license or data reads offline
  if (
    url.includes('firebaseio.com') ||
    url.includes('googleapis.com/identitytoolkit') ||
    url.includes('securetoken.googleapis.com') ||
    url.includes('firebaseinstallations') ||
    url.includes('firebase')
  ) {
    // Let the browser handle it; offline queue in index.html handles write failures
    return;
  }

  // Navigation requests (loading the app shell) — network-first
  // Strips _mv before storing so both stamped and unstamped URLs hit the same entry.
  // { cache: 'no-store' } bypasses the browser's own HTTP cache for this fetch —
  // network-first here only matters if the fetch actually reaches the network
  // instead of being satisfied by an HTTP-cached response the host may have
  // sent cache-control headers for. Without this, a deploy can update the
  // server's file but returning visitors keep getting the old HTML anyway.
  if (req.mode === 'navigate') {
    const key = cacheKey(req);
    e.respondWith(netOrCache(e, fetchAndStore(e, req, key, { cache: 'no-store' }),
      () => caches.match(key),
      () => caches.match(key).then(cached => cached || caches.match(SHELL))));   // e.g. /?src=play has no entry of its own: the shell
    return;
  }

  // Google Fonts — cache-first (stale-while-revalidate)
  if (url.includes('fonts.gstatic.com') || url.includes('fonts.googleapis.com')) {
    e.respondWith(cacheFirst(req));
    return;
  }

  // gate.js — shared licence/tier rules, loaded as a plain <script src> by index.html and pos.html.
  // It is not a navigation, so without this rule it would pass straight to the network and both pages
  // would fail to start offline. Network-first so a deploy is picked up; cache fallback when offline.
  // sales.js (the append-only sales ledger, step 9), shifts.js (step 16), returns.js (step 19), barcode.js (v0.3.78), qrcode.js (v0.3.85) sheet.js (v0.3.235) and ooxml.js (v0.3.246) are loaded the same way and need the same rule.
  if (/\/(gate|sales|shifts|returns|barcode|qrcode|sheet|ooxml)\.js(\?|$)/.test(url)) {
    e.respondWith(networkFirst(e, req));
    return;
  }

  // manifest.json — network-first with cache fallback
  if (url.includes('manifest.json')) {
    e.respondWith(networkFirst(e, req));
    return;
  }

  // Everything else — pass through to network
});