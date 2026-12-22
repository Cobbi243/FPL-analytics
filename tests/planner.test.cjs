const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Compile the shipped scripts and intercept the React mount without a browser.
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let mounted, initialState = [];
const app = vm.createContext({
  React: {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useMemo: fn => fn(), useCallback: fn => fn, useEffect: () => {},
    useState: value => [initialState.length ? initialState.shift() :
      typeof value === 'function' ? value() : value, () => {}]
  },
  ReactDOM: { createRoot: () => ({ render: el => { mounted = el; } }) },
  document: { documentElement: { setAttribute() {} }, getElementById: id => id },
  tailwind: {}
});
for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
  vm.runInContext(script, app, { filename: 'index.html' });
}
test('page scripts compile and mount App', () => assert.equal(mounted.type.name, 'App'));

function* nodes(el) {
  if (Array.isArray(el)) { for (const child of el) yield* nodes(child); }
  else if (el != null) { yield el; if (el.children) yield* nodes(el.children); }
}

const squad = [1,1,2,2,2,2,2,3,3,3,3,3,4,4,4].map((element_type, i) => ({
  id: i + 1, team: 1 + Math.floor(i / 3), element_type, status: 'a',
  minutes: 90, starts: 1, form: 5, points_per_game: 5, total_points: 5,
  goals_scored: 1, assists: 0, clean_sheets: 0
}));
const rules = ['freehit', 'wildcard', '3xc', 'bboost'].flatMap(name => [
  { name, number: 1, start_event: ['freehit', 'wildcard'].includes(name) ? 2 : 1, stop_event: 19 },
  { name, number: 1, start_event: 20, stop_event: 38 }
]);
const plan = (gw, played = [], fixtures = [], end = null, metadata = rules, events = []) =>
  app.planChips(squad, {}, fixtures, gw, null, end, events, played, metadata);
const estimate = (moves, chips = []) => app.estimateFreeTransfers({
  current: moves.map((event_transfers, i) => ({ event: i + 1, points: 0, event_transfers })), chips
});
test('MyTeamView switches labels and passes restrictions to TransferPlanner', () => {
  const players = squad.map(p => ({ ...p, now_cost: 50, web_name: 'P' + p.id }));
  const teams = Array.from({ length: 6 }, (_, i) => ({ id: i+1, short_name: 'T' + i }));
  const fixtures = [19,20,21].map(event => ({ event, team_h: 1, team_a: 6,
    team_h_difficulty: 3, team_a_difficulty: 3, finished: false }));
  for (const gw of [19,20]) {
    const history = { current: [], past: [], chips: gw === 20 ? [{ event: 19, name: 'freehit' }] : [] };
    initialState = ['1','1',{ entry: { id: 1 }, history, picksGW: gw-1,
      picks: { picks: players.map((p,i) => ({ element: p.id, position: i+1 })) } }];
    const tree = [...nodes(app.MyTeamView({ players, teams, fixtures, events: [],
      currentGW: gw, chipRules: rules }))];
    const text = tree.filter(n => ['string','number'].includes(typeof n)).join('');
    assert.ok(text.includes(gw === 19 ? 'Перший комплект діє до GW19' : 'Другий комплект діє до GW38'));
    const planner = tree.find(n => n.type === app.TransferPlanner);
    assert.equal(planner.props.chipRules, rules);
    const buttons = [...nodes(app.TransferPlanner(planner.props))];
    assert.equal(buttons.find(n => n.type === 'button' && n.props?.key === 'freehit').props.disabled, gw === 20);
  }
});
for (const name of ['wildcard', 'freehit']) {
  test(name + ' preserves two transfers in both paths', () => {
    assert.equal(estimate([0, 0, 8], [{ event: 3, name }]), 2);
    const states = app.simulatePlan({
      baseSquad: squad, ft0: 2, bank0: 0, gws: [3, 4], chips: { 3: name },
      transfers: {}, playersMap: {}, ptsOf: () => 1, capOf: () => 1
    });
    assert.equal(states[1].ft, 2);
  });
}
test('normal transfers roll over, reset after hits and cap at five', () => {
  assert.equal(estimate([0]), 1);
  assert.equal(estimate([0, 0, 1]), 2);
  assert.equal(estimate([0, 0, 3]), 1);
  assert.equal(estimate([0, 0, 0, 0, 0, 0]), 5);
});
test('independent windows and history at GW19, GW20 and GW38', () => {
  const history = [{ name: 'bboost', event: 8 }];
  const first = plan(19, history, [], 38);
  assert.equal(first.range.to, 19);
  assert.equal(first.benchBoost, undefined);
  assert.ok(first.used.has('benchBoost'));
  const second = plan(20, history);
  assert.equal(second.range.to, 38);
  assert.equal(second.benchBoost.gw, 20);
  assert.equal(second.used.has('benchBoost'), false);
  history.push({ name: 'bboost', event: 21 });
  assert.equal(plan(22, history).usedInfo.benchBoost.join(), '21');
  assert.equal(plan(38).tripleCaptain.gw, 38);
  assert.equal(plan(39), null);
  assert.equal(plan(20, [], [], null, null).range.to, 38);
});
test('consecutive Free Hits blocked across halves in history and either planning order', () => {
  const history = [{ name: 'freehit', event: 19 }];
  assert.equal(plan(20, history).freeHit.gw, 21);
  assert.equal(plan(20, history, [], 20).freeHit, undefined);
  assert.equal(app.chipAvailable('freehit', 20, rules, history), false);
  assert.equal(app.chipAvailable('freehit', 19, rules, [], {20:'freehit'}), false);
  assert.equal(app.chipAvailable('freehit', 20, rules, [], {19:'freehit'}), false);
  assert.equal(app.chipAvailable('freehit', 20, rules, [], {18:'freehit'}), true);
  assert.equal(app.chipAvailable('wildcard', 20, rules, [], {19:'wildcard'}), true);
  assert.equal(app.chipAvailable('wildcard', 21, rules, [], {20:'wildcard'}), false);
  assert.equal(Object.keys(app.validPlannedChips({19:'freehit',20:'freehit'}, rules, [])).join(), '19');
});
test('respect chip metadata and expired deadlines', () => {
  assert.equal(plan(1).wildcard.startGW, 2);
  assert.equal(plan(1).freeHit.gw, 2);
  assert.equal(app.chipAvailable('freehit', 1), false);
  const custom = [{ name: '3xc', start_event: 21, stop_event: 22, number: 1 }];
  const result = plan(20, [], [], null, custom, [{ id: 21, deadline_time: '2001-01-01T00:00:00Z' }]);
  assert.equal(result.tripleCaptain.gw, 22);
  assert.equal(result.benchBoost, undefined);
  assert.equal(app.chipAvailable('3xc', 23, custom), false);
});
test('two GW16 fixtures exclude GW17, single and blank rounds stay separate', () => {
  const fixtures = [15,16,16,17].map((event,i) => ({
    team_h: 1, team_a: 10 + i, event, finished: i === 0, team_h_difficulty: 3
  }));
  // Isolate one player so ranking different positions cannot change the comparison.
  const lineup = squad.map((p, i) => ({ ...p, team: i === 0 ? 1 : p.team + 1 }));
  const [double, single, blank] = app.planChips(lineup, {}, fixtures, 16, null, null, [], [], rules).perGW;
  assert.equal(double.bestPlayer.matches, 2);
  assert.equal(double.bestPlayer.pred.toFixed(2), '6.33');
  // The old call ranked the whole squad over two rounds, changing the leader.
  const maxFor = horizon => Math.max(...squad.map(p =>
    app.predictPlayerPoints(p, {}, fixtures, 16, horizon).total));
  assert.equal(maxFor(2).toFixed(2), '9.51');
  assert.equal(plan(16, [], fixtures).perGW[0].bestPlayer.pred, maxFor(1));
  assert.equal(maxFor(1).toFixed(2), '6.34');
  assert.equal(double.bestPlayer.pred, app.predictPlayerPoints(lineup[0], {}, fixtures, 16, 1).total);
  assert.equal(single.bestPlayer.matches, 1);
  assert.equal(single.bestPlayer.pred, app.predictPlayerPoints(squad[0], {}, fixtures, 17, 1).total);
  assert.equal(blank.xiTotal + blank.benchTotal, 0);
});
