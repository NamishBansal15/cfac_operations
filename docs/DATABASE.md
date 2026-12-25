# How the database works

## Tables

| Table | What it holds | Why |
|---|---|---|
| `people` | Name, role, skills, equipment, active or not, date added, link to a login | A person has their own ID, separate from their login. History keeps their name even if the login is removed. |
| `roles` | Admin, volunteer | A new role is a new row, not a code change. |
| `role_permissions` | What each role may do | Security rules ask "may this person manage people?", never "is this an admin?". A team lead later needs only new rows. |

Emails are not in these tables. Supabase's login system holds them, and there are no passwords.

## Signing in

People sign in with Google. When an admin adds someone, the `add-person` function makes a login for that
exact email. Sign-ups are turned off, so Google can only let in emails that already have a login.


## Who can do what

The database checks every request itself. Hiding a button in the app is only a convenience.

| Action | Not signed in | Volunteer | Admin |
|---|---|---|---|
| See people and roles | No | Yes | Yes |
| See other people's emails | No | No | Yes, through `people_accounts()` |
| Edit people, change roles, deactivate | No | No | Yes |
| Add someone, or fix their email before they join | No | No | Yes, through the `add-person` function |
| Add or delete rows in `people` directly | No | No | No |
| Change what a role may do | No | No | No, only by a migration |

A deactivated person, or a login with no row in `people`, sees nothing.

The database also refuses to demote or deactivate the last admin who has signed in.

## Making changes

Every change is a new file in `supabase/migrations`. Never edit a file that has already gone live.
New tables start with no access, and a test fails if one is missing row-level security.
