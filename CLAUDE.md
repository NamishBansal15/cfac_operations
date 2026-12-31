# Clicks for a Cause operations app

Private web app for a nonprofit that makes 3D-printed sensory fidgets. It answers four questions: what do we have, who has it, what have we been asked to make, and who should do what next?

Six users today: 3 admins and 3 volunteers. It should be able to grow without a rebuild (see Scaling). Most will use it on a phone.

`sample.html` is a clickable prototype. Use it as the reference for layout and flow. Its data is made up and its recipes are out of date, so follow this file where they differ. Its green colors are replaced by the brand look (see Look).

## Stack

- React, TypeScript, Vite
- Supabase for the Postgres database and logins
- GitHub Pages for hosting, deployed by GitHub Actions
- Vitest for tests

Ask before adding any other major dependency or paid service.

### GitHub Pages rules

- Pages serves static files only. All server work goes in Supabase: database functions, row-level security and Edge Functions.
- Set Vite's `base` to the repository name, or `/` with a custom domain.
- Use hash-based routes so refreshing or opening a link to an inner page doesn't give a 404.
- Set the live site address as Supabase's Site URL, and test making an account and signing in on the live site.
- Treat the site's code as public. Only the Supabase project URL and publishable key may appear in it. Row-level security is what protects the data.
- Never put real names, emails, orders or stock data in the repository, including in test or seed data.
- Run the tests before each deploy, and don't deploy if they fail.

## Scaling

Build for six people, but don't block growth:

- People, places, items, products, recipes and task types are rows in the database, never fixed lists in the code.
- Roles are stored as data, so a new one, such as team lead, can be added later.
- Add database indexes for looking up movements by item, holder and date.
- Calculate counts in the database, not by downloading the whole log to the browser. If that gets slow, add a cached balance that can always be rebuilt from the log.
- Load history, orders and tasks a page at a time, with search and filters.
- Don't build multiple chapters, organizations or other large-scale features until the owner asks.

## Products and recipes

A finished clicker is **1 flower + 1 bud**. There are two types, each with its own flower and bud designs:

| Finished product | Parts |
|---|---|
| Clicker type | 1 clicker flower + 1 clicker bud + 1 switch of any color |
| Spinner type | 1 spinner flower + 1 spinner bud, nothing else |

- Parts of different types can't be mixed.
- Flower and bud colors can differ, so a batch records the color of each.
- Every switch color fits every clicker. A batch records which switch color it used.
- Flowers and buds are printed from filament. Grams and print time per part are in `part_sizes`, which admins fill in. Until then prints are logged without touching filament. The real numbers are UNCONFIRMED.
- Each print names the spool it came from, or a teammate's own filament. A second spool is used once the first runs out.
- Whether purple/pink flowers use two filaments is UNCONFIRMED.
- Assembling uses parts the person holds. If some are missing, the app sends them to log those first. There's no way to add finished ones without using parts, except an admin adding an item.
- Recipes are data that admins can edit, not values in the code.
- Ask the project owner about anything marked UNCONFIRMED. Don't invent a value.

## Inventory

| Category | Unit | Details |
|---|---|---|
| Flowers and buds | pieces | flower or bud, clicker or spinner type, design, color |
| Filament | grams | material, color, brand |
| Switches | pieces | color: blue (tactile), red (silent), brown (silent) |
| Finished clickers | pieces | type, flower color, bud color |

Admins can add items and categories, and decide which colors (`colors`) and filaments (`filaments`) the forms offer, under "Colors and filament" on Inventory. Renaming one renames the items that have it. Removing one only takes it off the forms. Everyone chooses from these lists, and each filament choice narrows the next. The team uses only PLA. Protopasta comes in glitter blue, white, red and green. Each item can have a low-stock level: always 10 or fewer for flowers and buds, 10 or fewer for switches unless changed, and 20% of a full spool for filament. Each spool is its own item, with a total and an amount left.

Winter and Fall themed flowers and buds are spinner parts, except the tan clicker flower.

A holder is a person or a place such as Storage. Stock always belongs to a holder. Today all stock is with people, so there are no places yet, and giving and returning are both a hand-over between two people. Filament spools move whole.

## Assignments

These replaced the old plan for orders, tasks and an AI planner. The AI planner is a later idea.

- An assignment says what to make (type, flower, bud, switch), how many, who it's for, and an optional day it's needed by. It has one task per person.
- Ordinary tested code (`src/lib/assign.ts`) suggests who does it: one person if someone has everything or can print it, otherwise as few people as possible. It counts parts already claimed by other tasks. Admins can change every line before saving.
- A due date is print time plus assembly time, divided by hours a day, plus extra days. The numbers are in `settings` and on profiles. The starting values are guesses the owner should check.
- Logging progress assembles from the person's parts, or counts finished ones they already had. Progress is always added up, never stored.
- People can decline. The rest goes back to admins to give out.
- Delivering takes finished ones out of stock and records who they went to (`deliveries`).
- Emails wait in `outbox`. The `send-emails` function sends them through a Google script in the team's Gmail (docs/EMAIL.md). They go to people when they get, lose or have a change to a task, and to the team and the creator when one is finished or declined. If email isn't set up, everything else works.

## Guides, impact and sales

- **Tabs:** admins get Inventory (with History, Checks, and Colors and settings inside), My stuff, Assignments, Guides, Impact (with Sales inside) and People. Volunteers get Home, Guides, Impact and People.
- **Course:** admins write the steps, video links and quiz on the Guides page. After passing, a volunteer sends a photo of a first clicker, and an admin approves it. An admin can turn on "Require the course", which blocks volunteers from logging assembled clickers (not spinners) until then. It starts off, so nobody is locked out before the steps exist.
- The app never reads quiz answers for volunteers. The database marks the quiz.
- **Print files:** private, up to 50 MB each and 1 GB in all on the free plan. Each is for one printer, and volunteers see theirs first.
- **Hours:** hands-on time only. Assembling and print setup add it by themselves, from `settings`, and people add the rest. It counts once an admin approves it. Undoing the work removes it.
- **Impact:** everyone sees totals. The number donated before the app is in `settings`, because only the owner knows it.
- **Sales:** each one takes stock out and records cents and cash or HCB together. Only `sales.manage` can read them. Volunteers may see that stock was sold in the log, but never the money.
- Course text, prices and the 10-minute print setup are the owner's to set. UNCONFIRMED until they do.

## Rules that must always hold

1. Never store a count as an editable number. Counts are the sum of the movement log.
2. Every movement records the item, quantity, from, to, who logged it, and when.
3. Movements are never edited or deleted. Fix a mistake with a reversing movement. Everything saved in one batch is undone together.
4. No holder can go below zero. Enforce this in the database, including when two people save at once.
5. A production batch saves all of its movements or none of them.
6. Quantities are positive whole numbers. Filament is in whole grams.

## Roles

| Action | Admin | Volunteer |
|---|---|---|
| See inventory and who has what | Yes | Yes |
| Log a move to or from themselves | Yes | Yes |
| Log a batch they made from materials they hold | Yes | Yes |
| Log for someone else | Yes | No |
| Add new stock, including filament spools | For anyone | Only to themselves |
| Log failed prints and broken parts they hold, with a photo | Yes | Yes |
| Record donations and sales, or losses without a photo | Yes | No |
| See everyone's photos, weighing gaps and "how many can we make" | Yes | No |
| Correct counts, edit items and recipes | Yes | No |
| Update the amount left on filament they hold, up to a full spool | Yes | Yes |
| Undo a log entry | Any | Only their own |
| Download a backup | Yes | No |
| Make, change, cancel and deliver assignments | Yes | No |
| See their own assignments, log progress or decline | Yes | Yes |
| Change settings and printers | Yes | No |
| Write guides, add print files, approve first clickers | Yes | No |
| Read guides, take the quiz, download print files | Yes | Yes |
| Add their own hours, see team totals | Yes | Yes |
| Approve hours, see everyone's | Yes | No |
| Sell, and see money | Yes | No |
| Approve people, change roles, reset passwords | Yes | No |

- Anyone can make an account on the site with an email and password, but it sees nothing until an admin approves it and picks a role. Password emails aren't sent: admins give out temporary passwords when someone forgets theirs.
- Enforce roles with Supabase row-level security, not only by hiding buttons.
- Store only a name, email, role, skills and equipment for each person, plus whether they are active. Emails stay in Supabase's login system.
- Deactivate people, never delete them. The last admin can't be demoted or deactivated.
- Volunteers see names, roles, skills and equipment, but not emails. Only admins edit profiles.
- Security rules check a permission in `role_permissions`, never a role name.
- Never commit keys. The Supabase secret key must never reach the browser.

## Look

- Matches the info packet: petal pink `#ffc2c2`, cream `#f8f3e3`, gold `#f4a00e`, ink `#121010`. Buttons are plum `#6d5088`.
- Cinzel for headings, Forum for everything else. Both are stored in `public/fonts`.
- Working pages are white, with pink in the header. Section headings have a line beside them.
- The big buttons on Home have an outline, a raised edge and an arrow, so they look pressable. Keep that on any new ones.
- Volunteers start on Home: big buttons for "I printed something", "I assembled something", "I got something", "I gave something" and "Something went wrong", then what they have and what they logged lately. Their assignments come first. Inventory and History pages are only for people with `stock.manage`. They're hidden from volunteers, not secret: the database still lets them see stock and the log. Admins get the same page as "My stuff".
- "I got something" asks where it came from. If someone else logged that person getting the same item in the last two weeks, the app asks whether it's the same one before saving (`src/already.tsx`). Giving asks too.
- Pop-ups close with the X, the Escape key or a tap outside. They have no Close or Cancel button.
- Dark mode follows the device unless someone picks Light or Dark on their account page. Use the color variables in `styles.css`, never fixed colors, and check new screens in both.
- On computers, pages use up to 1,320 px, with items in columns.
- Spinner parts are drawn with a circle in the middle. Clicker parts are plain.
- "Clicker only" includes switches, since only clickers use them.
- Lists filter by category, type, theme, color, person and search, all at once. Filters live in the page address (`src/filters.tsx`).
- Flower colors are called Blue, Purple and Pink.

## Build stages

Finish and approve one stage before starting the next.

1. **Setup:** project, database, accounts with admin approval, roles, first deploy
2. **Inventory:** items, movement log, counts, low-stock notices, history
3. **People:** what each person has, give and return items
4. **Quick fixes:** admin-managed colors, names and filament choices, one "I got something" button, total filament on Inventory, 8-character passwords
5. **Making:** recipes, "I assembled something", filament taken off spools, weighing gaps, waste and broken parts with a photo, "how many can we make". Loading the checked counts is still to do.
6. **Assignments:** who it's for, automatic picking and splitting, deadlines, tracking, emails
7. **Guides:** clicker course with a quiz and an approved photo, print files by printer. The steps, quiz and files still need to be written by the owner.
8. **Impact:** totals, donations and volunteer hours
9. **Sales:** event selling screen, cash or HCB, charts, admin only
10. **Later ideas:** Square, slicing files automatically, AI planner, QR codes, printer integration, public donation counter

The first version for real use is stages 1 to 3.

## How to work

- Plan each stage and wait for approval before writing code.
- Explain database choices plainly. The owner wants to understand them.
- Put database changes in migration files.
- Test count calculations, the below-zero rule, batches, who gets assignments, and each role's permissions.
- Check every screen at 375 px wide.
- Keep it simple. Follow the Scaling section, and don't add complexity beyond it.
- Ask before making a visual change that departs from `sample.html`. It has no orders or tasks screens, so confirm their look before building them.
- Commit at the end of each stage.
