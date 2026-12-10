#!/usr/bin/env node
/* SNF 2027 results engine tests.  Run:  node tests/test-engine.js
   The fixtures are the complete 2026 tournament (167 games, 48 teams) in the
   2027 sheet format, plus what the 2026 site decided for every game.         */
const fs = require("fs"), path = require("path");
const E = require(path.join(__dirname, "..", "engine.js"));
const FX = path.join(__dirname, "fixtures");
const GAMES = fs.readFileSync(path.join(FX, "2026-games.csv"), "utf8");
const TEAMS = fs.readFileSync(path.join(FX, "2026-teams.csv"), "utf8");
const EXP = JSON.parse(fs.readFileSync(path.join(FX, "2026-expected.json"), "utf8"));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("  ❌ " + m); } };

/* helpers to edit the CSV like a person editing the sheet */
const rows = () => E.csvRows(GAMES);
const toCsv = rs => rs.map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(",")).join("\n");
const COL = { a: 5, b: 6, sa: 7, sb: 8, nsw: 9, wto: 10, lto: 11 };
function edit(fn) { const rs = rows(); fn(rs, id => rs.find(r => r[0] === id)); return toCsv(rs); }

/* 1. the full 2026 sheet reproduces every 2026 result */
{
  const t = E.build(GAMES, TEAMS);
  ok(t.games.length === 167, "167 games read (got " + t.games.length + ")");
  ok(Object.keys(t.teams).length === 48, "48 teams read");
  ok(t.divisions.length === 12, "12 divisions (got " + t.divisions.length + ")");
  ok(t.problems.length === 0, "no problems on the clean 2026 sheet: " + JSON.stringify(t.problems.slice(0, 3)));
  let bad = [];
  for (const id in EXP) {
    const g = t.byId[id], e = EXP[id];
    if (!g || g.a !== e.a || g.b !== e.b || g.winner !== e.winner) bad.push(id + " got " + (g && [g.a, g.b, g.winner].join("/")) + " want " + [e.a, e.b, e.winner].join("/"));
  }
  ok(bad.length === 0, "every game matches 2026 (" + bad.length + " differ): " + bad.slice(0, 3).join(" | "));
  ok(t.byId["SM-33"].winner === "Plum Serbs" && t.byId["SM-33"].sb === 48, "Plum Serbs 48–41 correction carried into the sheet");
}

/* 2. pre-tournament sheet: later-round team cells blank, scores typed as games end
      -> the engine fills every later-round team from the links alone */
{
  const t0 = E.build(GAMES, TEAMS);
  const fed = new Set(t0.games.filter(g => g.feeds.A || g.feeds.B).map(g => g.id));
  const blank = edit(rs => rs.slice(1).forEach(r => { if (fed.has(r[0])) { const g = t0.byId[r[0]]; if (g.feeds.A) r[COL.a] = ""; if (g.feeds.B) r[COL.b] = ""; } }));
  const t = E.build(blank, TEAMS);
  let bad = [];
  for (const id in EXP) { const g = t.byId[id], e = EXP[id]; if (g.a !== e.a || g.b !== e.b || g.winner !== e.winner) bad.push(id); }
  ok(fed.size >= 70, "a real share of games are link-fed (" + fed.size + ")");
  ok(bad.length === 0, "teams rebuilt from links for every game (" + bad.length + " differ): " + bad.slice(0, 5).join(", "));
  ok(t.problems.length === 0, "no problems with blank later rounds");
}

/* 3. before any scores: nothing advances, nothing is invented */
{
  const t0 = E.build(GAMES, TEAMS);
  const fresh = edit(rs => rs.slice(1).forEach(r => { r[COL.sa] = ""; r[COL.sb] = ""; r[COL.nsw] = ""; const g = t0.byId[r[0]]; if (g.feeds.A) r[COL.a] = ""; if (g.feeds.B) r[COL.b] = ""; }));
  const t = E.build(fresh, TEAMS);
  ok(t.games.every(g => !g.winner), "no winners before any score");
  ok(t.games.filter(g => g.feeds.A || g.feeds.B).every(g => (!g.feeds.A || !g.a) && (!g.feeds.B || !g.b)), "later rounds stay empty");
  ok(t.problems.length === 0, "an empty schedule has no problems");
}

/* 4. stages: the 40 & Over example from the guide */
{
  const t = E.build(GAMES, TEAMS), s = id => t.byId[id].stage;
  ok(["40-01", "40-02", "40-03", "40-04"].every(id => s(id) === "opening"), "40-01..04 are opening games");
  ok(["40-06", "40-07"].every(id => s(id) === "consolation"), "40-06, 40-07 consolation side");
  ok(s("40-11") === "consolation-final" && s("40-10") === "championship", "40-10 championship, 40-11 consolation final");
  ok(["40-05", "40-08", "40-09"].every(id => s(id) === "winners"), "40-05, 40-08, 40-09 winners side");
  ok(s("WO-01") === "pool" && s("WO-07") === "championship", "Women: pool games + championship");
  ok(t.divisions.find(d => d.name === "Wee Wee").games.every(g => g.stage === "pool" && !g.winner), "Wee Wee: unscored pool games");
  const champs = t.games.filter(g => g.stage === "championship").length;
  ok(champs === 11, "11 championship games (every division but Wee Wee), got " + champs);
}

/* 5. nicknames: matched within the division, ambiguity and typos flagged */
{
  const messy = edit((rs, row) => {
    row("SM-13")[COL.b] = "Hamilton 2";           // nickname, unique
    row("SM-02")[COL.a] = "united serbs";         // nickname, lower case
    row("JB-06")[COL.b] = "St Sava MKE";          // nickname from 2026
    row("SM-09")[COL.b] = "Klivlendski Vanzemalici"; // typo from the 2026 sheet
    row("PA-02")[COL.a] = "Hamilton";             // Pee Wee A has Hamilton Eagles 1, 2 and 3
    row("WO-01")[COL.b] = "Hamilton";             // Women has only Hamilton Eagles
  });
  const t = E.build(messy, TEAMS);
  ok(t.byId["SM-13"].b === "Hamilton Eagles 2", "\"Hamilton 2\" → Hamilton Eagles 2");
  ok(t.byId["SM-02"].a === "United Serbs – Milwaukee", "\"united serbs\" → United Serbs – Milwaukee");
  ok(t.byId["JB-06"].b === "St Sava Milwaukee", "\"St Sava MKE\" → St Sava Milwaukee");
  ok(t.byId["WO-01"].b === "Hamilton Eagles", "\"Hamilton\" in Women → Hamilton Eagles");
  ok(t.problems.some(p => p.game === "SM-09" && /not on the Teams tab/.test(p.message)), "typo flagged, not guessed");
  ok(t.problems.some(p => p.game === "PA-02"), "\"Hamilton\" in Pee Wee A flagged");
  ok(!t.byId["SM-09"].b && !t.byId["PA-02"].a, "flagged names are left empty, not guessed");
}

/* 6. sheet mistakes are reported with the game and the column */
{
  const broken = edit((rs, row) => {
    row("40-01")[COL.sb] = "";                    // one score only
    row("40-02")[COL.sa] = "25";                  // tie 25-25
    row("40-03")[COL.sa] = "4O";                  // letter O instead of zero
    row("40-04")[COL.wto] = "40-99 B";            // link to a game that doesn't exist
    row("40-05")[COL.wto] = "40-08 A";            // 40-08 A is already fed by 40-03
    row("IB-16")[COL.a] = "Denver Serbs";         // typed a team that didn't win its way there
    row("JB-05")[COL.nsw] = "C";                  // only A or B
    rs.push(rs.find(r => r[0] === "WW-08").slice());  // duplicate Game ID
  });
  const t = E.build(broken, TEAMS), has = (id, re) => t.problems.some(p => p.game === id && re.test(p.message));
  ok(has("40-01", /Only one score/), "one score only");
  ok(has("40-02", /Tied/), "tie");
  ok(has("40-03", /whole numbers/), "letter in a score");
  ok(has("40-04", /does not exist/), "link to a missing game");
  ok(has("40-08", /fed by both/), "slot fed twice");
  ok(has("IB-16", /Typed "Denver Serbs"/) || has("IB-16", /also plays/), "typed team disagrees with the bracket");
  ok(has("JB-05", /Must be A or B/), "bad Winner (no score)");
  ok(has("WW-08", /used twice/), "duplicate Game ID");
}

/* 7. header names, not positions: columns can be in any order */
{
  const rs = rows(), order = [11, 0, 5, 6, 1, 2, 3, 4, 7, 8, 9, 10];
  const t = E.build(toCsv(rs.map(r => order.map(i => r[i]))), TEAMS);
  ok(t.games.length === 167 && t.problems.length === 0 && t.byId["40-10"].winner === "Slivoliers", "reordered columns still read correctly");
  const t2 = E.build(GAMES.replace("Score A", "Points A"), TEAMS);
  ok(t2.problems.some(p => /Missing column: Score A/.test(p.message)), "a renamed column is reported by its sheet name");
  ok(t2.missingColumns.join() === "Games: Score A", "missingColumns names the column so the site can refuse the data");
  ok(t.missingColumns.length === 0, "no missing columns on a good sheet");
}

/* 8. markup in a cell never reaches the page */
{
  const t = E.build(edit((rs, row) => { row("40-01")[COL.a] = "<img src=x onerror=alert(1)>"; }), TEAMS);
  ok(t.problems.every(p => !/[<>]/.test(p.message)) && t.games.every(g => !/[<>]/.test(g.typedA)), "angle brackets stripped from sheet text");
}

console.log("\n" + (fail ? "❌ " : "✅ ") + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
