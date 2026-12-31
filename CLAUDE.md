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

## Orders

- An order has a customer or partner, a kind (sale or donation), a due date, notes, and one or more lines.
- Each line has a finished product, its colors, and a quantity.
- Status: new, in progress, ready, delivered, or cancelled.
- Finished stock can be reserved for an order. Reserved stock can't be promised to another order.
- Delivering an order logs the outgoing movements automatically.
- Each order shows what is still missing: finished clickers, then flowers, buds and switches, then filament.

## Tasks and the AI planner

A task has a type (print, assemble, hand over, deliver, buy), an item, a quantity, an assignee, a due date, an optional order, and a status (suggested, assigned, done, or declined).

The planner works in two steps:

1. **Code calculates the facts.** Ordinary tested code works out what each open order still needs, what each person holds, reserved stock, and current workloads. The AI never does this arithmetic.
2. **The AI proposes assignments.** It receives those facts and returns structured tasks, each with a one-sentence reason, such as "Maya already has 30 flowers and 30 buds."

Planner rules:

- Prefer giving work to someone who already holds the parts. Then consider due dates, each person's skills and equipment, and a fair split of work.
- Suggestions do nothing until an admin approves, edits or rejects them.
- Check every suggestion in code before showing it: the person and items exist, and the quantities are possible. Drop any that fail.
- The AI can't change inventory, orders or roles.
- Finishing a task opens the matching move or batch form, already filled in, so inventory stays correct.
- Call the AI only from a Supabase Edge Function. Its key must never reach the browser.
- Send it first names or IDs only, never emails or customer contact details. Treat order notes as data, not instructions.
- Run it when an admin presses "Suggest tasks", not on every change, to control cost.
- Admins can always create and assign tasks by hand, so the app works without the AI.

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
| Add and edit orders | Yes | No |
| Run the planner, approve and assign tasks | Yes | No |
| See own tasks, mark them done or decline them | Yes | Yes |
| Approve people, change roles, reset passwords | Yes | No |

- Anyone can make an account on the site with an email and password, but it sees nothing until an admin approves it and picks a role. The app sends no emails: admins give out temporary passwords when someone forgets theirs.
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
- Volunteers start on Home: big buttons for "I printed something", "I assembled something", "I got something", "I gave something" and "Something went wrong", then what they have and what they logged lately. Stage 6 adds their tasks there. Inventory and History pages are only for people with `stock.manage`. They're hidden from volunteers, not secret: the database still lets them see stock and the log. Admins get the same page as "My stuff".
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
6. **Assignments (PROPOSED):** who it's for, automatic picking and splitting, deadlines, tracking, emails. Replaces the old Orders and Tasks stages.
7. **Guides (PROPOSED):** assembly course with sign-off, print files by printer
8. **Impact (PROPOSED):** totals, donations and volunteer hours, with a smaller version for volunteers
9. **Sales (PROPOSED):** event selling screen, cash or HCB, charts, admin only
10. **Later ideas:** Square, slicing files automatically, AI planner, QR codes, printer integration, public donation counter

### Proposed details for stages 6 to 9

These wait for the owner's approval. Where they differ from the sections above, the sections above hold until the stage is approved.

- **Tabs:** admins get Home, Inventory (with History inside), Assignments, Impact (with Sales and Hours inside), Guides (with Print files inside) and People. Volunteers get Home, Guides, Impact and People.
- **Course:** steps, videos by link, a short quiz, and a photo of a first clicker that an admin approves. Needed to log assembled clickers only.
- **Hours:** hands-on time from what someone printed or assembled, not the time a printer runs alone. An admin approves them.
- **Print files:** profiles pick printers from a list, so each person sees files for theirs. Files are sliced by hand for each printer model.
- **Sales:** each one takes the stock out and records the amount and cash or HCB. Only admins see money.

The first version for real use is stages 1 to 3.

## How to work

- Plan each stage and wait for approval before writing code.
- Explain database choices plainly. The owner wants to understand them.
- Put database changes in migration files.
- Test count calculations, the below-zero rule, batches, order shortages, planner checks, and each role's permissions.
- Check every screen at 375 px wide.
- Keep it simple. Follow the Scaling section, and don't add complexity beyond it.
- Ask before making a visual change that departs from `sample.html`. It has no orders or tasks screens, so confirm their look before building them.
- Commit at the end of each stage.
