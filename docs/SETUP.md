# Setting up the live site

Do these in order. It's all in your web browser. Save every password in a password manager, and never paste
one into a chat, an issue or a file in this repository.

Menu names in Supabase and GitHub change now and then, so look for something close if one doesn't match.

## 1. Supabase project

1. Create a free account at supabase.com, then choose **New project**.
2. Name it `operations`, and choose **East US** as the region.
3. Let it generate a database password. Save it.

## 2. Team email

The app sends invitations from the team's Gmail account.

1. In that Google account, turn on **2-Step Verification** (Security settings).
2. Go to myaccount.google.com/apppasswords and create an app password named `Supabase`. Save it.
3. In Supabase, go to **Authentication → Emails → SMTP Settings** and turn on custom SMTP:

   | Setting | Value |
   |---|---|
   | Sender email | the team Gmail address |
   | Sender name | Clicks for a Cause |
   | Host | `smtp.gmail.com` |
   | Port | `465` |
   | Username | the team Gmail address |
   | Password | the app password, without spaces |

## 3. Login settings

In Supabase, under **Authentication**:

1. **Sign In / Providers:** turn **off** "Allow new users to sign up". Keep the Email provider **on**.
2. **Email provider settings:** set the minimum password length to `12`, and the email link (OTP) expiry to `86400` seconds.
3. **URL Configuration:** set the Site URL to `https://namishbansal15.github.io/cfac_operations/`. Keep the last slash.
   Add the same address under Redirect URLs.
4. **Emails → Templates:** replace the whole body of two templates with the contents of these files:

   | Template | Subject | Body |
   |---|---|---|
   | Invite user | You're invited to Clicks for a Cause | `supabase/templates/invite.html` |
   | Reset password | Choose a new password | `supabase/templates/recovery.html` |

## 4. GitHub

1. In the repository, go to **Settings → Pages** and set Source to **GitHub Actions**.
2. In Supabase, go to **Account → Access Tokens** and create one named `GitHub deploy`.
3. In the repository, go to **Settings → Secrets and variables → Actions**.

   On the **Secrets** tab, add:

   | Name | Value |
   |---|---|
   | `SUPABASE_ACCESS_TOKEN` | the access token |
   | `SUPABASE_DB_PASSWORD` | the database password |

   On the **Variables** tab, add these. Both are safe to be public:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | the project URL, like `https://abcdefgh.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY` | the key starting `sb_publishable_` (Supabase **Settings → API Keys**) |

4. Go to **Actions → Test and deploy → Run workflow**. Wait for three green ticks.

## 5. The first admin

Only the first person is added this way. Everyone else is invited from the app.

1. In Supabase, go to **Authentication → Users → Add user → Send invitation**, and enter your own email.
2. Open **SQL Editor**, paste this, change the name and email, and run it:

   ```sql
   insert into public.people (name, role_key, user_id)
   select 'Your name', 'admin', id from auth.users where email = 'you@example.com'
   returning name, role_key;
   ```

   It should show one row. If it shows none, the email doesn't match the one you invited.
3. Open the invitation email, accept, and choose a password.
4. In the app, invite the other admins first, so you're never the only one.
