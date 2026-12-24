/** The bot door's scenarios, as inputs: a world and one message each (ADR 0021).
 *
 *  `coverage.test.ts` holds this list to the "/" menu the bot publishes: every command it
 *  announces has at least one scenario here. The rest are the branches a phone can reach — a usage
 *  error, a refusal in the bot's own words, a Provider that is down, a stranger.
 */
import type { Update, World } from "../format.ts";
import {
  BOOK, C7300, C7350, C7500, P6350, P6400, at, combo, except, link, message, monitor, position, sample,
  world,
} from "./fixtures.ts";

export interface BotInput {
  name: string;
  world: World;
  update: Update;
}

const DOWN = "connect ECONNREFUSED 127.0.0.1:33333";

/** The same book the HTTP scenarios use: the condor held, a delta rule on its short call, a combo
 *  on its call spread, both linked. */
const held = {
  positions: [position({ id: "pos-1" })],
  monitors: [
    monitor({
      id: "mon-1", scope: "leg", triggered: 1, last_value: 0.312,
      last_checked_at: "2026-11-09 14:59:45.000000", last_alarm_at: "2026-11-09 14:40:00.000000",
    }),
    combo({
      id: "mon-2", scope: "calls", last_value: -1, last_checked_at: "2026-11-09 14:59:45.000000",
    }),
  ],
  monitor_positions: [link("mon-1", "pos-1"), link("mon-2", "pos-1")],
};

/** The same two rules on a book that holds nothing: both are watch rules. */
const watched = { monitors: held.monitors.map((m) => ({ ...m, scope: null })) };

/** Saturday 14 November 2026, noon in New York: out of session (#380). */
const SATURDAY = "2026-11-14T17:00:00.000Z";
const legMap = (values: number[]) =>
  Object.fromEntries([C7300, C7350, P6400, P6350].map((c, i) => [c, values[i]]));
/** Friday's close of the condor, at 16:14 New York, and Saturday's costless fill. */
const FRIDAY_CLOSE = sample({
  position_id: "pos-1", observed_on: "2026-11-13", dte: 35, cost_to_close: 3.25,
  observed_at: "2026-11-13 21:14:59.000000", legs_iv: legMap([14.5, 14, 19.25, 20]),
  legs_vega: legMap([4.25, 4, 4.5, 3.75]), legs_delta: legMap([0.2, 0.14, -0.17, -0.11]),
  spx: 6900.5, contract_size: 100,
});
const SATURDAY_FILL = { ...FRIDAY_CLOSE, observed_on: "2026-11-14", dte: 34, cost_to_close: null,
  observed_at: "2026-11-14 05:00:12.000000" };

export const BOT: readonly BotInput[] = [
  {
    name: "/holdings values each holding in a four-column table",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/holdings"),
  },
  {
    // one holding whose row cannot be read is named with why, under the table of the rest (#422)
    name: "/holdings values the rest and names a holding that cannot be read",
    world: world({
      tables: {
        positions: [
          position({ id: "pos-1" }),
          position({
            id: "pos-2", name: "dec-call-spread",
            legs: [{ side: "sold", option_type: "CALL", strike: 7500 }, { side: "long", option_type: "CALL", strike: 7550 }],
          }),
        ],
      },
      provider: { quotes: BOOK },
    }),
    update: message("/holdings"),
  },
  {
    // ...and with nothing else to value, the line alone, in plain text
    name: "/holdings names a holding that cannot be read when it is the only one",
    world: world({
      tables: {
        positions: [position({
          id: "pos-2", name: "dec-call-spread",
          legs: [{ side: "sold", option_type: "CALL", strike: 7500 }, { side: "long", option_type: "CALL", strike: 7550 }],
        })],
      },
      provider: { quotes: BOOK },
    }),
    update: message("/holdings"),
  },
  {
    // #380: out of session the table is Friday's close, its four columns kept, and one line under
    // it says which close — with the Provider down, since nothing is asked of it
    name: "/holdings outside the session values each holding from its last close and says which",
    world: world({
      clock: SATURDAY,
      tables: { ...held, position_samples: [FRIDAY_CLOSE, SATURDAY_FILL] },
      provider: { down: DOWN },
    }),
    update: message("/holdings"),
  },
  {
    // a holding with no close is valued live, which out of hours is a dash; the line says so
    name: "/holdings outside the session says a holding with no close was valued live",
    world: world({
      clock: SATURDAY,
      tables: held,
      provider: { quotes: Object.fromEntries(Object.entries(BOOK).map(([code, q]) => {
        const { mid_price: _mid, ...rest } = q;
        return [code, { ...rest, bid_price: 0, ask_price: 0 }];
      })) },
    }),
    update: message("/holdings"),
  },
  {
    // #387: out of the session a Provider that is down dashes only the holding with no close, and
    // the line says why; the holding with a close is still served from it
    name: "/holdings outside the session with the Provider down dashes only the holding with no close",
    world: world({
      clock: SATURDAY,
      tables: {
        positions: [
          ...held.positions,
          position({
            id: "pos-2", name: "dec-call-wing", strategy: "call spread", entry: 1.5, opened_at: "2026-11-13",
            legs: [
              { side: "short", option_type: "CALL", strike: 7350 },
              { side: "long", option_type: "CALL", strike: 7500 },
            ],
          }),
        ],
        position_samples: [FRIDAY_CLOSE, SATURDAY_FILL],
      },
      provider: { down: DOWN },
    }),
    update: message("/holdings"),
  },
  {
    // #416: overnight (GTH) the condor, every leg quoted, is valued live, and the line under the
    // table says so — live and thin — with how many were valued from a close for want of a quote
    name: "/holdings overnight says the figures are live and thin, and which were valued from a close",
    world: world({
      clock: "2026-11-16T05:00:00.000Z", // 00:00 on Monday 16 November in New York, GTH
      tables: {
        positions: [
          ...held.positions,
          position({
            id: "pos-2", name: "dec-call-wing", strategy: "call spread", entry: 1.5, opened_at: "2026-11-13",
            legs: [
              { side: "short", option_type: "CALL", strike: 7350 },
              { side: "long", option_type: "CALL", strike: 7500 },
            ],
          }),
        ],
        position_samples: [FRIDAY_CLOSE, { ...FRIDAY_CLOSE, position_id: "pos-2", cost_to_close: 1.25 }],
      },
      provider: { quotes: BOOK },
    }),
    update: message("/holdings"),
  },
  {
    // #416 review: overnight with the Provider down, the condor is valued from its close for want of a
    // quote, and the line says the Provider could not be asked rather than that the quotes are live
    name: "/holdings overnight with the Provider down says so beside the close it values from",
    world: world({
      clock: "2026-11-16T05:00:00.000Z", // 00:00 on Monday 16 November in New York, GTH
      tables: { ...held, position_samples: [FRIDAY_CLOSE] },
      provider: { down: DOWN },
    }),
    update: message("/holdings"),
  },
  {
    // #387, #416: a reading priced in the hours on a Saturday is no close, nor one after Friday's
    // close: neither values the holding, which is valued live — the Provider down, a dash
    name: "/holdings outside the session never values from a weekend reading, which is no close",
    world: world({
      clock: SATURDAY,
      tables: {
        ...held,
        position_samples: [{ ...FRIDAY_CLOSE, observed_at: "2026-11-14 01:30:00.000000" },
          { ...SATURDAY_FILL, cost_to_close: 3.1, observed_at: "2026-11-14 16:00:00.000000" }],
      },
      provider: { down: DOWN },
    }),
    update: message("/holdings"),
  },
  {
    name: "/holdings with nothing held",
    world: world(),
    update: message("/holdings"),
  },
  {
    name: "/holdings says so when the Provider is down",
    world: world({ tables: held, provider: { down: DOWN } }),
    update: message("/holdings"),
  },
  {
    name: "/monitors lists the stored rules without asking the Provider",
    world: world({ tables: held }),
    update: message("/monitors"),
  },
  {
    // Telegram appends the bot's name in a group and the keyboard capitalises
    name: "/Monitors@optionality_bot is still /monitors",
    world: world({ tables: held }),
    update: message("/Monitors@optionality_bot"),
  },
  {
    name: "/monitors on an empty watchlist",
    world: world(),
    update: message("/monitors"),
  },
  {
    name: "/quotes prices the single-leg rules with the bell from the same reading",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/quotes"),
  },
  {
    name: "/quotes says so when the Provider is down",
    world: world({ tables: held, provider: { down: DOWN } }),
    update: message("/quotes"),
  },
  {
    name: "/quotes on an empty watchlist asks the Provider nothing",
    world: world(),
    update: message("/quotes"),
  },
  {
    name: "/greeks shows delta gamma and theta",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/greeks"),
  },
  {
    name: "/vol shows IV and vega",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/vol"),
  },
  {
    name: "/watch adds a rule and links it to the holding of its contract",
    world: world({ tables: { positions: [position({ id: "pos-1" })] }, provider: { quotes: BOOK } }),
    update: message("/watch 2026-12-18 call 7300 0.3"),
  },
  {
    name: "/watch takes a field a direction and a signed compare in any order",
    world: world({ provider: { quotes: BOOK } }),
    update: message("/watch 20261218 PUT 6400 -0.25 signed below"),
  },
  {
    // "abs" is the compare it names, not a field: it once made the rule watch a field called "abs"
    name: "/watch takes abs as the compare it names",
    world: world({ provider: { quotes: BOOK } }),
    update: message("/watch 2026-12-18 CALL 7300 0.3 abs below"),
  },
  {
    // a word it does not know is still read as the field, and refused by name when it is not one
    name: "/watch refuses a word that is not a figure a quote carries",
    world: world({ provider: { quotes: BOOK } }),
    update: message("/watch 2026-12-18 CALL 7300 0.3 delta"),
  },
  {
    name: "/watch with too few words answers with its usage",
    world: world(),
    update: message("/watch 2026-12-18 CALL 7300"),
  },
  {
    // only an exact copy is refused (#501), and before the Provider is asked
    name: "/watch refuses an exact copy of a rule already there without asking the Provider",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/watch 2026-12-18 CALL 7300 0.3"),
  },
  {
    name: "/watch adds a second rule on a field a rule already watches",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/watch 2026-12-18 CALL 7300 0.35"),
  },
  {
    // a combo name means one structure (#501)
    name: "/watchcombo refuses a name already meaning other legs",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/watchcombo dec-calls 2026-12-18 -P6400 +P6350 4"),
  },
  {
    name: "/watch refuses a contract the Provider does not know",
    world: world({ provider: { unknown: [C7500] } }),
    update: message("/watch 2026-12-18 CALL 7500 0.3"),
  },
  {
    name: "/watch refuses a zero threshold in the bot's own words",
    world: world({ provider: { quotes: BOOK } }),
    update: message("/watch 2026-12-18 CALL 7300 0"),
  },
  {
    name: "/watchcombo adds a combo from signed legs",
    world: world({ provider: { quotes: BOOK } }),
    update: message("/watchcombo dec-calls 2026-12-18 -C7300 +C7350 4"),
  },
  {
    name: "/watchcombo with one leg answers with its usage",
    world: world(),
    update: message("/watchcombo dec-calls 2026-12-18 -C7300 4"),
  },
  {
    // what /monitors prints is what /unwatch takes: the contract with its date whole (2026-11-17)
    name: "/unwatch removes a watch rule named by its contract as /monitors writes it",
    world: world({ tables: watched }),
    update: message("/unwatch 20261218 C7300"),
  },
  {
    name: "/unwatch still takes a contract by the six digits it was written with before",
    world: world({ tables: watched }),
    update: message("/unwatch 261218 C7300"),
  },
  {
    // a holding's rule is the page's to delete, which asks first (#553)
    name: "/unwatch refuses a holding's rule and names the holding",
    world: world({ tables: held }),
    update: message("/unwatch 20261218 C7300"),
  },
  {
    name: "/unwatch names nothing it cannot match",
    world: world({ tables: held }),
    update: message("/unwatch 261218 C9999"),
  },
  {
    // every match rather than the first: silently picking one is how the wrong alarm gets deleted
    name: "/unwatch refuses an id prefix that matches more than one rule",
    world: world({ tables: held }),
    update: message("/unwatch mon"),
  },
  {
    name: "/combo breaks a combo into its legs with the signed total",
    world: world({ tables: held, provider: { quotes: BOOK } }),
    update: message("/combo dec-calls"),
  },
  {
    // no partial sums
    name: "/combo calls the total incomplete when a leg is unpriced",
    world: world({ tables: held, provider: { quotes: except(BOOK, C7350) } }),
    update: message("/combo dec-calls"),
  },
  {
    // a quantity per leg (#351): the 7350 sold twice over, said beside its sign and counted twice
    name: "/combo counts a leg's quantity in the total",
    world: world({
      tables: { monitors: [combo({
        id: "mon-ratio", code: "dec-ratio",
        legs: [{ sign: 1, option_type: "CALL", strike: 7300 }, { sign: -1, option_type: "CALL", strike: 7350, qty: 2 }],
      })] },
      provider: { quotes: BOOK },
    }),
    update: message("/combo dec-ratio"),
  },
  {
    // a derived name keeps every leg (#351), and the table shortens one it cannot fit in its middle
    // rather than letting the row wrap on the phone
    name: "/monitors shortens a name too long for the table",
    world: world({
      tables: { monitors: [combo({ id: "mon-long", code: "1218_+P6350_-2P6400_-C7300_+2C7350" })] },
    }),
    update: message("/monitors"),
  },
  {
    name: "/combo names nothing it cannot find",
    world: world({ tables: held }),
    update: message("/combo dec-puts"),
  },
  {
    name: "/threshold moves a rule named by its code",
    world: world({ tables: held }),
    update: message(`/threshold ${C7300} 0.35`),
  },
  {
    name: "/threshold moves a rule named by its contract as /monitors writes it",
    world: world({ tables: held }),
    update: message("/threshold 20261218 C7300 0.35"),
  },
  {
    // two rules on one field of one contract (#501): each listed by its id prefix and short form
    name: "/threshold refuses to guess between rules on one contract, listing each",
    world: world({ tables: { ...held, monitors: [...held.monitors, monitor({ id: "mon-3", threshold: 0.15 })] } }),
    update: message("/threshold 261218 C7300 0.2"),
  },
  {
    // ...and takes the id prefix
    name: "/threshold names one rule by its id prefix",
    world: world({ tables: { ...held, monitors: [...held.monitors, monitor({ id: "mon-3", threshold: 0.15 })] } }),
    update: message("/threshold mon-3 0.2"),
  },
  {
    name: "/threshold refuses a zero threshold",
    world: world({ tables: held }),
    update: message("/threshold dec-calls 0"),
  },
  {
    name: "/rename renames a combo and keeps its alarm state",
    world: world({ tables: held }),
    update: message("/rename dec-calls dec-call-spread"),
  },
  {
    // a combo name means one structure (#501): `dec-wing` is the put spread's
    name: "/rename refuses a name meaning other legs",
    world: world({
      tables: {
        ...held,
        monitors: [...held.monitors, combo({
          id: "mon-3", code: "dec-wing",
          legs: [{ sign: -1, option_type: "PUT", strike: 6400 }, { sign: 1, option_type: "PUT", strike: 6350 }],
        })],
      },
    }),
    update: message("/rename dec-calls dec-wing"),
  },
  {
    // every rule under the old name moves together: the stop and the entry signal on one spread
    name: "/rename moves every rule of the combo",
    world: world({
      tables: {
        ...held,
        monitors: [...held.monitors, combo({ id: "mon-3", threshold: -2, direction: "below", compare: "signed" })],
      },
    }),
    update: message("/rename dec-calls dec-call-spread"),
  },
  {
    name: "/snapshot quotes a contract nothing watches",
    world: world({ provider: { quotes: BOOK } }),
    update: message("/snapshot 2026-12-18 CALL 7350"),
  },
  {
    name: "/snapshot says when there is no data",
    world: world(),
    update: message("/snapshot 2026-12-18 CALL 7500"),
  },
  {
    name: "/health on a service that has not swept yet",
    world: world(),
    update: message("/health"),
  },
  {
    name: "/health after a sweep names when it ran",
    world: world({
      tables: { positions: [position({ id: "pos-1" })] },
      sweeps: [{ at: at(-10), down: null }],
    }),
    update: message("/health"),
  },
  {
    name: "/help lists the commands",
    world: world(),
    update: message("/help"),
  },
  {
    name: "a word that is not a command gets the help",
    world: world(),
    update: message("what is my delta"),
  },
  {
    // the TypeScript's table is a plain object, so a name Object.prototype has was found there and
    // crashed the reply; the Python's mapping never had the bug, and this holds both to the help
    name: "a name every object has is not a command",
    world: world(),
    update: message("/constructor"),
  },
  {
    // a reply would confirm the bot exists to whoever found it
    name: "a message from any other chat gets no reply",
    world: world({ tables: held }),
    update: message("/unwatch 261218 C7300", 666),
  },
];
