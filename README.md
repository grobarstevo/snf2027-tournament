# SNF Chicago 2027: tournament site

The site for the 87th SNF basketball tournament, hosted by HRSOC at Holy Resurrection Serbian Orthodox Cathedral, 5701 N Redwood Dr, Chicago, June 10–13, 2027. It is a single page that works on phones, installs to the home screen, works offline, and reads live scores from one Google Sheet. It comes in English, Serbian Latin and Serbian Cyrillic.

**What it's for:** players, families and visiting lodges use it to follow brackets and live scores, find the gyms, and get score alerts on their phones during the tournament. It's a community project for a church-hosted event: free to use, with no ads and nothing for sale. The sponsorship links go to the host committee's official site.

## Use this for your own tournament

The app isn't tied to one event. Teams, divisions, brackets and scores all come from a Google Sheet, so a church, club, school or league can run its own tournament with it for free.

1. **Fork this repo.**
2. **Make your sheet.** Create a Google Sheet with a Games tab and a Teams tab that use the same columns as `data/games.csv` and `data/teams.csv`, and share it so anyone with the link can view. Divisions and brackets build themselves from the Games tab.
3. **Point the app at it.** Put your sheet's ID in `index.html`, `_redirects` and `netlify/push-lib/notify.mjs`, and your dates in the places listed under "Before the tournament" below.
4. **Make it yours.** Change the event name, wording and rules in `index.html` (the `I18N` list holds every text in each language), and replace the logo, photo and video, which aren't covered by this license. See [NOTICE](NOTICE).
5. **Deploy it on Netlify.** Connect your fork as a new project. There's no build step; Netlify installs the two libraries the score alerts use.
6. **Check it.** Run `npm install` and `npm test`. The tests that check SNF details, like the dates and the logo, need updating to match yours. Open your site with `?check` to see any sheet row it can't use.

Questions, bug reports and improvements are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## What's in the repo

| File | What it is |
|---|---|
| `index.html` | The whole site: page, styles and script. |
| `engine.js` | Reads the sheet's Games and Teams tabs and works out every game: teams, scores, winner, bracket side, and a list of problems for a person to fix. |
| `data/games.csv`, `data/teams.csv` | The saved copy of the sheet. The site shows it at once, and when the sheet can't be reached. |
| `robots.txt`, `sitemap.xml` | For search engines: the address of the guide. The "Practice mode" notices, sync line and no-JavaScript notice carry `data-nosnippet`, so Google doesn't quote them. |
| `_redirects` | Netlify relay: `/gs/<tab>` reads that tab from the Google Sheet. |
| `_headers` | Caching and security headers. |
| `sw.js` | Offline support (service worker). |
| `site.webmanifest`, icons, `social-card.jpg` | Home-screen install and link previews. The icons are the SNF Chicago 2027 logo from snfchicago.com, as a full circle with navy (not white) around it on iPhone and Android home screens. |
| `media/` | From snfchicago.com: the hero video (`hero.mp4`, re-encoded to 1.5 MB, no sound), its still photo, and the logo. |
| `fonts/` | Oswald for headings and Inter for text, both in Latin and Cyrillic, served from here so they work offline and never hold up the page. |
| `tests/` | Eight test files (below). |
| `netlify/functions/`, `netlify/push-lib/` | Score alerts: the sheet watcher, the push API and the background sender (below). |
| `announce.html` | Organizer page for sending announcements (not linked from the site). |
| `package.json` | The two libraries the score-alert functions use, and `npm test`. |

## The look

The site follows the official tournament site, [snfchicago.com](https://snfchicago.com/), run by the same host committee: its navy, red and paper colors, the top strip with the Chicago stars, the video hero with the countdown, the red "One community" ticker, the welcome and sponsor text, and the footer links back to its pages (weekend schedule, lodging, visiting lodges, history, sponsorships, sponsors, contact).

- **Countdown:** to `COUNTDOWN_AT` (midnight June 10, 2027, Chicago time, the same moment snfchicago.com counts to). June 10–13 it turns into "SNF 2027 is on · Day N of 4" with a button to live scores; after `EVENT_END` it says thank you.
- **Hero video:** muted and looping, it plays as soon as the page opens and keeps playing until someone taps Pause. If a phone blocks autoplay (iPhone Low Power Mode), it starts on the first tap. It rests while scrolled out of view, and the offline copy skips it (the still photo shows instead).

## Getting around

- **Phones** have a tab bar at the bottom: Home, Brackets, Finals, Gyms, More. More holds Picnic & Food, Shuttles, Rules, SNF Lodge History, Score alerts, Get the app and Share. Wider screens show all seven tabs in a row under the poster. Only Home shows the poster.
- **Home** opens on the picked team: what's on now, the next start time with a countdown, one chip per division (for one child's games out of a big club), then the games by day. Times are worked out in Chicago time from `COUNTDOWN_AT` (day 1) and the sheet's Day and Time columns, so a date change needs only that one line.
- **Brackets:** All games lists every division by start time, with days and a search for a team or court. While the tournament is on it is the first thing Brackets shows, on today's date. A single division shows its bracket by round, with lines from game to game (red follows the picked team's wins), or its schedule. Divisions where no game leads to another are pools and show standings.
- **Addresses:** every tab has its own (`/#brackets`, `/#finals`, `/#gyms`, `/#picnic`, `/#shuttles`, `/#rules`), and the phone's Back button goes back to Home. `/?team=Hamilton%20Eagles` opens on a team; the share button on the team card makes that link.
- **Language:** a phone set to Serbian opens in Serbian the first time. After that the person's choice wins.
- **Dress rehearsal:** `/?rehearse=2027-06-11T13:00` shows the guide as it would look at that Chicago time, with later results hidden. Nothing is changed in the sheet.

## How the site gets its data

1. The page shows the saved copy in `data/` straight away.
2. It then reads the Games and Teams tabs through `/gs/` and swaps in the live data. The status line at the very bottom of the page says which one you're looking at, with a Refresh scores button next to it.
3. Between `TOURNEY_START` and `TOURNEY_END` it checks again every minute. Outside those dates it checks once when the page opens; the Refresh button checks on demand.
4. If the sheet can't be reached, the page keeps what it has and says so at the top, with the time the scores were saved. On Wi-Fi that hangs, `sw.js` waits 6 seconds for the scores (4 for the page) and then uses the saved copy, marked so it is never called live.

For step 2 to work, the sheet must be shared as **Anyone with the link: Viewer**.

## Install button and score alerts

**Install:** the Home tab has a card right under "Follow a team" with **Install the app** and **Score alerts**. On Android and desktop Chrome or Edge, Install opens the browser's own install prompt in one tap. On iPhone and iPad it opens the 3-tap guide (Share, Add to Home Screen, Add). Inside Instagram, Facebook and similar apps it explains how to open the real browser first. The button disappears once the app is installed. The footer's Get the app button and the `/install` QR code still work.

**Score alerts:** people tick any teams in any division, plus what to get (all on by default): a reminder 1 hour before each of their teams' games with the gym, address and court (tap it for directions), the final score, a moved game, every championship and consolation final in every division (finals that start at the same time come in one alert), ceremonies and gatherings with shuttle times, and organizer announcements and countdown updates. Only the team alerts need teams picked: someone who turns alerts on without picking a team still gets the finals, gatherings, announcements and updates. A followed team's game makes two alerts: the reminder and the final score. Nothing for scores in progress. No account: choices stay on the phone and go to the server with the phone's push address. Android works in the browser. iPhone and iPad need the installed app (iOS 16.4 or newer), and the sheet sends people to install first.

How it works:
- `push-watch` (scheduled, every minute) reads the Games and Teams tabs straight from Google, every minute between `TOURNEY_START` and `TOURNEY_END` and every 10 minutes the rest of the year. It compares the sheet with the last check (kept in Netlify Blobs) and finds new results, corrected scores, schedule changes and newly set games.
- `push-send-background` sends each update only to phones that follow one of its teams, in the phone's language (English, Serbian Latin or Cyrillic). It removes phones that uninstalled.
- A first check, a replaced schedule, or a huge batch of changes (for example pasting the real 2027 games) is taken as the new starting point without sending anything, so nobody gets 100 alerts at once.
- Reminders come from the time, not from a change: each check looks for games and gatherings that start in 30 to 60 minutes and haven't been reminded yet. A moved game gets a new reminder that replaces the old one on the phone. They need three extra tabs (below). A game or gathering without a real date, time and place with its address gets no reminder; nothing is guessed. The organizer page lists what is missing.
- Signing up stays honest (the same fix as the HRSOC app): when a phone's push service says an address is gone, the server forgets it and remembers that it's gone. Each time the app opens it asks the server about its address, makes a new one if it's gone, signs up again if the server forgot it, and shows "Alerts stopped reaching this phone" with a button when that fails, instead of a bell that says on. The service worker also moves a phone's teams when the browser changes the address by itself. The organizer page lists the signed-up devices (kind, language, number of teams, last check-in; no names).
- `push-api` handles subscribing, the test alert, the sign-up check, and the organizer actions. `/api/push/dryrun` takes made-up games and a made-up time and returns the alerts that would go out, in every language, without sending or saving anything (for testing a preview).

**Sheet tabs for reminders.** Add these tabs to the results sheet, with the header row exactly as shown. They can be filled in any time; the server reads them every 10 minutes, and no new deploy is needed.

| Tab | Columns | Example row |
|---|---|---|
| Days | Day, Date | Fri, 6/11/2027 (one row for each Day used on the Games tab, plus Thu for gatherings) |
| Places | Code, Name, Address, Entrance, Name (Serbian), Entrance (Serbian) | WHS, Washington High School, 1 Main St, Chicago, IL 60631, Door 8 |
| Events | Date, Start, End, Event (English), Event (Serbian), Place, Details (English), Details (Serbian), Shuttle (English), Shuttle (Serbian) | 6/10/2027, 7:00 PM, 11:00 PM, Welcome party, Večer dobrodošlice, GROUNDS, … |
| Updates | Send date, Send time, Title (English), Message (English), Title (Serbian), Message (Serbian), Approved, Days from start | 1/17/2027, 6:00 PM, … , Yes, (blank) |

**Countdown updates** (Updates tab): each row goes to every phone with announcements on, at its send date and time (Chicago; 6:00 PM when the time is blank), once. A row goes out only when Approved says Yes and nothing in it is still a gap in [square brackets]; an approved row with a gap is listed on the organizer page instead. If a check is missed, a row still goes out up to 6 hours late, never later, so rows added for past dates stay quiet. Serbian columns blank: Serbian phones get the English text.

**Tournament week** (Updates tab, "Days from start"): leave Send date blank and write a number of days from the first date on the Days tab (-6 … 0 … 2), or Last / Last+1 for the last date and the day after. The whole week moves by itself when the Days tab changes; with no dates there, those rows wait. Never more than one update a day: if two rows land on the same date, only the first goes.

**Languages** (Stevo, Dec 30): game reminders, final scores, finals and new champions are in English on every phone. Updates, daily messages, facts, news and gatherings carry English first and then Serbian in Latin letters, in one message, whatever language the phone picked; a row or news line with no Serbian goes in English only. A tapped update opens the guide with the whole text (the service worker keeps it in the phone's own cache), since phones cut long alerts short.

**The bell** (Dec 30, like the HRSOC app): a bell next to the share button shows how many alerts this phone hasn't opened, and the app's icon shows the same number where the phone allows it (iPhone, Windows, Mac; Android shows its own dot). The service worker keeps the list in the phone's own cache: newest first, at most 40, for 30 days; a corrected score replaces the old one. Opening an alert, from the phone's screen or from the list in the Score alerts sheet, marks it read; Mark all read clears the rest; swiping it away doesn't. Each phone starts at zero.

**What rides along with every update:** today's gatherings from the Events tab (those still to come), "What's changed" since the last update (a new, moved or removed event; a new address or entrance in the Places tab; a change counts only when two sheet reads 10 minutes apart both show it), and approved lines from the News tab (News (English), News (Serbian), Approved; each line goes once). If an update's own text isn't ready and no fact is left, a short "latest news" message goes only when there is something of these to say.

| Facts | Fact (English), Fact (Serbian), Approved, Source | The 2023 champions…, …, Yes, nba.com/… |

**Facts** (Facts tab): when an update's date comes and its row isn't ready (not marked Yes, or still has a [gap]), the next approved fact that hasn't gone out yet is sent instead, as "Did you know?". Each fact goes out once, ever. With no approved fact left, nothing goes that week. Source is never sent.

The Places Code is the first word of the Games tab's Court column ("WHS 1" → WHS). The Cathedral grounds are built in as GROUNDS. The Places tab also adds the gyms to the Gyms page and turns their court chips into direction buttons. Serbian columns are optional; when one is blank, Serbian readers see the English text.
- The push keys (VAPID) are made on first use and kept in Netlify Blobs; nothing to set up.

**Organizer key (one-time):** announcements, the subscriber count and the manual sheet check need an environment variable `ANNOUNCE_KEY` in Netlify (Site configuration > Environment variables, scope Functions), then a redeploy. Pick a long passphrase and share it only with organizers. Then open `https://snf2027.netlify.app/announce.html`, enter the key, and send. Without the key, everything else (score alerts, test alerts) works.

The sheet ID is in three places that must match: `SHEET_ID` in `index.html`, `_redirects`, and `SHEET_ID` in `netlify/push-lib/notify.mjs`. The tournament dates are also in `notify.mjs`. `tests/test-push.js` checks that they match.

## Sheet check (for the scoring lead)

Open the site with `?check` at the end of the address (for example `https://snf2027.netlify.app/?check`). A card at the top of Brackets lists every row the site can't use, with the game ID and what to fix: a misspelled team, one score only, a tie, a bad link. Nicknames that point to exactly one team in that division are accepted; anything else is listed, never guessed.

## Before the tournament: what to fill in

Everything below is marked `TEMPLATE` in `index.html`.

| What | Where | Now |
|---|---|---|
| Practice tag | `PRACTICE` in `index.html` | `true`: shows "Practice mode — 2026 games loaded for testing" on Home and a 2026 label on Brackets and Finals. Set to `false` when the real 2027 games are in. |
| Dates | `TOURNEY_START`, `TOURNEY_END`, `COUNTDOWN_AT`, `EVENT_END` | June 10–13, 2027 (from snfchicago.com). The Friday and Saturday chip labels are `fri_full` and `sat_full` in `I18N`. |
| The sheet | `SHEET_ID` in `index.html`, the ID in `_redirects`, and `SHEET_ID` in `netlify/push-lib/notify.mjs` | The test copy with 2026 games. All three must match. |
| Gyms | The sheet's Places tab (or `LOCS` and `LOC_ALIAS`) | Only the Cathedral grounds. Each gym added turns its court chips into direction buttons, the "tap a gym" hints appear by themselves, and game reminders can name the gym. |
| Reminders | The sheet's Days and Events tabs | Not there yet: no reminders until Days has the 2027 dates. |
| Hotels and shuttles | `ROUTES`, `HOTEL_CITY` | Empty; the tab links to snfchicago.com/lodging until routes are set. |
| Picnic and food, rules | `I18N` keys `soc_soon`, `rules_note` | Placeholders; the Picnic tab links to snfchicago.com/weekend-schedule. |
| Saved copy | `data/games.csv`, `data/teams.csv` | 2026 games. Replace with a CSV download of the 2027 Games and Teams tabs. |
| Offline cache | `VER` in `sw.js` | `snf27-v22`. Bump it on every deploy so phones pick up the new version. |

## Tests

Run from the repo folder after `npm install`, all at once with `npm test`, or one by one:

```
node tests/test-engine.js     # 39 checks: the sheet engine against all 167 games of 2026
node tests/test-site.js       # 199 checks: the 2027 page in all three languages, countdown, video (including reopening the app), look
node tests/test-offline.js    # 33 checks: offline and the service worker
node tests/test-swipe.js      # 27 checks: swiping and arrow keys between tabs
node tests/test-a11y.js       # 58 checks: accessibility and the 2026 audit fixes
node tests/test-push.js       # 46 checks: score alerts on the server: what changed, who gets it, the wording in 3 languages
node tests/test-alerts.js     # 54 checks: the Install button and the Score alerts sheet on Android, iPhone and other browsers
node tests/test-gameday.js    # 61 checks: next game, on now, all games, search, rounds, tab addresses, team links, saved scores never called live
```

Each prints `✅ N passed, 0 failed` and exits 0 when everything is right.

`test-site.js` covers: the loading message before data; every division and game in bracket and schedule views; all 17 finals matching the 2026 champions and consolation champions; HRSOC Chicago at 35 games and 20–13; the Plum Serbs 48–41 correction; W/L for games won without a score; the `?check` card catching a misspelled team; live sync replacing the saved copy and a changed score flipping a title; a failed sync keeping the saved games; no 2026 venue or dates left; directions to the Cathedral; court chips staying plain until their gym is listed; the team picker using the Club column; no 12-hour times or English left in Serbian; team and division names staying Latin in Cyrillic.

`tests/fixtures/` holds the complete 2026 tournament in the 2027 format and what the 2026 site decided for every game. Converting it turned up two games (SM-35 and PA-21) whose teams were in the opposite slots from their bracket lines; the fixtures and the sheet use the corrected links.

## How the engine decides things

- **Teams:** an exact name from the Teams tab, or a nickname that points to exactly one team in that game's division.
- **Winners:** the higher score, or A/B in Winner (no score) when there is no score.
- **Advancing:** a blank team cell is filled from the game named in another row's Winner goes to / Loser goes to. A typed team that disagrees with the bracket is kept and reported.
- **Bracket side:** win and you advance; lose your opening game and you go to the consolation side, which has its own final. A division where no game leads to another is a pool, shown with standings.

## Weekly check of snfchicago.com

`watch/snapshot.py` prints the visible text of every page on snfchicago.com plus the photos, videos and PDFs it uses. `watch/snfchicago.txt` is the last copy that was brought into this guide. Once a week a scheduled Claude task runs the script, compares, and when snfchicago.com has something new (schedule, lodging, sponsors, a new photo or video), adds it here in all three languages, runs the tests, pushes, and updates `watch/snfchicago.txt`. When nothing changed it stops without touching the repo.

## Netlify credits

The free plan has 300 credits a month for all sites on the account together, and they start over with each billing cycle. A production deploy (every push or merge to `main`) costs 15; previews are free. Visitors, the score relay and the alert checks use the rest. When the credits run out, Netlify takes **every** site on the account offline until the next cycle.

- Put several changes in one merge instead of many small ones, and go into the tournament with a fresh month and no unneeded deploys.
- During the tournament the page reads the games once a minute only while it is on screen, and the team list every 10 minutes (`syncNow(true)`). The Refresh button always reads both.

## License

The code is open source under the [Apache License 2.0](LICENSE). The tournament logo, video, photo and the text from snfchicago.com belong to their owners and aren't covered. The details are in [NOTICE](NOTICE).

Everyone taking part is asked to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
