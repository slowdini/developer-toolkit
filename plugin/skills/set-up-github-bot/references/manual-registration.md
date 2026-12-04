# Registering the App by hand

Read this when `bot-setup create-app` fails or `python3` isn't installed. The
user does steps 1 to 3 in the browser; you do steps 4 and 5.

1. **Create the App.** The user opens this link with `<name>` replaced by the
   App's name and `<owner>` by their GitHub username. It fills in the form:
   private, no webhook, and the permissions the bot needs.

   ```text
   https://github.com/settings/apps/new?name=<name>&url=https://github.com/<owner>&public=false&webhook_active=false&contents=write&pull_requests=write&issues=write&workflows=write&checks=read&statuses=read&actions=read
   ```

   For an organization's App, the link starts with
   `https://github.com/organizations/<org>/settings/apps/new?` instead.

2. **Note the App ID and the slug.** Both are on the App's settings page. The
   slug is the last part of the page's address, and the bot's login is
   `<slug>[bot]`.

3. **Generate a private key.** On the same page the user clicks **Generate a
   private key**. The browser downloads a `.pem` file. Ask for its path. Don't
   open the file.

4. **Write the config and store the key.**

   ```sh
   "${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" configure --slug SLUG --app-id ID --owner OWNER
   "${CLAUDE_PLUGIN_ROOT}/scripts/bot-setup" store-key PATH
   ```

   `configure` looks up the bot's user ID. If that fails, the slug is wrong or
   the App doesn't exist yet.

5. **Have the App installed.** The user opens
   `https://github.com/apps/<slug>/installations/new` and installs it. With
   **All repositories** selected, new repositories are covered automatically.
   Tell the user to delete the downloaded `.pem` file.

Then continue with wiring the sessions.
