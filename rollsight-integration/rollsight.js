import { openConnectionPanel } from './connection-panel.js';
import { sha256 } from './browser-crypto.js';
/** RollSight client integration. Foundry owns roll evaluation, permissions and visibility. */
import { getRollClass, registerFulfillmentMethod, rollDataToFulfillmentPairs, requestedPhysicalDice } from './fulfillment-provider.js';
import { RollSession } from './roll-session.js';
import { CloudRelay } from './cloud-relay.js';
import { ConsumerCoordinator, deliveryMessageId } from './consumer-coordinator.js';
import { normalizeRollProofUrl, rollReplaySerializablePayload } from './roll-proof-html.js';
import { registerReplayViewing } from './replay-viewer.js';
import { correlatedReplayPayloads, isPublicReplayCard, mergeReplayPayloads, replayRollOptions } from './replay-correlation.js';
import { registerObsTurnAutomation } from './obs-turns.js';

export const NS = 'rollsight-integration';
const CHAT_HISTORY_LIMIT = 500;
const canOfferPublicReplay = audience => audience?.kind === 'request' &&
    (audience.visibility === 'public' ||
        (audience.visibility === 'self' && typeof audience.token === 'string' && audience.token.startsWith('resolver:')));
export const t = (key, args = {}) => game.i18n.format(`ROLLSIGHT.${key}`, args);
const notify = key => globalThis.ui?.notifications?.warn(t(key));
const shortCode = value => /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/i.test(value);
const playerCode = value => shortCode(value) || /^rs_u_.{19,}$/.test(value);
const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Compare the contents of an already identified physical card, never use the
// total as its identity. Foundry may expose a Roll or serialized message data.
function cardAudience(message, route) {
    if (!Array.isArray(message.whisper) || !message.whisper.every(id => typeof id === 'string') ||
        typeof message.blind !== 'boolean') return null;
    return JSON.stringify([route.token, route.since, route.visibility, message.blind, [...message.whisper].sort()]);
}

function chatDiceKey(roll) {
    if (typeof roll === 'string') {
        try { roll = JSON.parse(roll); } catch { return null; }
    }
    const data = roll?.toJSON?.() ?? roll;
    if (!Array.isArray(data?.terms) || !Number.isFinite(data.total)) return null;
    return JSON.stringify([data.formula, data.total, data.terms.map(term => [
        term?.operator, term?.faces,
        term?.results?.map?.(result => [result?.result, result?.active !== false])
    ])]);
}

export class RollSightIntegration {
    constructor() {
        this.session = new RollSession({ notify, changed: () => this.refreshPrompts(), acceptManual: () => this.setting('replaceManualDialog') });
        this.relay = new CloudRelay({ deliver: (...args) => this.deliver(...args), status: key => this.setStatus(key), checkpoint: seq => this.coordinator?.checkpoint(seq) });
        this.history = new Map();
        this.cardAudiences = new WeakMap();
        this.amendmentRetries = new Map();
        this.deliveryQueue = Promise.resolve();
        this.status = 'Disconnected';
        this.generation = 0;
        this.proofs = new Map();
        this.publicReplayOffers = new Map();
        this.publicReplayQueue = Promise.resolve();
    }
    openConnection() { openConnectionPanel(); }
    setting(key) { return game.settings.get(NS, key); }
    get apiBase() { return String(this.setting('cloudRoomApiBase') || 'https://www.rollsight.com/api').replace(/\/$/, ''); }
    setStatus(key) {
        if (key === 'Connected') this.legacyWarningShown = false;
        if (key !== this.status && ['CodeError', 'AnotherTab', 'NoTabLock'].includes(key)) notify(key);
        if (key === 'LegacyExtensionWarning' && !this.legacyWarningShown) {
            this.legacyWarningShown = true;
            notify(key);
        }
        this.status = key;
        if (key === 'CodeError') this.currentPlayerCode = '';
        Hooks.callAll?.('rollsightConnectionChanged');
    }
    reportDelivery(key) {
        this.lastDelivery = key;
        Hooks.callAll?.('rollsightConnectionChanged');
    }
    setDestination(destination) { this.session.setDestination(destination); }
    isConnected() { return this.status === 'Connected' && this.pairedPlayerActive(); }
    init() {
        Hooks.on('dnd5e.postRollConfiguration', (rolls, _config, _dialog, message) => {
            if (game.system?.id !== 'dnd5e' || !Array.isArray(rolls) || !message) return;
            for (const roll of rolls) {
                if (roll && typeof roll === 'object') this.session.messageConfigs.set(roll, message);
            }
        });
        Hooks.on('renderRollResolver', (resolver, element) => {
            if (this.session.track(resolver)) this.renderPrompt(resolver, element);
            this.refreshPrompts();
        });
        Hooks.on('closeRollResolver', resolver => {
            if (resolver.rollsightCancelled) { this.cancelRequest(resolver); notify('RollCancelled'); }
            else this.session.remove(resolver);
        });
        Hooks.on('closeGame', () => { this._stopAutoWorldLink(); this.disconnect(); });
        window.addEventListener('pagehide', () => { this._stopAutoWorldLink(); this.disconnect(); });
        window.addEventListener('message', event => {
            if (event.source !== window || event.origin !== window.location.origin || !this.setting('desktopBridgePoll')) return;
            const data = event.data;
            if (data?.type === 'rollsight-roll') void this.handleRoll(data.rollData);
            else if (data?.type === 'rollsight-amendment') void this.handleAmendment(data.amendmentData);
            else if (data?.type === 'rollsight-chat-text') void this.postChatTextFromBridge(data.text);
            else if (data?.type === 'rollsight-test') void this.sendTestMessage();
        });
        Hooks.on('preCreateChatMessage', (document, data) => {
            const payloads = this.replayPayloads(document, data);
            if (payloads.length) document.updateSource({ [`flags.${NS}.rollReplayPayloads`]: payloads });
        });
        // Midi-QOL adds attack and damage rolls to an existing item card.
        Hooks.on('preUpdateChatMessage', (document, changes) => {
            if (!Object.hasOwn(changes, 'rolls')) return;
            const payloads = this.replayPayloads(document, changes);
            if (payloads.length) changes[`flags.${NS}.rollReplayPayloads`] = payloads;
        });
        Hooks.on('createChatMessage', document => this.queuePublicReplay(document));
        Hooks.on('updateChatMessage', (document, changes) => {
            if (Object.hasOwn(changes, 'rolls')) this.queuePublicReplay(document);
        });
        this._startAutoWorldLink();
        void this.connect();
    }
    disconnect() {
        this.generation++;
        this.stopAudienceUpdates();
        this.currentPlayerCode = '';
        this.provisionAbort?.abort();
        this.coordinator?.stop();
        this.coordinator = null;
        this.relay.stop();
        this.session.leave();
        this.lastDelivery = null;
        this.proofs.clear();
        this.publicReplayOffers.clear();
        this.history.clear();
        this.amendmentRetries.clear();
        this.setStatus('Disconnected');
    }
    scheduleReconnect() {
        if (this.setting('cloudRoomKey')) this._stopAutoWorldLink();
        if (this.reconnectQueued) return;
        this.reconnectQueued = true;
        queueMicrotask(() => { this.reconnectQueued = false; void this.connect(); });
    }
    async connect() {
        this.disconnect();
        if (!this.setting('playerActive') || !game.user) return;
        const generation = this.generation;
        this.activeWorld = game.world?.id;
        this.session.join(game.user.id);
        if (this.setting('desktopBridgePoll')) { this.setStatus('LegacyExtensionWarning'); return; }
        try {
            this.setStatus('Connecting');
            const bearer = await this._autoProvisionPlayerCodeOnly();
            if (generation !== this.generation || !bearer) return;
            // Only the derived scope is announced on Foundry's socket; keep relay credentials out of peer coordination.
            // Older tabs cannot consume scoped events. Keep their elections,
            // browser locks and cursor checkpoints out of this cohort.
            const scope = await this.scopeHash(['scoped-audience-v1', game.world?.id, game.user.id, this.apiBase, bearer]);
            if (generation !== this.generation) return;
            this.currentPlayerCode = bearer;
            this.setStatus('Connecting');
            const coordinator = this.coordinator = new ConsumerCoordinator({
                socket: game.socket, scope, changed: leader => {
                    if (generation !== this.generation) return;
                    this.relay.stop();
                    this.stopAudienceUpdates();
                    if (leader) {
                        this.setStatus('Connecting');
                        this.audienceTimer = setInterval(() => void this.publishAudienceState(), 250);
                        void this.relay.start({ base: this.apiBase, bearer, scope,
                            sinceTime: this.session.startedAt, sinceSeq: coordinator.cursor,
                            deliveryState: busy => coordinator.setBusy(busy) });
                    } else {
                        // A returning socket/tab must answer a new selection.
                        this.session.selection = null;
                        this.session.selectionSince = this.session.now();
                        this.setStatus(game.socket?.connected ? 'AnotherTab' : 'Reconnecting');
                    }
                }
            });
            coordinator.setPriority(this.session.selected ? 2 : this.session.requests.size ? 1 : 0);
            coordinator.start();
        } catch (error) {
            if (generation === this.generation) this.setStatus('CodeError');
        }
    }
    async scopeHash(parts) {
        const digest = await sha256(JSON.stringify(parts));
        return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    async _autoProvisionPlayerCodeOnly() {
        const room = String(this.setting('cloudRoomKey') || '').trim();
        if (!room) { this.setStatus('NotLinked'); return ''; }
        const userId = game.user.id;
        const generation = this.generation;
        this.provisionAbort?.abort();
        const controller = this.provisionAbort = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            // Always resolve by current world + user. Client settings can survive switching users.
            const body = { foundry_user_id: userId, [shortCode(room) ? 'room_code' : 'room_key']: room };
            const res = await fetch(`${this.apiBase}/rollsight-room/player-key`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal,
                credentials: 'omit', cache: 'no-store'
            });
            if (!res.ok) throw new Error(`Player code HTTP ${res.status}`);
            const data = await res.json();
            if (generation !== this.generation || controller.signal.aborted || userId !== game.user.id || room !== this.setting('cloudRoomKey')) return '';
            const code = String(data.player_code || data.player_key || '').trim();
            if (!playerCode(code)) throw new Error('Invalid player code response');
            await game.settings.set(NS, 'cloudPlayerKey', code);
            return code;
        } finally { clearTimeout(timeout); }
    }
    async _autoProvisionRollSightCloudRelay() {
        // Also used by the elected GM at world readiness. Never create from settings rendering.
        if (!game.user.isGM) return;
        if (this.setting('cloudRoomKey')) { this._stopAutoWorldLink(); return; }
        if (this.linkPromise) return this.linkPromise;
        this.linkPromise = (async () => {
            const res = await fetch(`${this.apiBase}/rollsight-room/create`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000), credentials: 'omit'
            });
            if (!res.ok) throw new Error(`Link HTTP ${res.status}`);
            const data = await res.json();
            const room = data.room_code || data.room_key;
            if (!shortCode(room) && !/^rs_.{13,}$/.test(room ?? '')) throw new Error('Invalid table code response');
            if (game.user.isGM && !this.setting('cloudRoomKey')) await game.settings.set(NS, 'cloudRoomKey', room);
            if (this.setting('cloudRoomKey')) this._stopAutoWorldLink();
        })().finally(() => { this.linkPromise = null; });
        return this.linkPromise;
    }
    _startAutoWorldLink() {
        if (this.worldLinkCoordinator) return;
        if (!game.user?.isGM || this.setting('desktopBridgePoll') || this.setting('cloudRoomKey') || !game.socket) return;
        // All GM clients see the same active-user list; only the first active GM participates.
        const activeGMs = game.users?.filter?.(user => user.active && user.isGM) ?? [game.user];
        const firstGM = [...activeGMs].sort((a, b) => String(a.id).localeCompare(String(b.id)))[0];
        if (firstGM?.id !== game.user.id) return;
        this.worldLinkCoordinator = new ConsumerCoordinator({
            socket: game.socket, scope: `world-link:${game.world?.id}`, changed: leader => {
                if (!leader || this.worldLinkAttempted || this.setting('cloudRoomKey') || this.setting('desktopBridgePoll')) return;
                this.worldLinkAttempted = true;
                void this._autoProvisionRollSightCloudRelay().catch(() => {
                    if (!this.setting('cloudRoomKey')) this.setStatus('CodeError');
                });
            }
        });
        this.worldLinkCoordinator.start();
    }
    _stopAutoWorldLink() {
        this.worldLinkCoordinator?.stop();
        this.worldLinkCoordinator = null;
    }
    cancelRequest(resolver) {
        const request = this.session.requests.get(resolver);
        if (!request) return;
        this.session.cancel(resolver);
        this.proofs.delete(request.id);
        this.publicReplayOffers.delete(request.id);
    }
    renderPrompt(resolver, element) {
        const root = (element?.nodeType ? element : element?.[0]) ?? resolver.element;
        if (!root?.querySelector || root.querySelector('.rollsight-native-prompt')) return;
        // Keep Foundry's native submission handler: it preserves supplied values and
        // generates only missing dice.
        const submit = root.querySelector('button[type="submit"]');
        if (submit) {
            const icon = submit.querySelector('i');
            submit.replaceChildren(...(icon ? [icon] : []), root.ownerDocument.createTextNode(t('LetFoundryRoll')));
            submit.setAttribute('aria-label', t('LetFoundryRoll'));
        }
        const box = root.ownerDocument.createElement('section');
        box.className = 'rollsight-native-prompt';
        box.dir = ['ar', 'ur'].includes(game.i18n.lang) ? 'rtl' : 'ltr';
        const logo = root.ownerDocument.createElement('img');
        logo.className = 'rollsight-prompt-logo';
        logo.src = 'modules/rollsight-integration/assets/rollsight-logo.png';
        logo.alt = 'RollSight';
        box.append(logo);
        const formula = root.ownerDocument.createElement('div');
        formula.className = 'rollsight-request-formula';
        formula.dir = 'ltr';
        formula.setAttribute('aria-live', 'polite');
        box.append(formula);
        const info = root.ownerDocument.createElement('p');
        info.className = 'rollsight-request-status';
        info.setAttribute('aria-live', 'polite');
        box.append(info);
        if (typeof resolver.cancelRoll === 'function') {
            const cancel = root.ownerDocument.createElement('button');
            cancel.type = 'button';
            cancel.className = 'rollsight-cancel-roll';
            cancel.textContent = t('CancelRoll');
            cancel.setAttribute('aria-label', t('CancelRoll'));
            cancel.title = t('CancelRollHint');
            cancel.addEventListener('click', () => {
                if (!this.session.requests.has(resolver) || !resolver.cancelRoll()) return;
                this.cancelRequest(resolver);
            });
            (root.querySelector('.form-footer') ?? box).append(cancel);
        }
        (root.querySelector('.window-content') ?? root).prepend(box);
        this.refreshPrompts();
    }
    refreshPrompts() {
        this.coordinator?.setPriority(this.session.destination === 'chat' ? 3 : this.session.selected ? 2 : this.session.requests.size ? 1 : 0);
        void this.publishAudienceState();
        Hooks.callAll?.('rollsightConnectionChanged');
        if (!this.session?.active && typeof document !== 'undefined') {
            for (const el of document.querySelectorAll('.rollsight-request-status')) el.textContent = t('Disconnected');
        }
        for (const [resolver, request] of this.session?.requests ?? []) {
            const root = resolver.element?.nodeType ? resolver.element : resolver.element?.[0];
            const formula = root?.querySelector?.('.rollsight-request-formula');
            if (formula) formula.textContent = requestedPhysicalDice(resolver, this.session.acceptManual());
            const text = root?.querySelector?.('.rollsight-request-status');
            const status = this.session.destination === 'chat' ? 'ReceiveChat'
                : this.session.selected !== resolver ? 'WaitingTurn'
                : !this.session.requestVisibility(resolver.roll) ? 'UnknownVisibility' : 'ReadyToRoll';
            if (text) text.textContent = t(status, { formula: resolver.roll?.formula ?? '' });
            const submit = root?.querySelector?.('button[type="submit"]');
            if (submit &&
                [...root.querySelectorAll('label[data-method] > input')].some(input => input.value !== '')) {
                const label = t('RollRemaining');
                const icon = submit.querySelector('i');
                submit.replaceChildren(...(icon ? [icon] : []), root.ownerDocument.createTextNode(label));
                submit.setAttribute('aria-label', label);
            }
        }
    }
    pairedPlayerActive() {
        return this.session.active && game.socket?.connected === true && game.user?.active !== false &&
            !!this.currentPlayerCode && !!this.session.userId &&
            game.user?.id === this.session.userId && !!this.activeWorld && this.activeWorld === game.world?.id;
    }
    acceptsChat() {
        return this.session.destination === 'chat' || this.setting('fallbackToChat');
    }
    currentAudience() {
        if (!this.pairedPlayerActive()) return null;
        let mode;
        for (const key of ['messageMode', 'rollMode']) {
            try { mode = game.settings.get('core', key); if (mode) break; } catch (_) {}
        }
        let route = this.session.audience(mode);
        const previous = this.audienceSelection;
        if (previous && previous.selection === this.session.selection && previous.visibility !== route?.visibility) {
            this.session.selection = null;
            this.session.selectionSince = this.session.now();
            route = this.session.audience(mode);
        }
        this.audienceSelection = {selection: this.session.selection, visibility: route?.visibility};
        // A paired client can decline a voluntary roll without rejecting a pending resolver.
        return route?.kind === 'chat' && !this.acceptsChat() ? null : route;
    }
    audienceState() {
        const route = this.currentAudience();
        if (canOfferPublicReplay(route)) route.public_replay = true;
        return route;
    }
    stopAudienceUpdates() {
        clearInterval(this.audienceTimer);
        this.audienceAbort?.abort();
        this.audienceAbort = null;
        this.lastPublishedAudience = undefined;
        this.audienceRetryAt = 0;
    }
    async publishAudienceState() {
        if (!this.coordinator?.leader || !this.isConnected() || this.audienceAbort
            || Date.now() < (this.audienceRetryAt ?? 0)) return;
        const audience = this.audienceState();
        const serialized = JSON.stringify(audience);
        if (serialized === this.lastPublishedAudience) return;
        const controller = this.audienceAbort = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        try {
            const response = await fetch(this.apiBase + '/rollsight-room/publish', {
                method: 'POST', credentials: 'omit', redirect: 'error', signal: controller.signal,
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({player_key: this.currentPlayerCode, envelope: {
                    type: 'audience_state_v1', audience, timestamp: Date.now()
                }})
            });
            if (!response.ok) throw new Error('Audience update rejected');
            if (!controller.signal.aborted) this.lastPublishedAudience = serialized;
        } catch {
            if (this.audienceAbort === controller) this.audienceRetryAt = Date.now() + 1000;
        } finally {
            clearTimeout(timeout);
            if (this.audienceAbort === controller) this.audienceAbort = null;
        }
    }
    matchesAudience(data) {
        const route = data.audience;
        const live = this.currentAudience();
        return live && route && data._rollsightRoom?.recipient_user_id === this.session.userId
            && route.token === live.token && route.kind === live.kind && route.visibility === live.visibility
            && route.since === live.since && Number.isSafeInteger(data.timestamp) && data.timestamp > live.since
            && (data.captured_at === undefined || (Number.isSafeInteger(data.captured_at)
                && data.captured_at > live.since && data.captured_at <= data.timestamp))
            && data.timestamp <= Date.now() + 5000 && Date.now() - data.timestamp < 120000;
    }
    handleRoll(data, current = () => true, retryOnFailure = false) {
        const epoch = this.session.epoch;
        const work = this.deliveryQueue.then(async () => {
            if (!current() || epoch !== this.session.epoch) return null;
            if ((data.audience || this.currentPlayerCode) && !this.matchesAudience(data)) {
                this.reportDelivery('DeliveryIgnored');
                return null;
            }
            if (!this.session.accept(data)) { this.reportDelivery(this.session.lastOutcome); return null; }
            const pending = this.session.destination === 'chat' ? null : this.session.requests.get(this.session.selected);
            // Preparation has no resolver side effects and may safely be retried.
            let result, resolverAttempted = false;
            try {
                const proof = data.audience ? null : rollReplaySerializablePayload(data);
                const previousProof = pending && this.proofs.get(pending.id);
                const previousRequestId = pending?.resolver.roll?.options?.rollsightRequestId;
                const previousPayloads = pending?.resolver.roll?.options?.rollsightReplayPayloads;
                if (pending?.resolver.roll?.options && proof) {
                    pending.resolver.roll.options.rollsightRequestId = pending.id;
                    const payloads = mergeReplayPayloads(previousPayloads, previousProof, proof);
                    pending.resolver.roll.options.rollsightReplayPayloads = payloads;
                    this.proofs.set(pending.id, payloads);
                }
                // Native resolvers can mutate before throwing. Never replay those dice
                // automatically: that could fill a second slot with the same physical die.
                resolverAttempted = !!pending;
                result = this.session.fulfill(data);
                this.refreshPrompts();
                if (!result.consumed && pending && proof) {
                    if (previousProof) this.proofs.set(pending.id, previousProof);
                    else this.proofs.delete(pending.id);
                    if (pending.resolver.roll?.options) {
                        if (previousRequestId === undefined) delete pending.resolver.roll.options.rollsightRequestId;
                        else pending.resolver.roll.options.rollsightRequestId = previousRequestId;
                        if (previousPayloads === undefined) delete pending.resolver.roll.options.rollsightReplayPayloads;
                        else pending.resolver.roll.options.rollsightReplayPayloads = previousPayloads;
                    }
                }
            } catch (error) {
                if (!resolverAttempted) { this.session.forget(data); throw error; }
                this.reportDelivery('DeliveryError');
                notify('DeliveryError');
                console.error('RollSight | Resolver failed', error);
                return null;
            }
            if (result.consumed) {
                const roll = result.request.resolver.roll;
                if (roll?.options) {
                    roll.options.rollsightRequestId = result.request.id;
                    this.rememberPublicReplay(result.request.id, roll.options, data);
                    const proof = data.audience ? null : rollReplaySerializablePayload(data);
                    if (proof) this.proofs.set(result.request.id, mergeReplayPayloads(this.proofs.get(result.request.id), proof));
                    while (this.proofs.size > 100) this.proofs.delete(this.proofs.keys().next().value);
                }
                // Foundry intentionally does not auto-submit Manual inputs. Submit only
                // when every enabled die has a value, so no digital dice are generated.
                const element = result.request.resolver.element;
                const inputs = element?.querySelectorAll?.('label[data-method] > input:not(:disabled)');
                if (inputs?.length && [...inputs].some(input => input.closest('label').dataset.method === 'manual')
                    && [...inputs].every(input => input.value !== '' && input.validity.valid)) {
                    const submitter = element.querySelector('button[type="submit"]');
                    if (submitter && !submitter.disabled) element.requestSubmit(submitter);
                }
                this.reportDelivery(this.session.lastOutcome);
                return roll;
            }
            if (data.audience?.kind === 'request') return null;
            if (result.blocked || !this.acceptsChat()) {
                this.reportDelivery(result.blocked ? this.session.lastOutcome : 'DeliveryIgnored');
                return null;
            }
            let message, roll;
            try {
                roll = this.createFoundryRoll(data);
                if (!roll) { this.reportDelivery('InvalidDice'); return null; }
                if (!current() || epoch !== this.session.epoch) { this.session.forget(data); return null; }
                message = await this.postRoll(roll, data);
                if (!message) throw new Error('Foundry did not create a chat message');
                this.reportDelivery('DeliveryChat');
            } catch (error) {
                // Chat cards have a stable server document ID. If the server
                // accepted a post but its response was lost, the next attempt
                // finds the same card. Let the relay retry this event.
                this.session.forget(data);
                throw error;
            }
            if (data.roll_id && epoch === this.session.epoch) {
                this.history.set(data.roll_id, message);
                if (data.audience) this.cardAudiences.set(message, cardAudience(message, data.audience));
                while (this.history.size > CHAT_HISTORY_LIMIT) this.history.delete(this.history.keys().next().value);
            }
            if (data.audience?.visibility === 'public' && data.audience.kind === 'chat'
                && data.public_delivery_nonce
                && (!data.public_replay_offer || (data.public_replay_offer.url === data.roll_proof_url
                    && data.public_replay_offer.nonce === data.public_delivery_nonce))
                && message.flags?.[NS]?.rollId === data.roll_id) {
                void this.publishPublicReplayReceipt(message, {
                    nonce: data.public_delivery_nonce, rollId: data.roll_id
                }, this.generation).catch(error =>
                    console.warn('RollSight | Could not confirm public replay card', error?.name));
            }
            return roll;
        });
        this.deliveryQueue = work.catch(error => { this.reportDelivery('DeliveryError'); console.error('RollSight | Delivery failed', error); notify('DeliveryError'); });
        return retryOnFailure ? work : this.deliveryQueue;
    }
    async deliver(envelope, deliveryId, current = () => true) {
        if (!current() || !this.session.active) return;
        if (envelope.blind || envelope.private || envelope.whisper ||
            (envelope.visibility !== undefined && envelope.visibility !== 'public')) return;
        const meta = { _deliveryId: deliveryId, _rollsightBridgeTs: envelope.timestamp, _rollsightRoom: envelope._rollsightRoom };
        if (envelope.type === 'audience_probe') {
            if (!this.pairedPlayerActive() || typeof envelope.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(envelope.nonce) ||
                envelope._rollsightRoom?.recipient_user_id !== this.session.userId ||
                !Number.isSafeInteger(envelope.timestamp) || envelope.timestamp < this.session.startedAt ||
                Math.abs(Date.now() - envelope.timestamp) > 10000) return;
            const audience = this.audienceState();
            const response = await fetch(this.apiBase + '/rollsight-room/publish', {
                method: 'POST', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(3000),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ player_key: this.currentPlayerCode, envelope: {
                    type: 'audience_reply', nonce: envelope.nonce, timestamp: Date.now(), audience, route_updates: true
                } })
            });
            if (!response.ok) throw new Error('Audience reply rejected');
            return;
        }
        const scopedRoll = envelope.type === 'scoped_roll_v1';
        const scopedEdit = envelope.type === 'scoped_amendment_v1';
        if ((scopedRoll && !envelope.roll?.audience) || (scopedEdit && !envelope.amendment?.audience)) return;
        if (this.currentPlayerCode && ((envelope.type === 'roll' && !envelope.roll?.audience) ||
            (envelope.type === 'amendment' && !envelope.amendment?.audience))) {
            this.reportDelivery('UpdateDesktop');
            notify('UpdateDesktop');
            return;
        }
        if (scopedRoll || envelope.type === 'roll') await this.handleRoll({ ...envelope.roll, ...meta }, current, true);
        else if (scopedEdit || envelope.type === 'amendment') await this.handleAmendment(envelope.amendment, meta, current);
        else if (envelope.type === 'chat_text' && this.session.accept(meta)) await this.postChatTextFromBridge(envelope.content);
    }
    createFoundryRoll(data) {
        const pairs = rollDataToFulfillmentPairs(data, { composePercentile: true });
        if (!pairs.length) return null;
        // Only plain physical dice in unsolicited chat. System formulas/modifiers belong to native resolvers.
        const Roll = getRollClass();
        const counts = new Map();
        for (const pair of pairs) {
            if (!counts.has(pair.denomination)) counts.set(pair.denomination, []);
            counts.get(pair.denomination).push(pair.value);
        }
        const formula = [...counts].map(([denom, values]) => `${values.length}${denom}`).join(' + ');
        const parsed = new Roll(formula).toJSON();
        // fromData is public; construct fully evaluated standard dice data without evaluating random dice.
        for (const term of parsed.terms) {
            const values = counts.get(`d${term.faces}`);
            if (!values) continue;
            term.results = values.map(result => ({ result, active: true }));
            term.evaluated = true;
        }
        parsed.evaluated = true;
        parsed.total = pairs.reduce((sum, pair) => sum + pair.value, 0);
        return Roll.fromData(parsed);
    }
    async postRoll(roll, data) {
        const ChatMessage = game.messages.documentClass;
        const mode = this.coreRollMode();
        const id = await deliveryMessageId(game.world?.id, game.user.id, data.roll_id || data._deliveryId);
        if (data.audience && !this.matchesAudience(data)) return null;
        const existing = game.messages.get(id);
        if (existing) return existing;
        const messageData = await roll.toMessage({
            speaker: ChatMessage.getSpeaker(),
            flags: { [NS]: { rollId: data.roll_id, source: 'rollsight', rollReplayPayload:
                data.audience && data.audience.visibility !== 'public' ? null : rollReplaySerializablePayload(data) } }
        }, Number(game.release?.generation ?? String(game.version).split('.')[0]) >= 14
            ? { messageMode: mode, create: false } : { rollMode: mode, create: false });
        if (data.audience && !this.matchesAudience(data)) return null;
        messageData._id = id;
        try {
            return await ChatMessage.create(messageData, { keepId: true });
        } catch (error) {
            // Another client can win between the collection check and server create.
            // Foundry broadcasts successful creates before rejecting the duplicate ID.
            const winner = game.messages.get(id);
            if (winner) return winner;
            throw error;
        }
    }

    coreRollMode() {
        // v14 renamed rollMode to messageMode; feature detection keeps earlier generations usable.
        for (const key of ['messageMode', 'rollMode']) {
            try { const mode = game.settings.get('core', key); if (mode) return mode; } catch (_) {}
        }
        return Number(game.release?.generation ?? String(game.version).split('.')[0]) >= 14 ? 'public' : 'publicroll';
    }
    handleAmendment(data, meta = null, current = () => true) {
        const epoch = this.session.epoch;
        // Queue behind the original post and any pending edits. A duplicate
        // cannot advance the relay cursor while the first edit is unresolved.
        const work = this.deliveryQueue.then(async () => {
            if (!current() || epoch !== this.session.epoch || !this.session.active || !data?.roll_id) return;
            if ((this.currentPlayerCode && !data.audience) ||
                (data.audience && (!this.pairedPlayerActive() || data.audience.kind !== 'chat' ||
                meta?._rollsightRoom?.recipient_user_id !== this.session.userId ||
                data.audience.token !== this.session.selection))) return;
            if (meta && !this.session.accept(meta)) return;
            const eventId = meta?._deliveryId;
            const retry = this.amendmentRetries.get(eventId);
            this.amendmentRetries.delete(eventId);
            const message = this.history.get(data.roll_id);
            const flags = message?.flags?.[NS];
            // Only the original, still-live unsolicited card from this player.
            if (!message?.isOwner || !game.user?.id || this.session.userId !== game.user.id ||
                (message.author?.id ?? message.user?.id ?? message.user) !== game.user.id ||
                flags?.source !== 'rollsight' || flags.rollId !== data.roll_id ||
                game.messages.get(message.id ?? message._id) !== message) return;

            if (data.audience && (this.activeWorld !== game.world?.id ||
                !this.cardAudiences.get(message) ||
                this.cardAudiences.get(message) !== cardAudience(message, data.audience))) return;
            if (retry && retry.message !== message) return;
            let before, after;
            try {
                const rolls = message.rolls;
                if (rolls?.length !== 1) return;
                before = chatDiceKey(rolls[0]);
                const corrected = this.createFoundryRoll(data.corrected)?.toJSON();
                after = chatDiceKey(corrected);
                if (!before || !after) return;
                if (before === after) return; // includes a lost reply after commit
                if ((retry?.before && retry.before !== before) || (retry?.after && retry.after !== after)) return;
                if (data.original && chatDiceKey(this.createFoundryRoll(data.original)) !== before) return;
                await message.update({ rolls: [corrected] });
                if (chatDiceKey(message.rolls[0]) !== after) throw new Error('Chat amendment was not applied');
            } catch (error) {
                if (epoch !== this.session.epoch) return;
                if (eventId && !retry) {
                    // One relay retry, scoped to this exact card and transition.
                    // Keep the original physical roll receipt intact.
                    this.amendmentRetries.set(eventId, { message, before, after });
                    if (this.amendmentRetries.size > CHAT_HISTORY_LIMIT) {
                        this.amendmentRetries.delete(this.amendmentRetries.keys().next().value);
                    }
                    this.session.forget(meta);
                    throw error;
                }
                // A persistent veto must not silently swallow a correction or
                // indefinitely block every subsequent event in the room.
                this.reportDelivery('DeliveryError');
                notify('DeliveryError');
            }
        });
        // Preserve ordering after an error, but let CloudRelay see the rejected work.
        this.deliveryQueue = work.catch(() => {});
        return work;
    }
    async postChatTextFromBridge(text) {
        if (!this.session.active || typeof text !== 'string' || !text.trim()) return;
        const ChatMessage = game.messages.documentClass;
        const data = { content: escapeHTML(text.slice(0, 10000)), speaker: ChatMessage.getSpeaker() };
        const applyMode = ChatMessage.applyMode ?? ChatMessage.applyRollMode;
        if (typeof applyMode === 'function') applyMode.call(ChatMessage, data, this.coreRollMode());
        return ChatMessage.create(data);
    }
    async sendTestMessage() { return this.postChatTextFromBridge(t('TestMessage')); }
    async requestRoll() { notify('RequestLocal'); return null; }
    rememberPublicReplay(requestId, options, data) {
        const offer = data.public_replay_offer;
        if (!canOfferPublicReplay(data.audience) || !offer || !/^[a-f0-9]{32}$/.test(offer.nonce) ||
            typeof data.roll_id !== 'string' || !data.roll_id) return;
        const url = normalizeRollProofUrl(offer.url);
        if (!url) return;
        const offers = this.publicReplayOffers.get(requestId) ?? [];
        if (offers.length >= 16) return;
        offers.push({nonce: offer.nonce, rollId: data.roll_id, url,
            expires: Date.now() + 30_000});
        this.publicReplayOffers.set(requestId, offers);
        // Midi-QOL can publish the evaluated roll from the GM client. Preserve
        // the pending link through serialization without any extra card edit.
        options.rollsightPublicReplayUrls = offers.map(item => item.url);
        while (this.publicReplayOffers.size > 100) this.publicReplayOffers.delete(this.publicReplayOffers.keys().next().value);
    }
    queuePublicReplay(document) {
        if (!this.publicReplayOffers.size) return;
        const generation = this.generation;
        this.publicReplayQueue = this.publicReplayQueue
            .then(() => this.confirmPublicReplayCard(document, generation))
            .catch(error => console.warn('RollSight | Could not confirm public replay card', error?.name));
    }
    async confirmPublicReplayCard(document, generation) {
        const current = () => generation === this.generation && this.pairedPlayerActive() &&
            game.messages.get(document.id) === document;
        const publicCard = () => current() && isPublicReplayCard(document);
        if (!current()) return;
        const offers = [];
        for (const options of replayRollOptions(document.rolls)) {
            const id = options.rollsightRequestId;
            if (this.publicReplayOffers.has(id)) {
                const urls = Array.isArray(options.rollsightPublicReplayUrls) ? options.rollsightPublicReplayUrls : [];
                offers.push(...this.publicReplayOffers.get(id).filter(offer =>
                    urls.includes(offer.url) && offer.expires > Date.now()));
                this.publicReplayOffers.delete(id);
            }
        }
        if (!offers.length || !publicCard()) return;
        for (const offer of offers) {
            if (!publicCard() || offer.expires <= Date.now()) return;
            await this.publishPublicReplayReceipt(document, offer, generation);
        }
    }
    async publishPublicReplayReceipt(document, offer, generation) {
        if (generation !== this.generation || !this.pairedPlayerActive()
            || game.messages.get(document.id) !== document || !isPublicReplayCard(document)
            || !/^[a-f0-9]{32}$/.test(offer.nonce) || typeof offer.rollId !== 'string') return;
        await fetch(this.apiBase + '/rollsight-room/publish', {
            method: 'POST', credentials: 'omit', redirect: 'error',
            signal: AbortSignal.timeout(5000),
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({player_key: this.currentPlayerCode, envelope: {
                type: 'audience_reply', nonce: offer.nonce, audience: null,
                public_replay_roll_id: offer.rollId, timestamp: Date.now()
            }})
        });
    }
    replayPayloads(document, data) {
        const flags = document.flags?.[NS] ?? {};
        const existing = mergeReplayPayloads(flags.rollReplayPayloads ?? [], flags.rollReplayPayload);
        return correlatedReplayPayloads(data.rolls ?? document.rolls ?? document._source?.rolls, this.proofs, existing);
    }
}

Hooks.once('init', () => {
    registerObsTurnAutomation();
    registerReplayViewing();
    if (game.view !== 'stream') registerFulfillmentMethod();
});
Hooks.once('ready', () => {
    // Spectators only render existing messages; never join the dice delivery session.
    if (game.view === 'stream') return;
    registerFulfillmentMethod();
    game.rollsight = new RollSightIntegration();
    game.rollsight.init();
});
