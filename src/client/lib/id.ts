/** Short unique id. `crypto.randomUUID` needs a secure context; this does not. */
export function makeId(prefix: string): string {
  const random = crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}_${random[0]!.toString(36)}${random[1]!.toString(36)}`;
}
