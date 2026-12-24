'use strict';
const { openTable } = require('../helpers/tableHarness');

// Opt in with POKERPLS_REALTIME=1. Logical boundary tests use fake timers in clock.test.js.
const live = process.env.POKERPLS_REALTIME === '1' ? test : test.skip;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
live('two live clocks: full timeout and an active partial bank with a host grant', async () => {
  const room = openTable();
  try {
    const [h,g] = room.seats();
    h.send('admin:start');
    await wait(60500);
    expect(g.send('game:clock', {}).clock.regularMs).toBe(0);
    expect(h.state.inHand).toBe(true);
    await wait(16500);
    h.action('call');
    expect(h.me.timeBankMs).toBeGreaterThan(40000);
    expect(h.me.timeBankMs).toBeLessThanOrEqual(43000);
    h.send('admin:timeBank',{playerId:h.me.id,operation:'add',revision:h.state.revision});
    expect(h.me.timeBankMs).toBeGreaterThan(55000);
    await wait(119000);
    expect(g.state.stage).toBe('preflop');
    await wait(2000);
    expect(g.state.stage).toBe('flop');
    expect(g.me.timeBankMs).toBe(0);
    g.action('check');
    await wait(68500);
    const before = h.send('game:clock', {}).bankMs;
    expect(before).toBeGreaterThan(44000);
    h.send('admin:timeBank',{playerId:h.me.id,operation:'refill',revision:h.state.revision});
    expect(h.me.timeBankMs).toBe(60000);
    await wait(51000);
    expect(h.state.stage).toBe('flop');
    await wait(10000);
    expect(h.state.stage).toBe('turn');
    expect(h.me.timeBankMs).toBe(0);
  } finally {
    room.close();
  }
}, 350000);
