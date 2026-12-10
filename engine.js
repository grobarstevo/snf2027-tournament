/* ============================================================================
   SNF 2027 results engine
   ----------------------------------------------------------------------------
   Reads the results Google Sheet (Games + Teams tabs, one row per game) and
   turns it into a resolved tournament: every game's teams, scores, winner,
   which side of the bracket it is on, and a list of problems for a person to
   fix. Nothing is guessed: a cell the engine cannot read with certainty is
   reported, never silently "corrected".

   Sheet columns it expects (Games tab, header row first; order does not
   matter, names do):
     Game | Division | Day | Time | Court | Team A | Team B | Score A |
     Score B | Winner (no score) | Winner goes to | Loser goes to
   Teams tab:
     Official name | Club | Nicknames (comma-separated)

   Usage:
     var t = SNFEngine.build(gamesCsvText, teamsCsvText);
     t.divisions   -> [{name, games:[...], hasBracket}]
     t.games       -> every game, resolved
     t.byId        -> game id -> game
     t.teams       -> official name -> {club, nicknames}
     t.problems    -> [{game, field, message}]
   Works in the browser (window.SNFEngine) and in Node (module.exports).
   ========================================================================== */
(function (root) {
  "use strict";

  /* ---------- CSV ---------- */
  function csvRows(text) {
    var rows = [], row = [], cell = "", q = false, i, c;
    text = String(text || "").replace(/^﻿/, "");
    for (i = 0; i < text.length; i++) {
      c = text.charAt(i);
      if (q) {
        if (c === '"') { if (text.charAt(i + 1) === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text.charAt(i + 1) === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    /* sheet text ends up in the page: strip markup characters at the source */
    return rows.map(function (r) { return r.map(function (v) { return v.replace(/[<>]/g, "").trim(); }); })
               .filter(function (r) { return r.some(function (v) { return v !== ""; }); });
  }

  /* Read a tab into objects keyed by normalised header names. */
  function table(text, required) {
    var rows = csvRows(text);
    if (!rows.length) return { rows: [], missing: required.slice() };
    var head = rows[0].map(hkey), missing = required.filter(function (h) { return head.indexOf(h) < 0; });
    var out = rows.slice(1).map(function (r, n) {
      var o = { _row: n + 2 };
      head.forEach(function (h, j) { if (h) o[h] = r[j] == null ? "" : r[j]; });
      return o;
    });
    return { rows: out, missing: missing };
  }
  function hkey(h) { return String(h || "").toLowerCase().replace(/[^a-z]/g, ""); }
  var H = { game: "game", div: "division", day: "day", time: "time", court: "court",
            a: "teama", b: "teamb", sa: "scorea", sb: "scoreb", nsw: "winnernoscore",
            wto: "winnergoesto", lto: "losergoesto",
            name: "officialname", club: "club", nick: "nicknamescommaseparated", nick2: "nicknames" };
  var LABEL = { game: "Game", division: "Division", teama: "Team A", teamb: "Team B", scorea: "Score A", scoreb: "Score B", officialname: "Official name" };

  /* ---------- names ---------- */
  function nrm(s) {
    return String(s || "").toUpperCase().replace(/[–—-]/g, " ")
      .replace(/\bST\.?\s/g, "ST ").replace(/[^A-Z0-9& ]/g, " ").replace(/\s+/g, " ").trim();
  }

  function buildTeams(teamText, problems, missingCols) {
    var t = table(teamText, [H.name]), teams = {}, byNorm = {}, nick = {};
    t.missing.forEach(function (h) { problems.push({ game: "", field: "Teams tab", message: "Missing column: " + (LABEL[h] || h) }); missingCols.push("Teams: " + (LABEL[h] || h)); });
    t.rows.forEach(function (r) {
      var name = r[H.name]; if (!name) return;
      if (byNorm[nrm(name)]) { problems.push({ game: "", field: "Teams row " + r._row, message: "\"" + name + "\" is listed twice" }); return; }
      var list = String(r[H.nick] || r[H.nick2] || "").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
      teams[name] = { club: r[H.club] || name, nicknames: list };
      byNorm[nrm(name)] = name;
      list.forEach(function (x) { (nick[nrm(x)] = nick[nrm(x)] || []).push(name); });
    });
    return { teams: teams, byNorm: byNorm, nick: nick };
  }

  /* Exact official name, else a Teams-tab nickname that points to exactly one
     team playing in this division. Nothing else is accepted: "Hamilton" in a
     division with Hamilton Eagles 1, 2 and 3 is reported, never guessed. */
  function matchTeam(raw, divTeams, T, div) {
    if (!raw) return { name: null };
    var n = nrm(raw);
    if (T.byNorm[n]) return { name: T.byNorm[n] };
    var owners = T.nick[n] || [];
    var local = owners.filter(function (o) { return divTeams[o]; });
    if (local.length === 1) return { name: local[0], via: raw };
    if (local.length > 1) return { name: null, why: "\"" + raw + "\" could be " + local.join(" or ") };
    if (owners.length) return { name: null, why: "\"" + raw + "\" is a nickname of " + owners.join(" / ") + ", who " + (owners.length > 1 ? "don't" : "doesn't") + " play in " + div };
    return { name: null, why: "\"" + raw + "\" is not on the Teams tab" };
  }

  /* ---------- links ---------- */
  function parseLink(s) {
    s = String(s || "").trim();
    if (!s || /^out$/i.test(s)) return null;
    if (/^champion$/i.test(s)) return { kind: "champion" };
    if (/^consolation\s+champion$/i.test(s)) return { kind: "consolation" };
    var m = s.toUpperCase().match(/^([A-Z0-9]+-\d+)\s*\(?\s*([AB])\s*\)?$/);
    return m ? { kind: "game", id: m[1], slot: m[2] } : { kind: "bad", raw: s };
  }
  function num(v) {
    v = String(v == null ? "" : v).trim();
    if (v === "") return null;
    return /^\d{1,3}$/.test(v) ? Number(v) : NaN;
  }

  /* ---------- build ---------- */
  function build(gamesText, teamsText) {
    var problems = [], missingCols = [], T = buildTeams(teamsText, problems, missingCols);
    var g = table(gamesText, [H.game, H.div, H.a, H.b, H.sa, H.sb]);
    g.missing.forEach(function (h) { problems.push({ game: "", field: "Games tab", message: "Missing column: " + (LABEL[h] || h) }); missingCols.push("Games: " + (LABEL[h] || h)); });
    function bad(game, field, message) { problems.push({ game: game, field: field, message: message }); }

    var games = [], byId = {}, divTeams = {};
    /* first pass: division team sets from exact names, so nicknames can be scoped */
    g.rows.forEach(function (r) {
      var d = r[H.div] || ""; divTeams[d] = divTeams[d] || {};
      [r[H.a], r[H.b]].forEach(function (x) { var e = T.byNorm[nrm(x)]; if (e) divTeams[d][e] = 1; });
    });
    g.rows.forEach(function (r) {
      var id = String(r[H.game] || "").toUpperCase().trim();
      if (!id) { if (r[H.a] || r[H.b] || r[H.sa] || r[H.sb]) bad("row " + r._row, "Game", "Row has no Game ID"); return; }
      if (byId[id]) { bad(id, "Game", "Game ID used twice (rows " + byId[id].row + " and " + r._row + ")"); return; }
      var d = r[H.div] || "";
      var o = { id: id, row: r._row, div: d, day: r[H.day] || "", time: r[H.time] || "", court: r[H.court] || "",
                typedA: r[H.a] || "", typedB: r[H.b] || "", a: null, b: null,
                sa: num(r[H.sa]), sb: num(r[H.sb]), noScoreWinner: String(r[H.nsw] || "").trim().toUpperCase(),
                wto: parseLink(r[H.wto]), lto: parseLink(r[H.lto]), feeds: { A: null, B: null },
                winner: null, loser: null, stage: "", status: "scheduled" };
      ["a", "b"].forEach(function (s) {
        var typed = s === "a" ? o.typedA : o.typedB;
        var m = matchTeam(typed, divTeams[d] || {}, T, d);
        o[s] = m.name;
        if (typed && !m.name) bad(id, "Team " + s.toUpperCase(), m.why);
        if (m.via) o["nick" + s.toUpperCase()] = m.via;
      });
      if (isNaN(o.sa) || isNaN(o.sb)) { bad(id, "Score", "Scores must be whole numbers"); o.sa = isNaN(o.sa) ? null : o.sa; o.sb = isNaN(o.sb) ? null : o.sb; }
      if ((o.sa == null) !== (o.sb == null)) bad(id, "Score", "Only one score is filled in");
      if (o.sa != null && o.sb != null && o.sa === o.sb) bad(id, "Score", "Tied score " + o.sa + "–" + o.sb + " (basketball has no ties)");
      if (o.noScoreWinner && o.noScoreWinner !== "A" && o.noScoreWinner !== "B") bad(id, "Winner (no score)", "Must be A or B");
      if (o.noScoreWinner && o.sa != null && o.sb != null) bad(id, "Winner (no score)", "Filled in although the game has a score");
      [["wto", "Winner goes to"], ["lto", "Loser goes to"]].forEach(function (k) {
        if (o[k[0]] && o[k[0]].kind === "bad") { bad(id, k[1], "Can't read \"" + o[k[0]].raw + "\" (use a game and slot, e.g. 40-09 B)"); o[k[0]] = null; }
      });
      games.push(o); byId[id] = o;
    });

    /* links: each target slot is fed by exactly one source */
    games.forEach(function (o) {
      [["wto", "W"], ["lto", "L"]].forEach(function (k) {
        var l = o[k[0]]; if (!l || l.kind !== "game") return;
        var t = byId[l.id];
        if (!t) { bad(o.id, k[0] === "wto" ? "Winner goes to" : "Loser goes to", "Game " + l.id + " does not exist"); return; }
        if (t.div !== o.div) bad(o.id, k[0] === "wto" ? "Winner goes to" : "Loser goes to", "Points into another division (" + t.div + ")");
        if (t.feeds[l.slot]) { bad(t.id, "Team " + l.slot, "Slot is fed by both " + t.feeds[l.slot].from + " and " + o.id); return; }
        t.feeds[l.slot] = { from: o.id, type: k[1] };
      });
    });

    /* results + advancement, repeated until nothing changes */
    function decide(o) {
      if (!o.a || !o.b) return false;
      var w = null;
      if (o.sa != null && o.sb != null && o.sa !== o.sb) w = o.sa > o.sb ? "a" : "b";
      else if (o.noScoreWinner === "A") w = "a";
      else if (o.noScoreWinner === "B") w = "b";
      if (!w) return false;
      o.winner = o[w]; o.loser = o[w === "a" ? "b" : "a"];
      o.status = (o.sa != null && o.sb != null) ? "final" : "final-no-score";
      return true;
    }
    var changed = true, guard = 0;
    while (changed && guard++ < 50) {
      changed = false;
      games.forEach(function (o) {
        ["A", "B"].forEach(function (S) {
          var f = o.feeds[S], s = S.toLowerCase(); if (!f) return;
          var src = byId[f.from]; if (!src || !src.winner) return;
          var team = f.type === "W" ? src.winner : src.loser;
          if (o[s] === team) return;
          if (o[s] && o[s] !== team) {
            if (!o["_warned" + S]) { bad(o.id, "Team " + S, "Typed \"" + o[s] + "\" but " + (f.type === "W" ? "the winner" : "the loser") + " of " + src.id + " is " + team); o["_warned" + S] = 1; }
            return;   /* a person's typed name wins, but is reported */
          }
          o[s] = team; o["advanced" + S] = true; changed = true;
        });
        if (!o.winner && decide(o)) changed = true;
      });
    }

    /* stages */
    var consol = {};
    games.forEach(function (o) { if ((o.feeds.A && o.feeds.A.type === "L") || (o.feeds.B && o.feeds.B.type === "L")) consol[o.id] = 1; });
    changed = true; guard = 0;
    while (changed && guard++ < 50) {
      changed = false;
      games.forEach(function (o) {
        if (consol[o.id]) return;
        var fa = o.feeds.A, fb = o.feeds.B;
        var fromC = [fa, fb].filter(Boolean).every(function (f) { return f.type === "W" && consol[f.from]; });
        if ((fa || fb) && fromC) { consol[o.id] = 1; changed = true; }
      });
    }
    var linked = {};
    games.forEach(function (o) { if (o.wto || o.lto || o.feeds.A || o.feeds.B) linked[o.div] = 1; });
    games.forEach(function (o) {
      if (o.wto && o.wto.kind === "champion") o.stage = "championship";
      else if (o.wto && o.wto.kind === "consolation") o.stage = "consolation-final";
      else if (!linked[o.div]) o.stage = "pool";
      else if (consol[o.id]) o.stage = "consolation";
      else if (o.lto) o.stage = "opening";
      else if (!o.feeds.A && !o.feeds.B) o.stage = "pool";
      else o.stage = "winners";
    });

    /* the same team twice at one time */
    var seen = {};
    games.forEach(function (o) {
      [o.a, o.b].forEach(function (t) {
        if (!t || !o.day || !o.time) return;
        var k = o.div + "|" + t + "|" + o.day + "|" + o.time;
        if (seen[k]) bad(o.id, "Time", t + " also plays " + seen[k] + " at " + o.day + " " + o.time); else seen[k] = o.id;
      });
    });

    /* divisions in sheet order */
    var divs = [], dix = {};
    games.forEach(function (o) {
      if (!dix[o.div]) { dix[o.div] = { name: o.div, games: [], hasBracket: !!linked[o.div] }; divs.push(dix[o.div]); }
      dix[o.div].games.push(o);
    });
    games.forEach(function (o) { delete o._warnedA; delete o._warnedB; });
    return { games: games, byId: byId, divisions: divs, teams: T.teams, problems: problems, missingColumns: missingCols };
  }

  var api = { build: build, csvRows: csvRows, nrm: nrm };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SNFEngine = api;
})(typeof window !== "undefined" ? window : this);
