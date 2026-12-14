import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.Hooks = { once() {}, on() {}, callAll() {} };
const { RollSightIntegration, NS } = await import('../rollsight-integration/rollsight.js');

const physical = (...values) => ({ dice: values.map(value => ({ shape: 'd6', value })) });
const event = (id, from, to, recipient = 'player') => ({
    type: 'amendment', timestamp: 101, _rollsightRoom: { recipient_user_id: recipient },
    amendment: { roll_id: id, original: physical(...from), corrected: physical(...to) }
});

// Exercise the real delivery queue, recipient checks, roll conversion and chat history.
// Only Foundry's model, settings and document persistence are stubbed.
function fixture(t) {
    const saved = { Roll: globalThis.Roll, game: globalThis.game, ui: globalThis.ui };
    t.after(() => Object.assign(globalThis, saved));
    class Roll {
        constructor(formula) {
            const terms = formula.split(' + ').flatMap((group, i) => [
                ...(i ? [{ operator: '+' }] : []), {faces: Number(group.split('d')[1])}
            ]);
            this.data = { formula, terms };
        }
        static fromData(data) { return Object.assign(new Roll(data.formula), { data }); }
        toJSON() { return structuredClone(this.data); }
        async toMessage(data, options) { return { ...data, options, rolls: [this] }; }
    }
    const messages = new Map(), edits = [], warnings = [];
    messages.documentClass = {
        getSpeaker: () => ({alias: 'Fixture'}),
        async create(data) {
            const message = { ...data, id: data._id, author: {id: 'player'}, isOwner: true,
                async update(delta) {
                    assert.deepEqual(Object.keys(delta), ['rolls']);
                    edits.push(delta.rolls[0].total);
                    return this.change ? this.change(delta) : Object.assign(this, delta);
                } };
            messages.set(message.id, message);
            return message;
        }
    };
    globalThis.Roll = Roll;
    globalThis.game = {messages, world: {id: 'fixture'}, user: {id:'player'}, release: {generation: 14},
        settings: { get: ns => ns === 'core' ? 'gmroll' : true }, i18n: { format: key => key }};
    globalThis.ui = {notifications: {warn: key => warnings.push(key)}};
    const client = new RollSightIntegration();
    client.refreshPrompts = () => {};
    client.session.now = () => 101;
    client.session.join('player');
    const send = (payload, id = 'room:2', current) => client.deliver(payload, id, current);
    async function post(id = 'tray', values = [1]) {
        await send({type: 'roll', timestamp: 101, roll: {roll_id: id, ...physical(...values)}}, 'roll:' + id);
        return client.history.get(id);
    }
    return { client, messages, edits, warnings, send, post };
}

function relayFixture(client, events) {
    const checkpoints = [], polls = [];
    const relay = client.relay;
    relay.storage = {getItem: () => checkpoints.at(-1) ?? '1', setItem: (_, cursor) => checkpoints.push(cursor)};
    relay.fetcher = async url => {
        polls.push(new URL(url).searchParams.get('since_seq'));
        return {ok: true, json: async () => ({scoped_audience: 1, events: structuredClone(events)})};
    };
    relay.status = status => { if (status === 'Reconnecting' || status === 'Connected') relay.stop(); };
    const poll = () => relay.start({base: 'https://fixture.invalid', bearer: 'unused', sinceTime: 100, scope: 'room'});
    return {checkpoints, polls, poll};
}

test('a failed card update keeps the relay cursor and only frees the amendment receipt', async t => {
    const {client, post, edits} = fixture(t);
    const card = await post();
    card.change = () => { throw Error('transient'); };
    const {checkpoints, polls, poll} = relayFixture(client, [{seq: 2, payload: event('tray', [1], [5])}]);
    await poll();
    assert.deepEqual(checkpoints, []);
    assert.equal(client.session.seen.has('roll:tray'), true);
    assert.equal(client.session.seen.has('event:room:2'), false);
    delete card.change;
    await poll();
    assert.deepEqual(polls, ['1','1']);
    assert.deepEqual(checkpoints, ['2']);
    assert.deepEqual(edits, [5,5]);
    assert.equal(card.rolls[0].total, 5);
    assert.equal(card.options.messageMode, 'gmroll');
});

test('the relay reports an exhausted correction and continues with the rest of the batch', async t => {
    const {client, post, edits, warnings} = fixture(t);
    const card = await post();
    card.change = () => { throw Error('refused'); };
    const {checkpoints, polls, poll} = relayFixture(client, [
        {seq: 2, payload: event('tray', [1], [5])},
        {seq: 3, payload: {type:'roll', timestamp:101, roll:{roll_id:'later', ...physical(2)}}}
    ]);
    await poll();
    assert.deepEqual(checkpoints, []);
    assert.equal(client.history.has('later'), false);
    await poll();
    assert.deepEqual(checkpoints, ['2','3']);
    assert.deepEqual(warnings, ['ROLLSIGHT.DeliveryError']);
    assert.equal(client.history.get('later').rolls[0].toJSON().total, 2);
    await poll();
    assert.deepEqual(polls, ['1','1','3']);
    assert.deepEqual(edits, [5,5]);
    assert.equal(card.rolls[0].toJSON().total, 1);
});

test('lost reply after commit is reconciled without running update hooks twice', async t => {
    const {post, edits, send} = fixture(t);
    const card = await post();
    const patch = event('tray', [1], [6]);
    card.change = delta => {
        card.rolls = delta.rolls.map(roll => JSON.stringify(roll));
        throw Error('lost reply');
    };
    await assert.rejects(send(patch), /lost reply/);
    delete card.change;
    await send(patch);
    await send(patch, 'room:3');
    assert.deepEqual(edits, [6]);
});

test('a transient construction error can recover before any edit', async t => {
    const {client, post, edits, send} = fixture(t);
    const card = await post();
    const patch = event('tray', [1], [3]);
    client.createFoundryRoll = () => {throw Error('not ready');};
    await assert.rejects(send(patch), /not ready/);
    delete client.createFoundryRoll;
    await send(patch);
    assert.deepEqual(edits, [3]);
    assert.equal(card.rolls[0].total, 3);
});

test('a retry never overwrites a newer edit or accepts a changed correction payload', async t => {
    const {client, post, edits, send} = fixture(t);
    const card = await post();
    card.change = () => {throw Error('temporary');};
    const patch = event('tray', [1], [4]);
    await assert.rejects(send(patch), /temporary/);
    await assert.rejects(send(patch, 'retry'), /temporary/);
    delete card.change;
    await send(event('tray', [1], [5]));
    card.rolls = [client.createFoundryRoll(physical(6))];
    await send(patch, 'retry');
    assert.deepEqual(edits, [4,4]);
    assert.equal(card.rolls[0].toJSON().total, 6);
});

test('edits wait for the original post and each other, including concurrent duplicates', async t => {
    const {post, edits, send, messages} = fixture(t);
    const creation = post('tray', [1,5]);
    const first = event('tray', [1,5], [3,3]); // equal total, different faces
    const second = event('tray', [3,3], [2,2]);
    await Promise.all([creation, send(first), send(first), send(first,'room:3'), send(second,'room:4')]);
    const card = await creation;
    assert.deepEqual(edits, [6,4]);
    assert.equal(messages.size, 1);
    assert.deepEqual(card.rolls[0].terms[0].results.map(r => r.result), [2,2]);
    await send(first, 'room:5'); // late stale correction must not roll the card back
    assert.deepEqual(edits, [6,4]);
});

test('a delayed update is awaited by a duplicate before it can be acknowledged', async t => {
    const {post, edits, send} = fixture(t);
    const card = await post();
    let entered, release;
    const updating = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    card.change = async delta => { entered(); await gate; return Object.assign(card, delta); };
    const patch = event('tray', [1], [4]);
    const first = send(patch);
    await updating;
    let duplicateSettled = false;
    const second = send(patch).then(() => { duplicateSettled = true; });
    await new Promise(resolve => setImmediate(resolve));
    const premature = duplicateSettled;
    release();
    await Promise.all([first,second]);
    assert.equal(premature, false);
    assert.deepEqual(edits, [4]);
});

test('a veto may recover, but a permanent refusal warns and does not stall later rolls', async t => {
    const {client, post, edits, send, warnings} = fixture(t);
    const card = await post();
    card.change = () => null;
    const patch = event('tray', [1], [3]);
    await assert.rejects(send(patch));
    delete card.change;
    await send(patch);
    assert.equal(card.rolls[0].total, 3);
    card.change = () => { throw Error('permanent refusal'); };
    const failed = event('tray', [3], [2]);
    await assert.rejects(send(failed, 'room:3'), /permanent refusal/);
    await send(failed, 'room:3');
    await send(failed, 'room:3');
    assert.deepEqual(edits, [3,3,2,2]);
    assert.equal(card.rolls[0].total, 3);
    assert.equal(client.lastDelivery, 'DeliveryError');
    assert.deepEqual(warnings, ['ROLLSIGHT.DeliveryError']);
    assert(await post('next'));
});

test('only the live owned RollSight card bound to this player and roll is editable', async t => {
    const {client, messages, post, edits, send} = fixture(t);
    const a = await post('a'), b = await post('b');
    let seq = 0;
    const attempt = (id = 'a', recipient) => send(event(id, [1], [5], recipient), 'test:' + ++seq);
    await attempt('unknown');
    await attempt('a', 'foreign');
    a.isOwner = false; await attempt(); a.isOwner = true;
    a.author.id = 'foreign'; await attempt(); a.author.id = 'player';
    client.history.set('a', b); await attempt(); client.history.set('a', a);
    a.flags[NS].source = 'other'; await attempt(); a.flags[NS].source = 'rollsight';
    messages.set(a.id, {...a}); await attempt(); messages.set(a.id, a);
    messages.delete(a.id); await attempt(); messages.set(a.id, a);
    game.user.id = 'foreign'; a.author.id = 'foreign'; await attempt();
    game.user.id = 'player'; a.author.id = 'player';
    await send(event('a', [1], [20]), 'invalid');
    await send(event('a', [3], [6]), 'conflict');
    assert.deepEqual(edits, []);
    await attempt();
    assert.deepEqual(edits, [5]);
    assert.equal(b.rolls[0].toJSON().total, 1);
});

test('a failed event cannot be reused to edit a different roll or overrule a newer change', async t => {
    const {post, edits, send} = fixture(t);
    const a = await post('a'), b = await post('b');
    a.change = () => {throw Error('network');};
    await assert.rejects(send(event('a',[1],[4])), /network/);
    delete a.change;
    await send(event('b',[1],[4]));
    assert.equal(b.rolls[0].toJSON().total, 1);
    await send(event('a',[1],[6]),'new');
    await send(event('a',[1],[4]));
    assert.deepEqual(edits,[4,6]);
});

test('queued amendments respect cancellation and session replacement', async t => {
    const {client, post, edits, send} = fixture(t);
    await post();
    let current = true;
    const patch = event('tray',[1],[6]);
    const stale = send(patch, 'stale', () => current);
    current = false;
    await stale;
    const next = send(patch, 'next');
    client.disconnect();
    client.session.join('player');
    await next;
    assert.deepEqual(edits,[]);
});

test('the legacy direct bridge makes a single edit for a value-preserving die shape change', async t => {
    const {client, post, edits} = fixture(t);
    const card = await post();
    const change = {roll_id: 'tray', original: physical(1), corrected: {dice: [{shape:'d8', value:1}]}};
    await Promise.all([client.handleAmendment(change), client.handleAmendment(change)]);
    assert.deepEqual(edits, [1]);
    assert.equal(card.rolls[0].formula, '1d8');
});

test('an amendment cannot turn a native resolver result into an editable chat card', async t => {
    const {client, send, messages, edits} = fixture(t);
    const applied = [];
    const resolver = {roll: {options: {}}, fulfillable: new Map([['die',{method:'rollsight',term:{faces:6}}]]),
        registerResult(_method, _denomination, value) { applied.push(value); return true; }};
    client.session.track(resolver);
    await send({type:'roll', timestamp:101, roll:{roll_id:'native',...physical(1)}}, 'native-post');
    await send(event('native',[1],[5]));
    assert.deepEqual(applied,[1]);
    assert.equal(messages.size, 0);
    assert.deepEqual(edits,[]);
});
