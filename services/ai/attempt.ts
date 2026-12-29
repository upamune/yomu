// Only a request atomically withdrawn before a bridge claimed it may be retried.
export class Unclaimed extends Error {}

// A workflow suspension or lost lease must unwind past domain error handlers.
export class Interrupted extends Error {}

// The reader paused while the provider's retry timer was running.
export class TranslationPaused extends Error {}
