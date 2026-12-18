// Display only: people say "FCT", the boundary data says "Federal Capital Territory". Safe to import in the browser.
export function shortState(state: string): string {
  return state.trim().toLowerCase() === "federal capital territory" ? "FCT" : state;
}
