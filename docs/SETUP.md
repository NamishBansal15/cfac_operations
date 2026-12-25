# Setting up the live site

Do these in order. It's all in your web browser. Save every password in a password manager, and never paste
one into a chat, an issue or a file in this repository.

Menu names in Supabase and GitHub change now and then, so look for something close if one doesn't match.

## 1. Supabase project

1. Create a free account at supabase.com, then choose **New project**.
2. Name it `operations`, and choose **East US** as the region.
3. Let it generate a database password. Save it.

## 2. Google sign-in

1. Go to console.cloud.google.com with a Google account the team will keep. Create a project named `cfac operations`.
2. Open **Google Auth Platform** and choose **Get started**. App name: `Clicks for a Cause`. Audience: **External**.
   Use a team address for both contact emails.
3. Under **Audience**, choose **Publish app**, so sign-in isn't limited to a list of test users.
4. Under **Clients**, choose **Create client**, type **Web application**, name `operations`. Fill in:

   | Setting | Value |
   |---|---|
   | Authorized JavaScript origins | `https://namishbansal15.github.io` |
   | Authorized redirect URIs | your Supabase project URL followed by `/auth/v1/callback` |

5. Save the **Client ID** and **Client secret** it shows.

## 3. Login settings

In Supabase, under **Authentication**:

1. **Sign In / Providers → Google:** turn it on, and paste in the Client ID and Client secret.
2. On the same page:
   - Turn **off** "Allow new users to sign up". This is what keeps strangers out.
   - Keep "Confirm email" **on**. If it's off, unverified emails could get in.
   - Then turn the **Email** provider **off**, because nobody uses a password.
3. **URL Configuration:** set the Site URL to `https://namishbansal15.github.io/cfac_operations/`. Keep the last slash.
   Add the same address under Redirect URLs.

## 4. GitHub

1. In the repository, go to **Settings → Pages** and set Source to **GitHub Actions**, not "Deploy from a branch".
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

Only the first person is added this way. Everyone else is added in the app.

1. In Supabase, go to **Authentication → Users → Add user → Create new user**. Enter your own Google email,
   type any long random password (it will never be used), and keep **Auto Confirm User** ticked.
2. Open **SQL Editor**, paste this, change the name and email, and run it:

   ```sql
   insert into public.people (name, role_key, user_id)
   select 'Your name', 'admin', id from auth.users where email = 'you@example.com'
   returning name, role_key;
   ```

   It should show one row. If it shows none, the email doesn't match the user you created. Use lowercase.
3. Open the site and choose **Continue with Google**.
4. Add the other admins first, so you're never the only one.
