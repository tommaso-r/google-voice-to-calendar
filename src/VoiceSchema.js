/* MIT License. Copyright (c) 2026 Yacon. */
'use strict';

// v0.1 observed mapping, explicitly requested by the user after tenant probes.
// This is empirical support, not a claim of a published official Voice schema.
var VoiceSchema = {
  mode: 'observed-calls-v0.1',
  officialSchemaVerified: false,
  requireSupported: function () {
    if (this.mode !== 'observed-calls-v0.1') throw new Error('INVALID_SCHEMA_MODE');
  },
  decode: function (activity) {
    this.requireSupported();
    const events = Array.isArray(activity.events) ? activity.events : [];
    const directions = { INCOMING_CALL_RECEIVED: 'incoming', OUTGOING_CALL_MADE: 'outgoing' };
    const matching = events.filter(event => event.type === 'EVENT_TYPE_CALL' &&
      Object.prototype.hasOwnProperty.call(directions, event.name));
    // Never use resourceIds as a call ID: they might identify a shared resource.
    if (matching.length > 1) throw new Error('INVALID_AMBIGUOUS_CALL_ACTIVITY');
    if (!matching.length) return [];
    const event = matching[0];
    // SUCCEEDED describes this audit event, not an inferred missed-call outcome.
    if (!event.status || event.status.eventStatus !== 'SUCCEEDED') return [];
    const id = activity.id || {};
    if (id.applicationName !== 'voice' || typeof id.customerId !== 'string' || !id.customerId ||
        typeof id.uniqueQualifier !== 'string' || !/^-?\d+$/.test(id.uniqueQualifier) ||
        typeof id.time !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(id.time)) {
      throw new Error('INVALID_CALL_ID_OR_TIME');
    }
    const startMs = Date.parse(id.time);
    const params = Array.isArray(event.parameters) ? event.parameters : [];
    const duration = params.filter(p => p.name === 'PARAM_DURATION');
    if (duration.length !== 1 || typeof duration[0].intValue !== 'string' ||
        !/^\d+$/.test(duration[0].intValue)) throw new Error('INVALID_CALL_DURATION');
    const durationMs = Number(duration[0].intValue);
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(durationMs) ||
        !Number.isSafeInteger(startMs + durationMs) ||
        !Number.isFinite(new Date(startMs + durationMs).getTime())) throw new Error('INVALID_CALL_DURATION');
    const direction = directions[event.name];
    const peers = params.filter(p => p.name === (direction === 'incoming' ? 'PARAM_SOURCE' : 'PARAM_DESTINATION'));
    if (peers.length > 1) throw new Error('INVALID_CALL_PEER');
    return [{
      key: JSON.stringify(['voice-v0.1', id.customerId, id.applicationName, new Date(startMs).toISOString(),
        id.uniqueQualifier, event.type, event.name]),
      direction, startMs, durationMs,
      peer: peers[0] && typeof peers[0].value === 'string' ? peers[0].value : '',
      timingBasis: 'audit-time'
    }];
  }
};
if (typeof module !== 'undefined') module.exports = VoiceSchema;
