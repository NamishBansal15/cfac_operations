# Setting up the live site

Do these in order. It's all in your web browser. Save every password in a password manager, and never paste
one into a chat, an issue or a file in this repository.

Menu names in Supabase and GitHub change now and then, so look for something close if one doesn't match.

## 1. Supabase project

1. Create a free account at supabase.com, then choose **New project**.
2. Name it `operations`, and choose **East US** as the region.
3. Let it generate a database password. Save it.

## 2. Login settings

In Supabase, go to **Authentication → Sign In / Providers**.

1. Keep "Allow new users to sign up" **on**, and the **Email** provider **on**.
2. Turn **off** "Confirm email". The app sends no emails, so nobody could confirm. New accounts still see
   nothing until an admin approves them.
3. In the Email provider's settings, set the minimum password length to `8`.
4. Leave every other provider, such as Google, **off**. With "Confirm email" off, they aren't safe to add.

## 3. GitHub

1. In the repository, go to **Settings → Pages** and set Source to **GitHub Actions**, not "Deploy from a branch".
2. In Supabase, go to **Account → Access Tokens** and create one named `GitHub deploy`.
   Limit it to the `operations` project, with only these permissions:

   | Permission | Access |
   |---|---|
   | Project settings | Read only |
   | API keys | Read only |
   | API key secrets | Read only |
   | Connection pooling | Read only |
   | Edge Functions | Read and write |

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

Emails about assignments are optional. To turn them on, follow [EMAIL.md](EMAIL.md).

## 4. The first admin

Only the first person is approved this way. After that, admins approve people in the app.

1. Open the site, choose **Make an account**, and sign up. It will say "Almost there".
2. In Supabase, open **SQL Editor**, paste this, change the name and email, and run it:

   ```sql
   insert into public.people (name, role_key, user_id)
   select 'Your name', 'admin', id from auth.users where email = 'you@example.com'
   returning name, role_key;
   ```

   It should show one row. If it shows none, the email doesn't match your account. Use lowercase.
3. Back on the site, press **Check again**.
4. Have the other admins make accounts, and approve them first, so you're never the only one.
