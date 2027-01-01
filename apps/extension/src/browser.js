// Firefox exposes its promise-based APIs on browser.
export const ext = globalThis.browser ?? globalThis.chrome;
