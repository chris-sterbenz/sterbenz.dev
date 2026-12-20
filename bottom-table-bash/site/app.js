{
  // A small live data layer: reads the results feed, works out each number on first use,
  // redraws when the width changes, and checks the feed again every minute.
  const raw = {},
    loaders = {},
    calcs = {},
    cache = {},
    draws = {};
  let failed = false,
    ready = false;
  const dash = {
    loader: (id, o) => {
      loaders[id] = o;
    },
    calc: (id, o) => {
      calcs[id] = o;
    },
    draw: (name, fn) => {
      draws[name] = fn;
    },
    data: (id) => {
      if (failed) return { status: "error", data: [] };
      if (!ready) return { status: "loading", data: [] };
      if (!(id in cache)) {
        try {
          const inputs = calcs[id] ? calcs[id].inputs.map(dash.data) : [];
          const bad = inputs.find((g) => g.status !== "ok");
          if (bad) return bad;
          cache[id] = calcs[id]
            ? calcs[id].fn(...inputs.map((g) => g.data))
            : loaders[id].fn({ answer: { values: raw[id] } });
        } catch (error) {
          console.warn(`Couldn't work out ${id}:`, error);
          cache[id] = error;
        }
      }
      if (cache[id] instanceof Error) return { status: "error", data: [] };
      return { status: "ok", data: cache[id] };
    },
  };
  const drawAll = () =>
    document
      .querySelectorAll("[data-draw]")
      .forEach((n) => draws[n.dataset.draw]?.(n));
  // Reads Fixture Download's results into rows, then works out every number the page shows.

  // The six picks, as entered on the sheet's Bottom Table Bash tab. They do not change.
  const PICKS = [
    ["Chris", "Fulham"],
    ["Nik", "Leeds"],
    ["Tim", "Sunderland"],
    ["Tommy", "Nott'm Forest"],
    ["Marmy", "Hull"],
    ["Danny", "Ipswich"],
  ];
  // Opta's predicted points and relegation chance for each club, frozen on 4 September 2026.
  const OPTA = [
    ["Arsenal", 76.08, 0.03],
    ["Man City", 71.17, 0.17],
    ["Chelsea", 60.47, 2.2],
    ["Liverpool", 59.79, 2.41],
    ["Man United", 57.62, 3.38],
    ["Newcastle", 56.24, 4.47],
    ["Brighton", 53.97, 7.21],
    ["Brentford", 53.01, 7.72],
    ["Everton", 52.04, 9.26],
    ["Aston Villa", 51.58, 10.65],
    ["Leeds", 49.78, 13.68],
    ["Bournemouth", 49.05, 14.98],
    ["Hull", 46.8, 19.85],
    ["Tottenham", 46.72, 20.14],
    ["Nott'm Forest", 45.54, 23.53],
    ["Sunderland", 44.98, 24.81],
    ["Crystal Palace", 43.55, 30.41],
    ["Ipswich", 43.52, 29.96],
    ["Fulham", 41.5, 36.59],
    ["Coventry", 41.02, 38.55],
  ];

  dash.calc("opta", {
    title: "Opta predictions",
    inputs: [],
    fn: () =>
      OPTA.map(([club, opta, relegation]) => ({ club, opta, relegation })),
  });

  dash.calc("players", {
    title: "Player scores",
    description:
      "Each pick’s played, points, points per game, 38-match pace and +/- worked out from the results, as the sheet does: points minus Opta’s total over 38 times matches played.",
    inputs: ["matches", "opta"],
    fn: (matches, opta) => {
      const pred = Object.fromEntries(opta.map((o) => [o.club, o.opta]));
      return PICKS.map(([player, club], slot) => {
        let played = 0,
          points = 0;
        for (const m of matches) {
          if (m.homeGoals === null || (m.home !== club && m.away !== club))
            continue;
          const f = m.home === club ? m.homeGoals : m.awayGoals,
            a = m.home === club ? m.awayGoals : m.homeGoals;
          played++;
          points += f > a ? 3 : f === a ? 1 : 0;
        }
        const total = pred[club];
        return {
          player,
          club,
          played,
          points,
          ppg: played ? points / played : null,
          opta: total,
          pace: played ? (points / played) * 38 : null,
          delta: points - (total / 38) * played,
          slot,
        };
      });
    },
  });

  dash.loader("matches", {
    description:
      "One row per fixture from Fixture Download, the source the sheet imports. Kickoffs are turned into UTC, and two club names are spelled as Opta spells them.",
    fn: ({ answer }) => {
      if (!answer || !answer.values)
        throw new Error("The sheet returned no rows.");
      const fix = { "Man Utd": "Man United", Spurs: "Tottenham" };
      const uk = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/London",
        hour: "2-digit",
        hourCycle: "h23",
      });
      const toUtc = (y, m, d, hh, mm) => {
        const t = Date.UTC(y, m - 1, d, hh, mm);
        const shift = (Number(uk.format(new Date(t))) - hh + 24) % 24;
        return new Date(t - shift * 3600000).toISOString();
      };
      const kickoff = (text) => {
        const p = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})/.exec(text);
        if (p) return toUtc(+p[3], +p[2], +p[1], +p[4], +p[5]);
        // The JSON feed's kickoffs arrive in UTC already.
        const iso = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(text)
          ? new Date(text)
          : null;
        return iso && !Number.isNaN(iso.getTime()) ? iso.toISOString() : null;
      };
      const known = new Set(OPTA.map(([club]) => club));
      const rows = answer.values
        .slice(1)
        .filter((r) => r[4] && r[5])
        .map((r) => {
          const score = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(r[6] || "");
          return {
            match: Number(r[0]),
            round: Number(r[1]),
            kickoff: kickoff(r[2]),
            home: fix[r[4]] || r[4],
            away: fix[r[5]] || r[5],
            homeGoals: score ? +score[1] : null,
            awayGoals: score ? +score[2] : null,
          };
        });
      // A club spelled differently from Opta's table would drop out of every
      // score without a trace, so refuse the feed instead.
      const unknown = [
        ...new Set(rows.flatMap((m) => [m.home, m.away])),
      ].filter((club) => !known.has(club));
      if (unknown.length)
        throw new Error(`Clubs not in Opta's table: ${unknown.join(", ")}`);
      return rows;
    },
  });

  dash.calc("clubs", {
    title: "Season record, all 20 clubs",
    description:
      "League table, form, splits and opponent strength worked out from each result.",
    inputs: ["matches", "opta", "players"],
    fn: (matches, opta, players) => {
      const pred = Object.fromEntries(opta.map((o) => [o.club, o.opta]));
      const owner = Object.fromEntries(players.map((p) => [p.club, p.player]));
      const mean = (a) =>
        a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
      const sum = (a) => a.reduce((s, x) => s + x, 0);
      const order = [...matches].sort((a, b) =>
        a.kickoff < b.kickoff
          ? -1
          : a.kickoff > b.kickoff
            ? 1
            : a.match - b.match,
      );
      const rows = opta.map(({ club, opta: total }) => {
        const all = order
          .filter((m) => m.home === club || m.away === club)
          .map((m) => {
            const atHome = m.home === club;
            const f = atHome ? m.homeGoals : m.awayGoals,
              a = atHome ? m.awayGoals : m.homeGoals;
            return {
              atHome,
              f,
              a,
              opp: atHome ? m.away : m.home,
              done: f !== null,
              pts: f === null ? null : f > a ? 3 : f === a ? 1 : 0,
            };
          });
        const done = all.filter((g) => g.done),
          left = all.filter((g) => !g.done),
          last = done.slice(-5);
        const points = sum(done.map((g) => g.pts)),
          gf = sum(done.map((g) => g.f)),
          ga = sum(done.map((g) => g.a));
        return {
          club,
          owner: owner[club] || null,
          played: done.length,
          won: done.filter((g) => g.pts === 3).length,
          drawn: done.filter((g) => g.pts === 1).length,
          lost: done.filter((g) => g.pts === 0).length,
          gf,
          ga,
          gd: gf - ga,
          points,
          opta: total,
          delta: points - (total / 38) * done.length,
          form: last
            .map((g) => (g.pts === 3 ? "W" : g.pts === 1 ? "D" : "L"))
            .join(""),
          formDelta: sum(last.map((g) => g.pts)) - (total / 38) * last.length,
          homePpg: mean(done.filter((g) => g.atHome).map((g) => g.pts)),
          awayPpg: mean(done.filter((g) => !g.atHome).map((g) => g.pts)),
          cleanSheets: done.filter((g) => g.a === 0).length,
          blanks: done.filter((g) => g.f === 0).length,
          oppFaced: mean(done.map((g) => pred[g.opp])),
          oppLeft: mean(left.map((g) => pred[g.opp])),
          left: left.length,
        };
      });
      rows.sort(
        (a, b) =>
          b.points - a.points ||
          b.gd - a.gd ||
          b.gf - a.gf ||
          (a.club < b.club ? -1 : 1),
      );
      return rows.map((r, i) => ({ pos: i + 1, ...r }));
    },
  });

  dash.calc("board", {
    title: "Leaderboard",
    description:
      "The sheet’s own played, points, PPG, pace and +/-, ranked, beside each club’s form and splits.",
    inputs: ["players", "clubs"],
    fn: (players, clubs) => {
      const by = Object.fromEntries((clubs || []).map((c) => [c.club, c]));
      const rows = [...players].sort((a, b) => b.delta - a.delta);
      return rows.map((p, i) => ({
        ...by[p.club],
        ...p,
        rank: i + 1,
        gap: rows[0].delta - p.delta,
      }));
    },
  });

  dash.calc("race", {
    title: "+/- after each match",
    description:
      "Running points minus Opta’s expected points, after each match a club has played.",
    inputs: ["players", "matches"],
    fn: (players, matches) =>
      players.flatMap((p) => {
        let pts = 0;
        const games = matches
          .filter(
            (m) =>
              m.homeGoals !== null && (m.home === p.club || m.away === p.club),
          )
          .sort((a, b) => (a.kickoff < b.kickoff ? -1 : 1));
        return [
          {
            player: p.player,
            n: 0,
            delta: 0,
            opponent: null,
            score: null,
            venue: null,
          },
          ...games.map((m, i) => {
            const atHome = m.home === p.club;
            const f = atHome ? m.homeGoals : m.awayGoals,
              a = atHome ? m.awayGoals : m.homeGoals;
            pts += f > a ? 3 : f === a ? 1 : 0;
            return {
              player: p.player,
              n: i + 1,
              delta: pts - (p.opta / 38) * (i + 1),
              opponent: atHome ? m.away : m.home,
              score: `${f}–${a}`,
              venue: atHome ? "home" : "away",
            };
          }),
        ];
      }),
  });

  dash.calc("ratings", {
    title: "Club strength today",
    description:
      "Points per match expected of each club: Opta’s frozen 4 September prediction counted as 20 matches, blended with results so far. The uncertainty is 1.3 points a match over the square root of that total.",
    inputs: ["clubs"],
    fn: (clubs) => {
      const optaWeight = 20;
      return (clubs || []).map((c) => ({
        club: c.club,
        rating:
          ((c.opta / 38) * optaWeight + c.points) / (optaWeight + c.played),
        sd: 1.3 / Math.sqrt(optaWeight + c.played),
      }));
    },
  });

  dash.calc("fixtures", {
    title: "Chances in the matches left",
    description:
      "Goals follow a Poisson model: 1.5 for an average home side and 1.2 away, scaled by e^(0.53 × gap in strength). That scale reproduces Opta’s 20 season totals to about 0.4 points a club.",
    inputs: ["matches", "ratings"],
    fn: (matches, ratings) => {
      const r = Object.fromEntries(
        (ratings || []).map((x) => [x.club, x.rating]),
      );
      const goals = (mean) => {
        const p = [Math.exp(-mean)];
        for (let i = 1; i < 12; i++) p[i] = (p[i - 1] * mean) / i;
        return p;
      };
      return matches
        .filter((m) => m.homeGoals === null && m.home in r && m.away in r)
        .map((m) => {
          const tilt = Math.exp(0.53 * (r[m.home] - r[m.away]));
          const h = goals(1.5 * tilt),
            a = goals(1.2 / tilt);
          let home = 0,
            draw = 0,
            away = 0;
          h.forEach((x, i) =>
            a.forEach((y, j) => {
              if (i > j) home += x * y;
              else if (i === j) draw += x * y;
              else away += x * y;
            }),
          );
          return {
            match: m.match,
            kickoff: m.kickoff,
            home: m.home,
            away: m.away,
            homeWin: home,
            draw,
            awayWin: away,
          };
        })
        .sort((x, y) => (x.kickoff < y.kickoff ? -1 : 1));
    },
  });

  dash.calc("odds", {
    title: "Chance of winning the Bash",
    description:
      "The rest of the season played out 5,000 times with the goals model, letting each club’s strength vary within its uncertainty. Same random seed every time, so it moves only when results do.",
    inputs: ["players", "clubs", "ratings", "matches"],
    fn: (players, clubs, ratings, matches) => {
      const runs = 5000;
      let s = 20262027;
      const rand = () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const normal = () =>
        Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
      const poisson = (mean) => {
        const end = Math.exp(-mean);
        let k = 0,
          p = rand();
        while (p > end) {
          k++;
          p *= rand();
        }
        return k;
      };
      const names = ratings.map((r) => r.club),
        at = Object.fromEntries(names.map((c, i) => [c, i]));
      const start = names.map((c) => clubs.find((x) => x.club === c).points);
      const pool = players.map((p) => at[p.club]),
        inPool = new Set(pool);
      const left = matches
        .filter((m) => m.homeGoals === null)
        .map((m) => [at[m.home], at[m.away]])
        .filter(([h, a]) => inPool.has(h) || inPool.has(a));
      const wins = players.map(() => 0),
        lasts = players.map(() => 0),
        finals = players.map(() => []);
      for (let run = 0; run < runs; run++) {
        const strength = ratings.map((r) => r.rating + r.sd * normal()),
          pts = [...start];
        for (const [h, a] of left) {
          const tilt = Math.exp(0.53 * (strength[h] - strength[a]));
          const x = poisson(1.5 * tilt),
            y = poisson(1.2 / tilt);
          if (x > y) pts[h] += 3;
          else if (x < y) pts[a] += 3;
          else {
            pts[h]++;
            pts[a]++;
          }
        }
        const end = players.map((p, i) => pts[pool[i]] - p.opta);
        wins[end.indexOf(Math.max(...end))]++;
        lasts[end.indexOf(Math.min(...end))]++;
        end.forEach((v, i) => finals[i].push(v));
      }
      return players
        .map((p, i) => {
          const f = finals[i].sort((a, b) => a - b),
            mean = f.reduce((t, v) => t + v, 0) / runs;
          return {
            player: p.player,
            club: p.club,
            win: wins[i] / runs,
            last: lasts[i] / runs,
            finish: mean,
            low: f[Math.floor(runs * 0.1)],
            high: f[Math.floor(runs * 0.9)],
            finalPoints: mean + p.opta,
          };
        })
        .sort((a, b) => b.win - a.win);
    },
  });

  dash.calc("next", {
    title: "Each player’s next match",
    description:
      "The first match with no result yet, its chances, and what each result does to the player’s +/-.",
    inputs: ["board", "fixtures"],
    fn: (board, fixtures) =>
      board.map((p) => {
        const f = fixtures.find((x) => x.home === p.club || x.away === p.club);
        if (!f) return { player: p.player, club: p.club, opponent: null };
        const atHome = f.home === p.club,
          par = p.opta / 38;
        return {
          player: p.player,
          club: p.club,
          opponent: atHome ? f.away : f.home,
          venue: atHome ? "home" : "away",
          kickoff: f.kickoff,
          win: atHome ? f.homeWin : f.awayWin,
          draw: f.draw,
          lose: atHome ? f.awayWin : f.homeWin,
          ifWin: 3 - par,
          ifDraw: 1 - par,
          ifLose: -par,
        };
      }),
  });

  dash.calc("duels", {
    title: "Matches between the six clubs",
    description: "Every meeting of two players’ clubs, home side first.",
    inputs: ["players", "matches"],
    fn: (players, matches) => {
      const who = Object.fromEntries(players.map((p) => [p.club, p.player]));
      return matches
        .filter((m) => who[m.home] && who[m.away])
        .map((m) => ({
          home: who[m.home],
          away: who[m.away],
          pair: `${who[m.home]} v ${who[m.away]}`,
          homeGoals: m.homeGoals,
          awayGoals: m.awayGoals,
          kickoff: m.kickoff,
        }));
    },
  });

  dash.calc("duelTable", {
    title: "Points won in those matches",
    description: "Points each player’s club took from the other five.",
    inputs: ["players", "duels"],
    fn: (players, duels) =>
      players
        .map((p) => {
          const g = duels.filter(
            (d) =>
              d.homeGoals !== null &&
              (d.home === p.player || d.away === p.player),
          );
          const pts = g.map((d) => {
            const m =
              d.home === p.player
                ? d.homeGoals - d.awayGoals
                : d.awayGoals - d.homeGoals;
            return m > 0 ? 3 : m === 0 ? 1 : 0;
          });
          return {
            player: p.player,
            played: g.length,
            points: pts.reduce((a, b) => a + b, 0),
          };
        })
        .sort((a, b) => b.points - a.points || a.played - b.played),
  });

  dash.calc("headline", {
    title: "Headline facts",
    description:
      "Leader, lead, matches counted, and the extremes shown in the tiles.",
    inputs: ["board", "clubs", "matches", "odds", "duelTable"],
    fn: (board, clubs, matches, odds, duelTable) => {
      const done = matches.filter((m) => m.homeGoals !== null),
        top = (a, f) => [...a].sort((x, y) => f(y) - f(x))[0];
      const hot = top(board, (b) => b.formDelta),
        cold = top(board, (b) => -b.formDelta);
      const hard = top(board, (b) => b.oppLeft),
        duel = duelTable[0];
      const eligible = [...clubs]
        .sort((a, b) => a.opta - b.opta)
        .slice(0, 10)
        .filter((c) => c.club !== "Tottenham" && !c.owner);
      const missed = top(eligible, (c) => c.delta);
      return [
        {
          leader: board[0].player,
          leaderClub: board[0].club,
          lead:
            board[1].delta === undefined
              ? null
              : board[0].delta - board[1].delta,
          second: board[1].player,
          counted: done.length,
          total: matches.length,
          through: done
            .map((m) => m.kickoff)
            .sort()
            .pop(),
          favourite: odds[0].player,
          favouriteWin: odds[0].win,
          hot: hot.player,
          hotForm: hot.form,
          hotDelta: hot.formDelta,
          cold: cold.player,
          coldForm: cold.form,
          coldDelta: cold.formDelta,
          hard: hard.player,
          hardOpp: hard.oppLeft,
          duel: duel.player,
          duelPoints: duel.points,
          duelPlayed: duel.played,
          missed: missed ? missed.club : null,
          missedDelta: missed ? missed.delta : null,
          missedRank: missed
            ? board.filter((b) => b.delta > missed.delta).length + 1
            : null,
        },
      ];
    },
  });
  const COLORS = [
    "#338ced",
    "#e76624",
    "#00a888",
    "#d28e05",
    "#e24d8b",
    "#9887ef",
  ];
  const UP = "#3ecf8e",
    DOWN = "#ff7a6b",
    EVEN = "#a9b7c6";
  const signed = (v, d = 1) => {
    if (v === null || v === undefined) return "—";
    const r = Number(v.toFixed(d));
    return (r > 0 ? "+" : r < 0 ? "-" : "") + Math.abs(v).toFixed(d);
  };
  const pct = (v) => (v > 0 && v < 0.01 ? "<1%" : Math.round(v * 100) + "%");
  const ordinal = (n) =>
    n +
    (n % 100 > 10 && n % 100 < 14
      ? "th"
      : ["th", "st", "nd", "rd"][n % 10] || "th");
  const tone = (v) => (v >= 0 ? "up" : "down");
  const day = d3.timeFormat("%b %-d");
  const el = (tag, cls, ...kids) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    n.append(...kids.filter((k) => k !== null && k !== undefined));
    return n;
  };
  const style = (n, s) => {
    Object.assign(n.style, s);
    return n;
  };
  const mark = (n, source, field, where) => {
    n.dataset.source = source;
    n.dataset.field = field;
    n.dataset.where = "player=" + encodeURIComponent(where);
    return n;
  };

  // Runs a drawing only when its data is in; says so in place when it failed.
  const when = (name, ids, fn) =>
    dash.draw(name, (box) => {
      const got = ids.map((id) => dash.data(id));
      if (got.some((g) => g.status === "loading")) return;
      box.classList.remove("dash-skeleton");
      if (got.some((g) => g.status !== "ok" || !g.data || !g.data.length)) {
        const bad = got.some((g) => g.status === "error");
        const text = bad
          ? "This part didn’t load. Try reloading the page."
          : "";
        if (box.tagName === "TBODY") {
          const td = el("td", "", text);
          td.colSpan = 16;
          box.replaceChildren(el("tr", "", td));
        } else box.replaceChildren(el("p", "fail", text));
        return;
      }
      fn(box, ...got.map((g) => g.data));
    });

  // Single facts inside sentences and tiles.
  const facts = {
    leader: String,
    leaderClub: String,
    lead: (v) => v.toFixed(1),
    second: String,
    counted: String,
    total: String,
    through: (v) => day(new Date(v)),
    hot: String,
    hotDelta: signed,
    hotForm: String,
    cold: String,
    coldDelta: signed,
    coldForm: String,
    hard: String,
    hardOpp: (v) => v.toFixed(1),
    missed: String,
    missedDelta: signed,
    missedRank: ordinal,
    favourite: String,
    favouriteWin: pct,
    duel: String,
    duelPoints: String,
    duelPlayed: String,
  };
  for (const [field, show] of Object.entries(facts)) {
    dash.draw(field === "leaderClub" ? "t-club" : "t-" + field, (n) => {
      const g = dash.data("headline"),
        v = g.status === "ok" && g.data && g.data[0] ? g.data[0][field] : null;
      n.textContent = v === null || v === undefined ? "—" : show(v);
    });
  }

  const lane = (v, lo, hi, color) => {
    const x = (n) => ((n - lo) / (hi - lo)) * 100;
    const bar = style(el("i"), {
      left: x(Math.min(0, v)) + "%",
      width: Math.abs(x(v) - x(0)) + "%",
      background: color,
    });
    return el("div", "btb-lane", bar, style(el("u"), { left: x(0) + "%" }));
  };

  when("board", ["board"], (box, rows) => {
    const hi = Math.max(
        0,
        d3.max(rows, (r) => r.delta),
      ),
      lo = Math.min(
        0,
        d3.min(rows, (r) => r.delta),
      );
    box.replaceChildren(
      ...rows.map((r, i) => {
        const color = i === 0 ? "#0f1a24" : r.delta >= 0 ? UP : DOWN;
        const val = mark(
          el("div", "val" + (i ? " " + tone(r.delta) : ""), signed(r.delta)),
          "board",
          "delta",
          r.player,
        );
        return el(
          "div",
          "btb-row" + (i ? "" : " first"),
          el(
            "div",
            "btb-in",
            el("div", "rank", String(r.rank)),
            el(
              "div",
              "",
              el("div", "name", r.player),
              el("div", "sub", `${r.club}, ${r.points} pts from ${r.played}`),
            ),
            lane(r.delta, lo, hi, color),
            val,
          ),
        );
      }),
    );
  });

  when("race", ["race", "players"], (box, rows, players) => {
    const W = box.clientWidth,
      H = W < 560 ? 340 : 420;
    if (!W) return;
    const lines = players.map((p, i) => ({
      player: p.player,
      color: COLORS[i % COLORS.length],
      pts: rows.filter((r) => r.player === p.player),
    }));
    const maxN = d3.max(rows, (r) => r.n),
      m = { t: 14, r: 108, b: 40, l: 34 };
    const x = d3.scaleLinear([0, maxN], [m.l, W - m.r]),
      y = d3
        .scaleLinear(
          d3.extent(rows, (r) => r.delta),
          [H - m.b, m.t],
        )
        .nice();
    const svg = d3
      .create("svg")
      .attr("height", H)
      .attr("viewBox", `0 0 ${W} ${H}`)
      .attr("role", "img")
      .attr(
        "aria-label",
        "Line chart of each player’s +/- after every match. Latest: " +
          lines
            .map((l) => `${l.player} ${signed(l.pts.at(-1).delta)}`)
            .join(", "),
      );
    for (const t of y.ticks(6)) {
      svg
        .append("line")
        .attr("x1", m.l)
        .attr("x2", W - m.r)
        .attr("y1", y(t))
        .attr("y2", y(t))
        .style("stroke", t === 0 ? "#fff" : "#2a3b4d")
        .style("stroke-width", t === 0 ? 1.5 : 1);
      svg
        .append("text")
        .attr("x", m.l - 8)
        .attr("y", y(t) + 4)
        .attr("text-anchor", "end")
        .text(t > 0 ? "+" + t : t);
    }
    for (const t of x
      .ticks(Math.min(maxN, W < 560 ? 5 : 10))
      .filter(Number.isInteger))
      svg
        .append("text")
        .attr("x", x(t))
        .attr("y", H - m.b + 20)
        .attr("text-anchor", "middle")
        .text(t);
    svg
      .append("text")
      .attr("x", (m.l + W - m.r) / 2)
      .attr("y", H - 2)
      .attr("text-anchor", "middle")
      .text("Matches played");
    const path = d3.line(
      (r) => x(r.n),
      (r) => y(r.delta),
    );
    for (const l of lines)
      svg
        .append("path")
        .attr("d", path(l.pts))
        .style("fill", "none")
        .style("stroke", l.color)
        .style("stroke-width", 2.5)
        .style("stroke-linejoin", "round");
    const ends = lines
      .map((l) => ({ ...l, at: l.pts.at(-1), ly: y(l.pts.at(-1).delta) }))
      .sort((a, b) => a.ly - b.ly);
    for (let i = 1; i < ends.length; i++)
      ends[i].ly = Math.max(ends[i].ly, ends[i - 1].ly + 19);
    let over = ends.at(-1).ly - (H - m.b);
    for (let i = ends.length - 1; i >= 0 && over > 0; i--) {
      ends[i].ly -= over;
      over = i ? ends[i - 1].ly + 19 - ends[i].ly : 0;
    }
    for (const e of ends) {
      const ex = x(e.at.n),
        ey = y(e.at.delta),
        lx = W - m.r + 14;
      svg
        .append("path")
        .attr("d", `M${ex},${ey}L${lx - 3},${e.ly}`)
        .style("stroke", e.color)
        .style("stroke-width", 1)
        .style("opacity", 0.6);
      svg
        .append("circle")
        .attr("cx", ex)
        .attr("cy", ey)
        .attr("r", 5)
        .style("fill", e.color)
        .style("stroke", "#0f1a24")
        .style("stroke-width", 2);
      svg
        .append("text")
        .attr("class", "end")
        .attr("x", lx)
        .attr("y", e.ly + 5)
        .text(`${e.player} ${signed(e.at.delta)}`);
    }
    const rule = svg
      .append("line")
      .attr("y1", m.t)
      .attr("y2", H - m.b)
      .style("stroke", "#fff")
      .style("opacity", 0);
    const dots = svg.append("g");
    const tip = el("div", "btb-tip");
    tip.style.visibility = "hidden";
    const move = (event) => {
      const n = Math.max(
        1,
        Math.min(maxN, Math.round(x.invert(d3.pointer(event, svg.node())[0]))),
      );
      rule.attr("x1", x(n)).attr("x2", x(n)).style("opacity", 0.5);
      const now = lines
        .map((l) => ({ ...l, r: l.pts.find((r) => r.n === n) }))
        .filter((l) => l.r)
        .sort((a, b) => b.r.delta - a.r.delta);
      dots
        .selectAll("circle")
        .data(now)
        .join("circle")
        .attr("cx", x(n))
        .attr("cy", (l) => y(l.r.delta))
        .attr("r", 4.5)
        .style("fill", (l) => l.color)
        .style("stroke", "#0f1a24")
        .style("stroke-width", 2);
      tip.replaceChildren(
        el("b", "", `After match ${n}`),
        ...now.map((l) =>
          el(
            "div",
            "",
            style(el("i"), { background: l.color }),
            l.player,
            signed(l.r.delta),
            `${l.r.score} ${l.r.venue === "home" ? "v" : "at"} ${l.r.opponent}`,
          ),
        ),
      );
      const left = x(n) + 14 + 232 > W ? x(n) - 14 - 232 : x(n) + 14;
      style(tip, {
        visibility: "visible",
        left: Math.max(0, Math.min(W - 232, left)) + "px",
      });
    };
    const leave = () => {
      tip.style.visibility = "hidden";
      rule.style("opacity", 0);
      dots.selectAll("*").remove();
    };
    svg
      .append("rect")
      .attr("x", m.l)
      .attr("y", 0)
      .attr("width", Math.max(0, W - m.r - m.l + 10))
      .attr("height", H - m.b)
      .style("fill", "transparent")
      .style("touch-action", "pan-y")
      .on("pointermove pointerdown", move)
      .on("pointerleave", leave);
    box.replaceChildren(svg.node(), tip);
  });

  when("odds", ["odds"], (box, rows) => {
    const lo = d3.min(rows, (r) => r.low),
      hi = d3.max(rows, (r) => r.high),
      pad = (hi - lo) * 0.09;
    const x = (v) => ((v - lo + pad) / (hi - lo + 2 * pad)) * 100 + "%",
      top = d3.max(rows, (r) => r.win);
    const num = (v, at) => style(el("span", "", signed(v, 0)), { left: x(at) });
    box.replaceChildren(
      ...rows.map((r) => {
        const range = el(
          "div",
          "btb-rng",
          style(el("div", "ax"), { left: x(0) }),
          style(el("div", "b"), {
            left: x(r.low),
            width: `calc(${x(r.high)} - ${x(r.low)})`,
          }),
          style(el("div", "d"), { left: x(r.finish) }),
          num(r.low, r.low),
          num(r.finish, r.finish),
          num(r.high, r.high),
        );
        range.setAttribute("role", "img");
        range.setAttribute(
          "aria-label",
          `${r.player} finishes at ${signed(r.finish)} on average, between ${signed(r.low)} and ${signed(r.high)} in most seasons`,
        );
        return el(
          "div",
          "btb-odd",
          el("div", "", el("div", "name", r.player), el("div", "sub", r.club)),
          el(
            "div",
            "btb-win",
            el(
              "div",
              "t",
              style(el("i"), { width: (r.win / top) * 100 + "%" }),
            ),
            mark(el("b", "", pct(r.win)), "odds", "win", r.player),
          ),
          range,
        );
      }),
    );
  });

  when("next", ["next"], (box, rows) => {
    const time = d3.timeFormat("%a %b %-d, %-I:%M %p");
    box.replaceChildren(
      ...rows.map((r) => {
        if (!r.opponent)
          return el(
            "div",
            "btb-fix",
            el("div", "who", r.player),
            el("div", "vs", `${r.club} are done`),
          );
        const at = new Date(r.kickoff),
          started = at < new Date();
        const seg = style(
          el(
            "div",
            "btb-seg",
            ...[UP, EVEN, DOWN].map((c) => style(el("div"), { background: c })),
          ),
          { gridTemplateColumns: `${r.win}fr ${r.draw}fr ${r.lose}fr` },
        );
        const out = (c, word, p, d) =>
          el(
            "div",
            "",
            style(el("i"), { background: c }),
            word,
            el("b", "", pct(p)),
            signed(d),
          );
        return el(
          "div",
          "btb-fix",
          el(
            "div",
            "who",
            el("span", "", r.player),
            el("span", "", started ? "Awaiting result" : time(at)),
          ),
          el(
            "div",
            "vs",
            `${r.club} ${r.venue === "home" ? "v" : "at"} ${r.opponent}`,
          ),
          seg,
          el(
            "div",
            "btb-out",
            out(UP, "Win", r.win, r.ifWin),
            out(EVEN, "Draw", r.draw, r.ifDraw),
            out(DOWN, "Loss", r.lose, r.ifLose),
          ),
        );
      }),
    );
  });

  when("stats", ["board"], (body, rows) => {
    const f1 = (v) => v.toFixed(1),
      f2 = (v) => v.toFixed(2),
      int = String;
    const cols = [
      ["played", int],
      ["points", int, 1],
      ["ppg", f2, 1],
      ["opta", f1],
      ["pace", f1, 1],
      ["gap", (v) => (v ? f1(v) : "—")],
      ["form"],
      ["homePpg", f2, 1],
      ["awayPpg", f2, 1],
      ["gf", int, 1],
      ["ga", int, -1],
      ["cleanSheets", int, 1],
      ["blanks", int, -1],
      ["oppFaced", f1],
      ["oppLeft", f1],
    ];
    body.replaceChildren(
      ...rows.map((r) => {
        const tr = el(
          "tr",
          "",
          el("td", "", r.player, el("small", "", r.club)),
          ...cols.map(([k, show, good]) => {
            if (k === "form")
              return el(
                "td",
                "",
                el(
                  "span",
                  "btb-form",
                  ...(r.form || "").split("").map((c) => el("i", c, c)),
                ),
              );
            const best =
              good && r[k] === (good > 0 ? d3.max : d3.min)(rows, (q) => q[k]);
            return el(
              "td",
              best ? "best" : "",
              r[k] === null || r[k] === undefined ? "—" : show(r[k]),
            );
          }),
        );
        tr.dataset.key = r.player;
        return tr;
      }),
    );
  });

  when("duels", ["duels", "duelTable", "board"], (box, duels, table, board) => {
    const names = board.map((b) => b.player),
      pts = Object.fromEntries(table.map((t) => [t.player, t.points]));
    const head = el(
      "tr",
      "",
      el("th", "", "Home"),
      ...names.map((n) => el("th", "", n)),
      el("th", "", "Points"),
    );
    box.replaceChildren(
      el(
        "table",
        "",
        el("thead", "", head),
        el(
          "tbody",
          "",
          ...names.map((h) =>
            el(
              "tr",
              "",
              el("td", "", h),
              ...names.map((a) => {
                const d = duels.find((q) => q.home === h && q.away === a);
                if (!d) return el("td", "", el("div", "self"));
                if (d.homeGoals === null)
                  return el(
                    "td",
                    "",
                    el("div", "todo", day(new Date(d.kickoff))),
                  );
                return el(
                  "td",
                  "",
                  el(
                    "div",
                    d.homeGoals > d.awayGoals
                      ? "hw"
                      : d.homeGoals < d.awayGoals
                        ? "aw"
                        : "dr",
                    `${d.homeGoals}–${d.awayGoals}`,
                  ),
                );
              }),
              el(
                "td",
                "",
                mark(
                  el("div", "sum", String(pts[h])),
                  "duelTable",
                  "points",
                  h,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  });

  when("league", ["clubs"], (body, rows) => {
    const hi = d3.max(rows, (r) => r.delta),
      lo = d3.min(rows, (r) => r.delta);
    body.replaceChildren(
      ...rows.map((r) => {
        const name = el(
          "td",
          "",
          r.club,
          r.owner ? el("em", "", r.owner) : null,
        );
        const tr = el(
          "tr",
          r.owner ? "own" : "",
          el("td", "", String(r.pos)),
          name,
          el("td", "", String(r.played)),
          el("td", "", String(r.gd)),
          el("td", "", String(r.points)),
          el("td", "", r.opta.toFixed(1)),
          el("td", "", signed(r.delta)),
          el("td", "", lane(r.delta, lo, hi, r.owner ? "#d7f75b" : "#5f7d99")),
        );
        tr.dataset.key = r.club;
        return tr;
      }),
    );
  });

  dash.draw("updated", (n) => {
    n.textContent = raw.updated
      ? d3.timeFormat("%b %-d, %-I:%M %p")(new Date(raw.updated))
      : "—";
  });
  let seen = null,
    polling = false;
  const load = () =>
    fetch("data.json", { cache: "no-cache" })
      .then((r) => {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then((d) => {
        if (!Array.isArray(d.matches))
          throw new Error("No results in the feed.");
        raw.updated = d.updated;
        const key = JSON.stringify(d.matches);
        if (key === seen && !failed) return "time";
        seen = key;
        raw.matches = d.matches;
        for (const k of Object.keys(cache)) delete cache[k];
        ready = true;
        failed = false;
        return "all";
      })
      .catch(() => {
        if (ready) return "none";
        failed = true;
        return "all";
      });
  const refresh = () => {
    if (polling) return;
    polling = true;
    load()
      .then((what) => {
        if (what === "all") drawAll();
        else if (what === "time")
          document
            .querySelectorAll('[data-draw="updated"]')
            .forEach((n) => draws.updated(n));
      })
      .finally(() => {
        polling = false;
      });
  };
  refresh();
  setInterval(() => {
    if (!document.hidden) refresh();
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
  let width = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth !== width) {
      width = innerWidth;
      if (ready || failed) drawAll();
    }
  });
}
