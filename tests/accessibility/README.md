# Accessibility audit

A repeatable WCAG 2.2 Level A and AA audit of Directus Studio. An AI coding agent runs it, and each run gives a report
in the same format. Compare two reports to see what changed between releases.

After you sign in to a dedicated local instance, the agent walks the main workflows with the mouse and with the keyboard
only, and runs axe-core on each screen in the light and dark theme. The result is one HTML file with a score,
prioritized tasks that point to the source code, and a list of what it did not test.

The audit does not replace a test with a real screen reader or with real users.

| File                                             | Use                                                                  |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| `README.md`                                      | Setup steps and the audit prompt                                     |
| [`seed-a11y-audit.mjs`](./seed-a11y-audit.mjs)   | Creates the test data: one collection, two articles, two users, file |
| [`score.mjs`](./score.mjs)                       | Calculates the automated score from the axe results                  |
| [`report-template.html`](./report-template.html) | Fixes the title, sections, order and style of the report             |

## Run the audit locally

You need Google Chrome and the [repository requirements](../../AGENTS.md#requirements). All commands start from the
repository root.

Use a dedicated instance. The audit creates and edits collections, users and files.

### 1. Create a configuration for the audit instance

This keeps the audit away from your normal database. Choose your own password.

```bash
mkdir -p .claude/a11y-audit
cat > .claude/a11y-audit/audit.env <<EOF
DB_CLIENT="sqlite3"
DB_FILENAME="../.claude/a11y-audit/data.db"
STORAGE_LOCAL_ROOT="../.claude/a11y-audit/uploads"
PORT="8055"
PUBLIC_URL="http://localhost:8055"
SECRET="$(openssl rand -hex 32)"
ADMIN_EMAIL="admin@example.com"
ADMIN_PASSWORD="<choose a password>"
EOF
```

Git ignores the `.claude/a11y-audit` folder. Stop any other Directus API on port 8055 first.

### 2. Start Directus

```bash
pnpm install
pnpm build
```

Create the database once, then start the API:

```bash
cd api
export CONFIG_PATH="../.claude/a11y-audit/audit.env"
pnpm cli bootstrap
pnpm dev
```

Start the Studio in a second terminal:

```bash
cd app && pnpm dev
```

The Studio runs at <http://localhost:8080/admin/>.

### 3. Create the test data

1. Sign in to the Studio. On a new instance, choose **Skip** in the license dialog and **Remind Later** in the project
   owner dialog.
2. Open your own user in the User Directory.
3. In the **Token** field, click **Generate Token**, copy the token, and save.
4. Run the script:

```bash
DIRECTUS_TOKEN=<admin static token> node tests/accessibility/seed-a11y-audit.mjs
```

It is safe to run again. It skips records that exist. Run it with `--help` to see all options.

### 4. Choose the paths to test

Edit the block between `PATHS START` and `PATHS END` in the [prompt](#audit-prompt). Add, remove or change workflows.
The rest of the prompt does not depend on them.

Write each path as a user task, and name the result to verify:

```text
7. Flows. Create a flow with a manual trigger and one operation. Reopen it and verify both were saved.
```

If a new path needs other data, add it to `seed-a11y-audit.mjs`, also in its `--remove` part.

### 5. Run the prompt

1. Open your AI coding agent in the repository. It must be able to run shell commands.
2. Paste the prompt.
3. When the agent asks, sign in yourself in the Chrome window that it opened. Do not give the password to the agent.

### 6. Check the report

The report is `.claude/reports/wcag-audit-<YYYY-MM-DD>.html`. Git ignores this folder, so share the file yourself.

Before you share it:

- Repeat the steps of every Critical and Serious task.
- Test the main findings with a real screen reader. The agent usually reads only the accessibility tree.
- Read the "Blocked, partial and untested checks" section.

### 7. Clean up

```bash
DIRECTUS_TOKEN=<admin static token> node tests/accessibility/seed-a11y-audit.mjs --remove
```

To remove everything, stop the API and the Studio and delete `.claude/a11y-audit`. This also deletes the saved axe
results and screenshots.

### Optional: test emails

Password reset and invitations need a test inbox. Without one, the report lists them as blocked. Start
[Mailpit](https://mailpit.axllent.org):

```bash
docker run --rm -p 8025:8025 -p 1025:1025 axllent/mailpit
```

Add these lines to `audit.env` and restart the API. Read the emails at <http://localhost:8025>.

```bash
EMAIL_TRANSPORT="smtp"
EMAIL_SMTP_HOST="localhost"
EMAIL_SMTP_PORT="1025"
```

Links in these emails open port 8055. Change the port to 8080 to use the dev Studio.

## Audit prompt

```text
Audit the running Directus Studio against WCAG 2.2 Level AA, including Level A.

SETTINGS
- Studio: http://localhost:8080/admin/
- API: http://localhost:8055
- Role: Admin
- Themes: light and dark
- Viewport: 1440x900
- Test inbox: http://localhost:8025 if it responds, otherwise none
- Helper files: tests/accessibility/
- Evidence folder: .claude/a11y-audit/<YYYY-MM-DD>/
- Report: .claude/reports/wcag-audit-<YYYY-MM-DD>.html

PATHS START
1. Authentication. Sign in. Sign in with wrong credentials and recover. Sign up if public registration is enabled.
   Request a password reset. If there is a test inbox, follow the link and verify the new password.
2. Navigation. Reach each module by keyboard. Check skip links, focus after navigation, drawers and dialogs, Escape,
   and focus return to the opener.
3. Content. List, search, and sort items in both directions. Create an item, trigger a required-field error, correct
   it, and save. Edit the item and reopen it to verify the change.
4. User Directory. List, search, and sort in both directions. Create and edit a user. Send an invitation. If there is
   a test inbox, accept it as the recipient.
5. File Library. List, search, and sort in both directions. Upload through the file chooser by keyboard. Fail one
   upload and retry it. Edit the file details. Select the file from a Content item, save, and verify it persists.
6. Data Model. Create a collection in the wizard and edit its description. Add a required text field, a many-to-one
   field to users, and a file field. Reopen the text field, change its placeholder, and verify it in Content. Reorder
   fields by keyboard, by single pointer without dragging, and by drag and drop.
PATHS END

GROUND RULES
- Treat this as a fresh audit. Reproduce every finding on the running build. Do not copy findings, counts or scores
  from an earlier report.
- Report only what you observed in this run. If you read something only in the source, say so in the task. If you did
  not check the cause of something, say that it is unknown.
- Work only on audit records. The seeded records are the collection a11y_audit_articles, the users
  a11y-audit-user@example.com and a11y-audit-invitee@example.com, and the file a11y-audit-asset.txt. Start the name of
  every record that you create with "a11y-run" or "a11y_run". Do not delete records. List them at the end.
- Never ask for, type, or store the Admin password. Open the sign-in page, ask me to sign in with the keyboard in that
  window, and wait. Test failed sign-ins only with invented credentials. Do not read .env files.
- If a license or project owner dialog opens after sign-in, choose Skip or Remind Later. Do not accept terms.
- Keep credentials and tokens out of scripts, logs, screenshots, traces and the report.
- Do not change the source code. Report the fixes.

METHOD
1. Record the date, Directus version, app and API versions, commit, branch, browser, operating system, viewports,
   tool versions, and theme settings: the user and project appearance, the light and dark theme names, and overrides.
2. Install playwright and @axe-core/playwright in the evidence folder, not in the repository. Use one headed Chrome
   window with its own profile for the whole run. A second window with a copy of the session can sign out the first.
3. Run every path through the visible UI. Use real Tab, Shift+Tab, Enter, Space and Escape keys. A Playwright click
   does not prove keyboard access. Complete each path at least once from start to finish with the Tab key alone. If you
   place focus by script in a step, record it and report it.
4. At each step, record the focused element, its accessible name, role and state, and what happens to focus. Check
   selection, sort and error states.
5. Scan each meaningful state with axe-core: lists, forms, open menus, open drawers, open dialogs, invalid forms,
   failed uploads. Use the tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa and best-practice. Save each result with
   its violations and passes as axe-<nn>-<state>.json, or axe-<nn>-<state>.scoped.json when you limit the scan to an
   overlay. Record the actions that reached each state. For a scoped scan, confirm that the selector matches the
   overlay and not the button that opens it.
6. Scan every state in both themes. Scan it in light, switch with page.emulateMedia({ colorScheme: 'dark' }), confirm
   that body has the class "dark", scan again, and switch back. Save the dark result as axe-<nn>-<state>.dark.json or
   axe-<nn>-<state>.dark.scoped.json. The switch works only when the user and project appearance are Auto. If body
   does not change, stop and tell me.
7. Test reflow at 320 CSS pixels, a 200% zoom equivalent, WCAG text spacing, and pinch zoom in mobile emulation. If
   pinch zoom looks blocked, repeat the gesture on a control page.
8. Measure the contrast of input borders, icons and focus indicators in both themes. axe does not test them.
9. Use VoiceOver with Safari, or NVDA, if you can operate it, and record what it announces. If not, say that you read
   only the accessibility tree and that screen-reader verification is pending.
10. Verify saved values by reopening the record. You may also read them from the API.
11. If you simulate a failure, label it as simulated everywhere in the report.
12. Ignore the Vue DevTools button that the dev server adds.
13. Find the component behind each finding in the source. Link to it at the audited commit and check that every link
    opens.
14. Calculate the score: node tests/accessibility/score.mjs <evidence folder>.

SEVERITY
- Critical: the task is blocked and there is no workaround.
- Serious: the task is very hard, or blocked for one group of users.
- Moderate: the task is harder, but a workaround exists.
- Minor: friction or noise in the markup.
Rank by observed user impact, workaround, importance of the workflow, and reach. If your rating differs from axe, keep
the original axe impact in the task and give the reason. Group instances that one shared fix resolves. Keep defects
separate when they can be fixed separately.

REPORT
Copy tests/accessibility/report-template.html and fill it in. The template is the format:
- Keep the title "Directus Studio WCAG 2.2 Audit - <D Month YYYY>", the styles, and every section, heading and table
  column, in the same order. Do not add or rename sections.
- Replace each {{placeholder}}. Repeat the block after each REPEAT comment as needed, then delete the comments.
- The summary under the title has two sentences only: the conformance statement and the number of tasks by severity.
  If nothing failed, write that this run found no failures and that this does not prove conformance.
- Severity bars: PCT is the count divided by the highest of the four counts, times 100.
- Score: take every number from score.mjs, also the score of each theme and the rules that failed in one theme only. BAND and GAUGE_COLOR are "poor" and --crit for 0 to 49, "needs improvement"
  and --ser for 50 to 89, "good" and --mod for 90 to 100.
- "Which paths were tested" has one row for each workflow in PATHS, with its screen addresses.
- Write reproduction steps that work on the seeded data, but do not put the seed script or setup steps in the report. If
  the steps need more data, extend seed-a11y-audit.mjs, test it, and tell me.
- If a finding occurs in one theme only, say so in its WCAG line. "States scanned with axe" has one row per theme.
- "Workflow coverage" separates opening a form, submitting it, and verifying the saved result.
- "WCAG 2.2 criterion coverage" lists each tested criterion with a link to W3C. A criterion passes only if you tested
  it. A clean axe scan alone is not a pass.
- List every blocked, partial and untested check.
- Write in short, plain sentences. Put details in the expandable part of each task.

CHECK THE REPORT
- No {{, REPEAT or lorem text is left.
- The task counts in the summary, the severity bars and the task list are equal. Every task number that the report
  mentions exists.
- All links open, and all links inside the page have a target.
- axe-core finds no violations in the report in light and dark mode with all details open. The page does not scroll
  sideways at 390 pixels.
- The report contains no credentials or tokens.

When you finish, give me the path to the report, the number of tasks by severity, the score, the highest-impact
findings, what you could not test, and the records that you created.
```
