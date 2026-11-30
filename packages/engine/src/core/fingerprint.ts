/** A versioned, deterministic content identity, not a security/authentication hash.
 * Keys are sorted so JSON property insertion order does not change draft identity.
 * Four seeded FNV-1a lanes provide a compact identity for local source matching.
 * This must never be used to establish authenticity or authorize untrusted data.
 */
export function documentHash(value: unknown): string {
  const lanes = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  const write = (text: string) => {
    for (let i = 0; i < text.length; i++)
      for (let lane = 0; lane < lanes.length; lane++)
        lanes[lane] = Math.imul(lanes[lane] ^ text.charCodeAt(i), 0x01000193);
  };
  const ancestors = new Set<object>();
  const visit = (input: unknown): void => {
    if (input === null || typeof input !== "object") {
      write(JSON.stringify(input) ?? "null");
      return;
    }
    if (ancestors.has(input)) throw new Error("曲谱包含循环引用");
    ancestors.add(input);
    if (Array.isArray(input)) {
      write("[");
      for (const item of input) {
        visit(item);
        write(",");
      }
      write("]");
    } else {
      write("{");
      for (const key of Object.keys(input).sort()) {
        const item = (input as Record<string, unknown>)[key];
        if (item === undefined) continue;
        write(JSON.stringify(key));
        write(":");
        visit(item);
        write(",");
      }
      write("}");
    }
    ancestors.delete(input);
  };
  visit(value);
  return (
    "v2-" +
    lanes.map((lane) => (lane >>> 0).toString(16).padStart(8, "0")).join("")
  );
}
