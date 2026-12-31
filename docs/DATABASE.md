# How the database works

## Tables

| Table | What it holds | Why |
|---|---|---|
| `people` | Name, role, skills, equipment, active or not, date added, link to a login | A person has their own ID, separate from their login. History keeps their name even if the login is removed. |
| `roles` | Admin, volunteer | A new role is a new row, not a code change. |
| `role_permissions` | What each role may do | Security rules ask "may this person manage people?", never "is this an admin?". A team lead later needs only new rows. |
| `categories` | Flowers, buds, switches, filament, finished, supplies | A new kind of stock is a new row. It also says whether to count pieces or grams. |
| `product_types` | Clicker, spinner | Keeps parts that can't be mixed apart. |
| `items` | Each thing we count: color, theme, type, brand, full amount, low level | One row per thing. A filament spool is its own item. |
| `colors`, `filaments` | The colors and filaments the forms offer | Admins change these without a code change. Items keep their own copy, so removing one never touches stock. Renaming one renames its items. |
| `holders` | Every person, plus "outside" ones such as New stock, Used, Donated and Lost | Each movement has a from and a to. A place such as Storage can be added as a row. |
| `recipe_parts`, `part_sizes` | What goes into a clicker or spinner, and the grams and minutes one part takes | Data, so a recipe can change without a code change. |
| `batches` | One save of printing, assembling or a problem | Ties its rows in the log together, so they're undone together. Problems also keep a photo's name. |
| `weighings` | Each time a spool was weighed: expected and found | Shows filament that went missing. |
| `movements` | The log: item, quantity, from, to, who logged it, when, note | The only record of stock. Counts are added up from it. |

Emails and passwords are not in these tables. Supabase's login system holds them.

## Joining

Anyone can make an account on the site, but it has no row in `people`, so every rule treats it like a
stranger. An admin approves it with `approve_person()`, which adds the row, or removes it with
`reject_person()`. Emails aren't checked, so admins should ask the person before approving.

## How counts work

Like a bank statement: no count is stored anywhere. What someone has is everything that came to them minus
everything that left. The `holdings` view adds that up each time.

- **Nobody goes below zero.** The database checks each new row. Two people changing the same item take turns,
  so they can't both spend the last ten.
- **The log is permanent.** Changing or deleting a row is refused, even from the Supabase dashboard. Undo adds
  an opposite row, and works once.
- **"Fix a count" doesn't change a count.** It logs the difference between the log and what someone counted.

The app writes to the log only through `log_movement()`, `set_count()`, `reverse_movement()`, `add_item()`,
`hand_over()`, `log_new_stock()`, `log_prints()`, `assemble()` and `log_problem()`. `log_new_stock()` saves several new things at once, and works like a
hand-over if Save is pressed twice.

## Hand-overs

A hand-over is ordinary movements with a person on both sides. `hand_over()` saves every item or none. A
volunteer must be the giver or the receiver. A filament spool moves whole, with whatever is left on it. Each
hand-over has a `request_id`, so pressing Save again after a bad connection can't log it twice. Nothing new can
go to a deactivated person, and only an admin can collect what they still have.

## Making things

`log_prints()` adds the parts someone printed and takes the grams off the spools they used. `assemble()` uses up a
flower, a bud and, for clickers, a switch, and adds the finished ones. `log_problem()` takes out failed prints and
broken parts. Each saves everything or nothing, and pressing Save twice counts once.

Volunteers can't log flowers, buds or finished ones as "New stock", because that would skip the filament.

Photos are in a private Supabase Storage bucket called `proof`. Each person can only add to their own folder, nobody
can replace or delete a photo from the app, and only that person and admins can open it.

## Assignments

`assignments` says what to make and who it's for. `tasks` is each person's part. `task_work` is what they finished:
usually it points at the batch they assembled, so undoing that batch undoes the progress too. `deliveries` says who
finished things went to. `settings` holds the numbers used for due dates. `printers` and `person_printers` say who has
which printer.

Emails wait in `outbox`, which nobody can read from the app. The `send-emails` function on Supabase sends them.

| Action | Volunteer | Admin |
|---|---|---|
| See assignments and log progress | Only their own | All |
| Make, change, cancel or deliver one | No | Yes |
| Change settings and printers | No | Yes |

## Guides, hours and sales

| Table | What it holds | Who can read it |
|---|---|---|
| `course_steps`, `quiz_questions` | The clicker course | Everyone on the team, except the quiz answers |
| `course_progress` | Who passed the quiz, and whether their first clicker was approved | Themselves and admins |
| `print_files` | Files for each printer, stored in the private `prints` bucket | Everyone on the team |
| `hours` | Volunteer time, waiting or approved | Themselves and admins |
| `sales` | Money in cents, cash or HCB, and the event | Admins only |

`sell()` saves the money and takes the stock out together. A sale, a delivery and the log share one ID, so undoing one
undoes all of it. `impact()` gives everyone the totals without showing them whose they are.

## Who can do what

The database checks every request itself. Hiding a button in the app is only a convenience.

| Action | Not signed in | Volunteer | Admin |
|---|---|---|---|
| See people and roles | No | Yes | Yes |
| See other people's emails | No | No | Yes, through `people_accounts()` |
| Edit people, change roles, deactivate | No | No | Yes |
| Approve or remove a waiting account | No | No | Yes |
| Give someone a temporary password | No | No | Yes, through the `reset-password` function |
| See stock and history | No | Yes | Yes |
| Add new stock, including filament spools | No | Only to themselves | Yes, to anyone |
| Change which colors and filaments are offered | No | No | Yes |
| Take stock out, fix counts, add and edit other items | No | No | Yes |
| Print and assemble, or log a problem with a photo | No | Only for themselves | Yes, for anyone |
| See photos, batches and weighings | No | Only their own | Yes |
| Set grams and print time | No | No | Yes |
| Change the amount left on filament they hold, up to a full spool | No | Yes | Yes |
| Hand over things to or from themselves | No | Yes | Yes |
| Log a hand-over between two other people | No | No | Yes |
| Undo a log entry | No | Only their own | Yes |
| Write to the log directly | No | No | No |
| Add or delete rows in `people` directly | No | No | No |
| Change what a role may do | No | No | No, only by a migration |

A deactivated person, or an account still waiting for approval, sees nothing.

The database also refuses to demote or deactivate the last admin who has signed in.

## Making changes

Every change is a new file in `supabase/migrations`. Never edit a file that has already gone live.
New tables start with no access, and a test fails if one is missing row-level security.

## Backups

The free Supabase plan makes none. An admin should press **Download backup** at the bottom of Inventory about
once a week and keep both files somewhere private. The "everything" file holds every table above, without emails
or passwords. There is no restore button: a developer would load the file into a new project.
