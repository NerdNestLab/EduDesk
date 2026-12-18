/** Time-sortable id (ULID-like: 48-bit timestamp + randomness), prefixed for readability in logs. */
export function newId(prefix: string): string {
  const time = Date.now().toString(36).padStart(9, "0");
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join("");
  return `${prefix}_${time}${rand}`;
}
