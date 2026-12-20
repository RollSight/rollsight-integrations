/** Correlate by exact request ID, including Foundry's serialized ChatMessage rolls. */
export function mergeReplayPayloads(...groups) {
    const unique = new Map();
    for (const payload of groups.flat().filter(Boolean)) {
        if (payload.roll_proof_url) unique.set(payload.roll_proof_url, payload);
    }
    return [...unique.values()];
}

export function* replayRollOptions(rolls) {
    for (let roll of rolls ?? []) {
        if (typeof roll === 'string') {
            try { roll = JSON.parse(roll); } catch (_) { continue; }
        }
        if (roll?.options) yield roll.options;
    }
}

export function isPublicReplayCard(message) {
    return message.blind === false && Array.isArray(message.whisper) && message.whisper.length === 0;
}

export function correlatedReplayPayloads(rolls, proofs, existing = []) {
    const payloads = [...existing];
    for (const options of replayRollOptions(rolls)) {
        // Midi may evaluate on a player's client and create/update the card on the GM.
        // Carry public replay metadata with the Roll across that socket boundary.
        const proof = options.rollsightReplayPayloads ?? proofs.get(options.rollsightRequestId);
        if (proof) payloads.push(...(Array.isArray(proof) ? proof : [proof]));
    }
    return mergeReplayPayloads(payloads);
}
