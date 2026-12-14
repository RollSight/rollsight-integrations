import test from 'node:test';
import assert from 'node:assert/strict';
import { CloudRelay } from '../rollsight-integration/cloud-relay.js';
const response = events => ({ ok: true, json: async () => ({ scoped_audience: 1, events }) });
const options = { base: 'https://example.test/api', bearer: 'TESTCODE', scope: 'test-player', sinceTime: 100 };
const storage = () => { const map = new Map(); return { getItem: k => map.get(k), setItem: (k,v) => map.set(k,v) }; };

test('elected tab retries a contended browser lock and cancels when it loses leadership', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
        for (const cancelled of [false,true]) {
            let attempts = 0, polls = 0;
            const states = [];
            const relay = new CloudRelay({
                storage: storage(), fetcher: async () => { polls++; return response([]); },
                status: state => {
                    states.push(state);
                    if (cancelled || state === 'Connected') relay.stop();
                }
            });
            const locks = { request: async (key, opts, handler) => {
                assert.equal(key, 'rollsight.consumer.test-player');
                assert.equal(opts.ifAvailable, true);
                return handler(++attempts === 1 ? null : {});
            }};
            Object.defineProperty(globalThis,'navigator',{configurable:true,value:{locks}});
            await relay.start(options);
            assert.equal(polls, cancelled ? 0 : 1);
            assert.equal(attempts, cancelled ? 1 : 2);
            assert.deepEqual(states, cancelled ? ['AnotherTab'] : ['AnotherTab','Connected']);
        }
    } finally {
        if (original) Object.defineProperty(globalThis,'navigator',original);
        else delete globalThis.navigator;
    }
});

test('late response after leave cannot deliver or advance cursor', async () => {
    let resolve; const delivered = []; const store = storage();
    const relay = new CloudRelay({ storage: store, fetcher: () => new Promise(r => resolve = r), deliver: e => delivered.push(e) });
    const running = relay.start(options); relay.stop(); resolve(response([{ seq: 1, payload: { timestamp: 101 } }])); await running;
    assert.deepEqual(delivered, []); assert.equal(store.getItem('rollsight.cursor.v2.test-player'), undefined);
});
test('old generation cannot replace a new session cursor', async () => {
    const pending = []; const delivered = [];
    const relay = new CloudRelay({ storage: storage(), fetcher: () => new Promise(r => pending.push(r)), deliver: e => { delivered.push(e); relay.stop(); } });
    const first = relay.start(options); const second = relay.start({ ...options, scope: 'other-player' });
    pending[0](response([{ seq: 100, payload: { timestamp: 101, id: 'old' } }])); await first;
    pending[1](response([{ seq: 1, payload: { timestamp: 101, id: 'new' } }])); await second;
    assert.deepEqual(delivered.map(e => e.id), ['new']);
});
test('expired history and duplicate sequence numbers are acknowledged without redelivery', async () => {
    const delivered = []; const store = storage();
    const relay = new CloudRelay({ storage: store, fetcher: async () => response([
        { seq: 1, payload: { timestamp: 50 } }, { seq: 2, payload: { timestamp: 101 } }, { seq: 2, payload: { timestamp: 101 } }
    ]), deliver: (e,id) => delivered.push(id), status: key => { if (key === 'Connected') relay.stop(); } });
    await relay.start(options);
    assert.deepEqual(delivered, ['test-player:2']); assert.equal(store.getItem('rollsight.cursor.v2.test-player'), '2');
});
test('invalid player key stops polling and asks for refresh', async () => {
    const states = []; let calls = 0;
    const relay = new CloudRelay({ storage: storage(), fetcher: async () => { calls++; return { ok: false, status: 401 }; }, status: s => states.push(s) });
    await relay.start(options); assert.equal(calls, 1); assert.ok(states.includes('CodeError')); relay.stop();
});
test('delivery ownership is released only after its consumed cursor is checkpointed', async () => {
    const order = [];
    const relay = new CloudRelay({storage: storage(), fetcher: async () => response([{seq: 1, payload: {timestamp:101}}]),
        deliver: async () => order.push('delivered'), checkpoint: () => order.push('checkpoint'),
        status: key => {if (key === 'Connected') relay.stop();}});
    await relay.start({...options, deliveryState: busy => order.push(busy ? 'hold' : 'release')});
    assert.deepEqual(order, ['hold', 'delivered', 'checkpoint', 'release']);
});

test('failed delivery is fetched again without advancing the saved cursor', async () => {
    const store = storage();
    const event = { seq: 1, payload: { timestamp: 101 } };
    let first;
    first = new CloudRelay({ storage: store, fetcher: async () => response([event]),
        deliver: async () => { first.stop(); throw new Error('temporary'); } });
    await first.start(options);
    assert.equal(store.getItem('rollsight.cursor.v2.test-player'), undefined);
    let delivered = 0;
    let second;
    second = new CloudRelay({ storage: store, fetcher: async () => response([event]),
        deliver: async () => { delivered++; }, status: key => { if (key === 'Connected') second.stop(); } });
    await second.start(options);
    assert.equal(delivered, 1);
    assert.equal(store.getItem('rollsight.cursor.v2.test-player'), '1');
});

test('an unsupported relay cannot deliver a probe, advance a cursor or go online', async () => {
    for (const marker of [undefined, false, true, '1', 0, 2]) {
        const states = [], events = [], checkpoints = [];
        let requested;
        const relay = new CloudRelay({
            storage: storage(),
            fetcher: async url => {
                requested = new URL(url).searchParams.get('scoped_audience');
                return {ok:true, json:async()=>({scoped_audience:marker, events:[
                    {seq:1,payload:{type:'audience_probe',timestamp:101}}
                ]})};
            },
            deliver: p => events.push(p), checkpoint: seq => checkpoints.push(seq),
            status: key => { states.push(key); relay.stop(); }
        });
        await relay.start(options);
        assert.equal(requested,'1');
        assert.deepEqual(states,['Reconnecting']);
        assert.deepEqual(events,[]);
        assert.deepEqual(checkpoints,[]);
    }
});
