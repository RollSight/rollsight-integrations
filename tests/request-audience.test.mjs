import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.Hooks = { once() {}, on() {}, callAll() {} };
const { RollSightIntegration } = await import('../rollsight-integration/rollsight.js');

function pairedClient(t, fallbackToChat) {
    const previous = { game: globalThis.game, fetch: globalThis.fetch, Roll: globalThis.Roll };
    t.after(() => Object.assign(globalThis, previous));
    const replies = [];
    const messages = new Map();
    messages.documentClass = {
        getSpeaker: () => ({ alias: 'Player' }),
        async create(data) {
            assert.ok(!messages.has(data._id));
            messages.set(data._id, data);
            return data;
        }
    };
    globalThis.game = { socket: { connected: true },
        user: { id: 'player' }, world: { id: 'world' }, release: { generation: 14 }, messages,
        settings: { get: (scope, key) => scope === 'core' ? 'public' : key === 'fallbackToChat' && fallbackToChat }
    };
    globalThis.fetch = async (_, opts) => {
        const body = JSON.parse(opts.body);
        assert.equal(body.player_key, 'fixture');
        replies.push(body.envelope);
        return { ok: true };
    };
    globalThis.Roll = class {
        constructor(formula) { this.formula = formula; }
        toJSON() {
            return { formula: this.formula, terms: this.formula.split(' + ').map(term => ({
                faces: Number(term.split('d')[1])
            })) };
        }
        static fromData(data) {
            return { toMessage: async attributes => ({ ...attributes, rolls: [data] }) };
        }
    };
    const client = new RollSightIntegration();
    client.refreshPrompts = () => {};
    client.activeWorld = 'world';
    client.currentPlayerCode = 'fixture';
    client.session.now = () => Date.now() - 500;
    client.session.join('player');
    const meta = { _rollsightRoom: { recipient_user_id: 'player' }, timestamp: Date.now() };
    const probe = (overrides = {}, current) => client.deliver({
        ...meta, type: 'audience_probe', nonce: 'f'.repeat(32), ...overrides
    }, 'probe', current);
    const send = (audience, event) => client.deliver({
        ...meta, type: 'roll', roll: {
            roll_id: 'combined', timestamp: meta.timestamp, audience,
            dice: [{ shape: 'd12', value: 2 }, { shape: 'd20', value: 18 }, { shape: 'd20', value: 17 },
                { shape: 'd12', value: 10 }, { shape: 'd20', value: 3 }]
        }
    }, event);
    return { client, probe, send, replies, messages };
}

for (const destination of ['automatic', 'chat']) {
    test(`voluntary five-die roll creates one card in ${destination} without a resolver`, async t => {
        // Explicit Chat is always an available destination, even when automatic fallback is off.
        const { client, probe, replies, send, messages } = pairedClient(t, destination === 'automatic');
        client.setDestination(destination);
        await probe();
        assert.equal(replies.length, 1);
        assert.equal(replies[0].audience.kind, 'chat');
        await send(replies[0].audience, 'first');
        await send(replies[0].audience, 'duplicate');
        assert.equal(messages.size, 1);
        const [roll] = [...messages.values()][0].rolls;
        assert.equal(roll.formula, '2d12 + 3d20');
        assert.equal(roll.total, 50);
        assert.deepEqual(roll.terms.map(term => term.results.map(face => face.result)), [[2, 10], [18, 17, 3]]);
    });
}

test('a paired client with fallback off replies null unless a native resolver is waiting', async t => {
    const { client, probe, replies, send, messages } = pairedClient(t, false);
    await probe();
    assert.equal(replies[0].type, 'audience_reply');
    assert.equal(replies[0].nonce, 'f'.repeat(32));
    assert.equal(replies[0].audience, null);
    await send(null, 'missing-route');
    assert.equal(messages.size, 0);
    client.session.track({
        roll: { options: { messageMode: 'blind' } },
        fulfillable: new Map([['term', { method: 'rollsight', term: { faces: 20, number: 1 } }]]),
        registerResult() {}
    });
    await probe();
    assert.equal(replies[1].audience.kind, 'request');
    assert.equal(replies[1].audience.visibility, 'blind');
});

test('disabling chat fallback invalidates an in-flight voluntary route', async t => {
    const { client, probe, replies, send, messages } = pairedClient(t, true);
    await probe();
    assert.equal(replies[0].audience.kind, 'chat');
    client.setting = () => false;
    await send(replies[0].audience, 'after-opt-out');
    assert.equal(client.lastDelivery, 'DeliveryIgnored');
    assert.equal(messages.size, 0);
});

test('stale probes and unpaired or disconnected clients do not reply', async t => {
    const { client, probe, replies } = pairedClient(t, true);
    await probe({}, () => false);
    await probe({ nonce: ['f'.repeat(32)] });
    await probe({ timestamp: client.session.startedAt - 1 });
    await probe({ timestamp: undefined });
    await probe({ timestamp: Date.now() + 20000 });
    client.session.startedAt = Date.now() - 30000;
    await probe({ timestamp: Date.now() - 20000 });
    await probe({ _rollsightRoom: { recipient_user_id: 'stranger' } });
    game.user.id = 'other';
    await probe();
    game.user.id = 'player';
    delete game.socket;
    await probe();
    game.user.active = false;
    game.socket = { connected: true };
    await probe();
    game.user.active = true;
    game.socket = { connected: false };
    await probe();
    assert.equal(client.isConnected(), false);
    game.socket.connected = true;
    game.world.id = 'other';
    await probe();
    game.world.id = 'world';
    client.currentPlayerCode = '';
    await probe();
    client.currentPlayerCode = 'fixture';
    client.disconnect();
    await probe();
    assert.deepEqual(replies, []);
});

test('paired resolver, current user and selection must all survive the relay wait', async () => {
    globalThis.game = { socket: { connected: true }, user: { id: 'player' }, world: { id: 'world' },
        settings: { get: () => 'publicroll' } };
    const integration = new RollSightIntegration();
    integration.refreshPrompts = () => {};
    integration.activeWorld = 'world';
    integration.currentPlayerCode = 'fixture';
    let clock = Date.now() - 500;
    integration.session.now = () => clock;
    integration.session.join('player');
    const values = [];
    const make = mode => ({ roll: { options: { rollMode: mode } },
        fulfillable: new Map([['term', { method: 'manual', term: { faces: 20, number: 1 } }]]),
        registerResult(_method, _shape, value) { values.push(value); return true; } });
    let posts = 0;
    integration.postRoll = async () => { posts++; return {}; };
    const send = (audience, id, player = 'player') => integration.deliver({
        type: 'roll', timestamp: ++clock, _rollsightRoom: { recipient_user_id: player },
        roll: { roll_id: id, audience, timestamp: clock, dice: [{shape:'d20', value:7}] }
    }, 'event-' + id);
    const unknown = make(undefined);
    integration.session.track(unknown);
    assert.equal(integration.currentAudience(), null);
    integration.session.remove(unknown);
    for (const [mode, privacy] of [['blindroll','blind'], ['gmroll','private'], ['selfroll','self'], ['publicroll','public']]) {
        const first = make(mode);
        integration.session.track(first);
        let reply;
        globalThis.fetch = async (_, opts) => { reply = JSON.parse(opts.body).envelope; return { ok:true }; };
        await integration.deliver({type:'audience_probe', nonce:'a'.repeat(32), timestamp:clock,
            _rollsightRoom:{recipient_user_id:'player'}}, 'probe');
        const route = reply.audience;
        assert.equal(route.visibility, privacy);
        await send(route, 'foreign-' + mode, 'other');
        await send(route, mode);
        await send(route, mode);
        const other = make(mode);
        integration.session.track(other);
        await send(route, 'stale-' + mode);
        integration.session.remove(other);
        await send(route, 'resume-' + mode);
        integration.session.remove(first);
        await send(route, 'late-' + mode);
        assert.equal(integration.proofs.size, 0);
    }
    assert.deepEqual(values, [7,7,7,7]);
    assert.equal(posts, 0);
});

test('deferred visibility fills only the selected native RollSight prompt, never chat', async t => {
    const {client, replies, probe, messages} = pairedClient(t, true);
    const prior = globalThis.foundry;
    t.after(() => { globalThis.foundry = prior; });
    const values = [];
    class RollResolver {
        roll = {options:{}};
        fulfillable = new Map([['term', {method:'rollsight', term:{faces:20, number:1}}]]);
        registerResult(method, shape, value) { values.push([method, shape, value]); return true; }
    }
    globalThis.foundry = {applications:{dice:{RollResolver}}};
    const resolver = new RollResolver();
    const session = client.session;
    session.track(resolver);
    await probe();
    const route = replies.at(-1).audience;
    assert.equal(route.kind, 'request');
    assert.equal(route.visibility, 'self');
    const deliver = (id, user = 'player') => client.deliver({
        type:'scoped_roll_v1', timestamp:Date.now(), _rollsightRoom:{recipient_user_id:user},
        roll:{roll_id:id, audience:route, timestamp:Date.now(), dice:[{shape:'d20',value:17}]}
    }, id);
    await deliver('foreign', 'other');
    resolver.roll.options.messageMode = 'self';
    assert.notEqual(client.currentAudience().token, route.token);
    await deliver('changed');
    delete resolver.roll.options.messageMode;
    await deliver('accepted');
    await deliver('accepted');
    session.cancel(resolver);
    await deliver('cancelled');
    assert.equal(client.currentAudience().kind, 'chat');
    assert.deepEqual(values, [['rollsight','d20',17]]);
    assert.equal(messages.size, 0);
    assert.equal(client.proofs.size, 0);
});

test('deferred visibility cannot override targeting, unknown modes or manual dice', t => {
    const {client} = pairedClient(t, true);
    const prior = globalThis.foundry;
    t.after(() => { globalThis.foundry = prior; });
    class RollResolver {
        roll = {options:{}};
        fulfillable = new Map([['d20', {method:'rollsight'}]]);
        registerResult() {}
    }
    globalThis.foundry = {applications:{dice:{RollResolver}}};
    const {session} = client;
    const resolver = new RollResolver();
    session.track(resolver);
    const message = {};
    session.messageConfigs.set(resolver.roll, message);
    assert.equal(client.currentAudience().visibility, 'self');
    for (const data of [{blind:true}, {whisper:['gm']}, {private:true}, {whisper:{}}]) {
        message.data = data;
        assert.equal(client.currentAudience(), null);
    }
    delete message.data;
    for (const options of [{rollMode:'unknown'}, {messageMode:'gm', rollMode:'public'},
        {message:{data:{whisper:['gm']}}}, {blind:true}]) {
        resolver.roll.options = options;
        assert.equal(client.currentAudience(), null);
    }
    resolver.roll.options = {};
    resolver.fulfillable.get('d20').method = 'manual';
    assert.equal(client.currentAudience(), null);
    const lookalike = {...new RollResolver(), registerResult() {}};
    session.track(lookalike);
    assert.equal(client.currentAudience(), null);
});

test('a paired chat edit cannot follow a card whose recipients changed', async () => {
    const card = { isOwner: true, id: 'id', author: { id: 'p' }, whisper: ['gm'], blind: true,
        flags: { 'rollsight-integration': { source: 'rollsight', rollId: 'r' } }, rolls: [] };
    globalThis.game = { socket: { connected: true }, user: { id: 'p' }, world: { id: 'w' }, messages: { get: () => card },
        settings: { get: () => 'blindroll' } };
    const client = new RollSightIntegration();
    client.refreshPrompts = () => {};
    client.activeWorld = 'w';
    client.currentPlayerCode = 'fixture';
    client.session.now = () => Date.now() - 500;
    client.session.join('p');
    const audience = client.currentAudience();
    const meta = { _rollsightRoom: { recipient_user_id: 'p' }, timestamp: Date.now() };
    const face = n => ({ formula:'1d6', total:n, terms:[{ faces:6, results:[{result:n}] }] });
    card.rolls = [face(1)];
    client.createFoundryRoll = data => ({ toJSON: () => face(data.dice[0].value) });
    client.postRoll = async () => card;
    card.update = async data => { card.rolls = data.rolls; };
    await client.deliver({ ...meta, type:'roll', roll:{ roll_id:'r', audience, timestamp:meta.timestamp,
        dice:[{shape:'d6', value:1}] } }, 'one');
    assert.equal(client.history.get('r'), card);
    const edit = { ...meta, type:'amendment', amendment:{ roll_id:'r', audience,
        corrected:{dice:[{shape:'d6', value:2}]} } };
    card.whisper = [];
    await client.deliver(edit, 'two');
    assert.equal(card.rolls[0].total, 1);
    card.whisper = ['gm'];
    await client.deliver(edit, 'three');
    assert.equal(card.rolls[0].total, 2);
});

test('explicit D&D dialog modes are live, per Roll and cannot override a conflict', t => {
    const {client} = pairedClient(t,true);
    const {session} = client;
    const roll = {options:{}};
    const message = {rollMode:'gm'};
    session.messageConfigs.set(roll,message);
    assert.equal(session.requestVisibility(roll),'private');
    assert.equal(session.requestVisibility({options:{}}),null);
    roll.options.messageMode = 'public';
    assert.equal(session.requestVisibility(roll),null);
    message.rollMode = 'publicroll';
    assert.equal(session.requestVisibility(roll),'public');
    message.data = {whisper:['gm']};
    assert.equal(session.requestVisibility(roll),null);
    message.data = {blind:true};
    assert.equal(session.requestVisibility(roll),null);
});

test('a shipped desktop cannot post an unscoped roll or correction to a paired client', async t => {
    const {client,messages} = pairedClient(t,true);
    for (const type of ['roll','amendment']) {
        client.lastDelivery = null;
        await client.deliver({type, timestamp:Date.now(), _rollsightRoom:{recipient_user_id:'player'},
            [type]: {roll_id:'legacy',dice:[{shape:'d20',value:14}]}},type);
        assert.equal(client.lastDelivery,'UpdateDesktop');
    }
    assert.equal(messages.size,0);
});

test('a failed audience reply cannot be marked as a successful connection', async t => {
    const {probe} = pairedClient(t,true);
    globalThis.fetch = async () => ({ok:false, status:503});
    await assert.rejects(probe(), /Audience reply rejected/);
});
