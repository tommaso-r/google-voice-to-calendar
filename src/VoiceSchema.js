/* MIT License. Copyright (c) 2026 Yacon. */
'use strict';

// Release gate. See docs/SCHEMA.md. No guessed event names or parameter keys.
var VoiceSchema = {
  verified: false,
  requireVerified: function () {
    throw new Error('VOICE_SCHEMA_UNVERIFIED: Calendar synchronization is disabled. See docs/SCHEMA.md.');
  },
  decode: function () {
    this.requireVerified();
  }
};
if (typeof module !== 'undefined') module.exports = VoiceSchema;
