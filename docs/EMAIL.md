# Setting up emails

The app emails people when they get an assignment, and emails the team when one is finished or turned down.
The emails come from the team's own Gmail, through a small Google script. It's free, and Gmail allows about 100 a day.
It takes about 10 minutes. Until it's done, everything else works and no emails go out.

Use a computer, signed in to **only** the team's Gmail account.

## 1. Make the script

1. Go to script.google.com and choose **New project**. Name it `Operations emails`.
2. Delete what's there, paste this, and press Save:

   ```js
   // Run this once. It makes the password the app uses, and shows it below.
   function setup() {
     const token = Utilities.getUuid() + Utilities.getUuid()
     PropertiesService.getScriptProperties().setProperty('TOKEN', token)
     console.log(token)
     console.log('Emails left today: ' + MailApp.getRemainingDailyQuota())
   }

   function doPost(e) {
     const reply = (sent) => ContentService.createTextOutput(JSON.stringify({ sent })).setMimeType(ContentService.MimeType.JSON)
     try {
       const mail = JSON.parse(e.postData.contents)
       const token = PropertiesService.getScriptProperties().getProperty('TOKEN')
       if (!token || mail.token !== token) return reply(false)
       MailApp.sendEmail({ to: mail.to, subject: mail.subject, body: mail.body, name: 'Clicks for a Cause' })
       return reply(true)
     } catch (error) {
       return reply(false)
     }
   }
   ```

3. Pick **setup** in the menu next to Run, and press **Run**. Google asks for permission. It warns that it hasn't
   checked the app, because you just wrote it. Choose **Advanced**, then **Go to Operations emails**, then **Allow**.
4. The log at the bottom shows a long password. Keep the tab open. Never paste it into a chat or this repository.
5. Choose **Deploy → New deployment**. Press the gear and pick **Web app**. Set "Execute as" to **Me** and "Who has
   access" to **Anyone**. Press **Deploy** and copy the web app URL.

"Anyone" is needed so the app can reach it. Without the password, the script refuses to send anything.

## 2. Give it to the app

In Supabase, open the project and go to **Edge Functions → Secrets**. Add these three:

| Name | Value |
|---|---|
| `MAIL_SCRIPT_URL` | the web app URL, starting `https://script.google.com/` |
| `MAIL_TOKEN` | the long password from the log |
| `MAIL_TEAM_ADDRESS` | the team's email address |

## 3. Try it

Make a small assignment for yourself in the app. The email should arrive within a minute. Then cancel the assignment.

If the Assignments page says emails didn't send, check the three values for spaces, and that access is **Anyone**.
Emails that fail are tried again up to five times in two days.

If the password ever gets out, run `setup` again and update `MAIL_TOKEN`.
