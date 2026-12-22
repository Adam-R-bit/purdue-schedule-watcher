# Purdue section watcher

Checks seat counts in UniTime about every 5 minutes and switches you into a wanted section when one opens.
It alerts your phone about every attempt. Set `autoRegister` to `false` in `config.json` for alerts only.

It submits only if UniTime offers a clean one-for-one swap and the preview shows no other change, at most once
per opening. Afterwards it reloads your schedule to confirm. If a class went missing, it alerts you and turns
automatic registration off until you delete `auto-disabled`.

It also alerts you whenever your registered sections change, whoever changed them.

Unofficial, not affiliated with Purdue or UniTime. Check your school's rules on automated registration before
turning on `autoRegister`. Use at your own risk: registration changes are real.

## Config
Copy `config.example.json` to `config.json` (git ignores it) and edit:
- `url`: `session` is the term and campus, such as `Spring2027PWL`.
- `current`: the section you have now. `wanted`: sections you'd accept, best first.
- `blockedBy`: sections you must leave first because of a time clash.
- `onlyIf`: leave this course alone until you're registered in these sections.
- `anyIsFine`: stop once you're in any wanted section, instead of holding out for the first.
- `autoRegister`: `true` to switch automatically. Set it to `false` on a course for alerts only.

If you change your schedule by hand, reload the Scheduling Assistant first. The watcher may have switched
something, and submitting an old page can undo it.

## Phone
Install ntfy, make up a long random topic name, put it in `ntfyTopic`, and subscribe to it in the app. Keep the topic private. Test with `npm run test-alert`.

## Server
    rsync -a --exclude node_modules --exclude profile ./ root@SERVER:section-watcher/
    ssh root@SERVER
    ./section-watcher/server-setup.sh
    nano /etc/purdue-section-watcher.env
    systemctl enable --now purdue-section-watcher
    journalctl -fu purdue-section-watcher

`PURDUE_USER` is your full sign-in email. `PURDUE_TOTP_SECRET` is the text key shown when you add
"a different authenticator app" at https://mysignins.microsoft.com/security-info.
In the password, put a backslash before any `"` or `\`.

### Updates from GitHub
    ./section-watcher/enable-auto-update.sh https://github.com/OWNER/REPO.git

Every 5 minutes the server checks `main`, tests any new commit, installs it and restarts the watcher. It waits
for a switch in progress and rolls back if the new version won't start. Anyone who can push to `main` can run
code with access to your login, so protect that GitHub account. `config.json` and changes to the setup and
update scripts are not updated this way.

    journalctl -u purdue-section-watcher-update                      # history
    systemctl disable --now purdue-section-watcher-update.timer      # turn off

After two failed sign-ins it stops so it can't lock your account. Fix the file, then:

    rm /opt/purdue-section-watcher/login-failures
    systemctl restart purdue-section-watcher

To change sections, edit `/opt/purdue-section-watcher/config.json` (`wanted` is best first) and restart.
