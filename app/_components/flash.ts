// A one-time message carried across a page change in the browser, such as "Farm added" shown on the new farm's page,
// or "Farm deleted" on the farm list. It lives in this module, so it survives client-side navigation and is gone on reload.
//
// Read it with useState(peekFlash) and forget it in an effect with clearFlash(). Peeking (not taking) keeps it safe
// when React runs the state initializer twice in development.

let pending: string | null = null;

export function setFlash(message: string): void {
  pending = message;
}

export function peekFlash(): string | null {
  return pending;
}

export function clearFlash(): void {
  pending = null;
}
