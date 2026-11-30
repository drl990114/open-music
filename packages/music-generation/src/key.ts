import Note from "@tonaljs/note";

export interface CompositionKey {
  tonic: string;
  mode: "major" | "minor";
}

/** Keep old checkpoints readable while new plans use an explicit tonic and mode. */
export function compositionKey(value: string | CompositionKey) {
  let tonic: string;
  let mode: CompositionKey["mode"];
  if (typeof value === "string") {
    const match = /^([a-g](?:[#b♯♭])?)\s*(major|minor|maj|min|M|m|大调|小调)?$/i.exec(value.trim());
    if (!match) throw new Error("调性需要主音与大调/小调，例如 D major、E minor");
    tonic = match[1];
    const suffix = match[2] ?? "major";
    mode = suffix === "m" || /^(minor|min|小调)$/i.test(suffix) ? "minor" : "major";
  } else {
    ({ tonic, mode } = value);
  }
  if (!/^[a-g][#b♯♭]?$/i.test(tonic) || !["major", "minor"].includes(mode))
    throw new Error("调性需要有效的主音与大调/小调");
  tonic = tonic[0].toUpperCase() + tonic.slice(1).replace("♯", "#").replace("♭", "b");
  const note = Note.get(tonic);
  // The first Tonal coordinate locates the pitch on the circle of fifths.
  const accidentalCount = note.coord[0] - (mode === "minor" ? 3 : 0);
  if (note.empty || !Number.isInteger(accidentalCount) || Math.abs(accidentalCount) > 7)
    throw new Error("调性需要至多七个升降号；请使用等音调，例如 Ab major");
  return { tonic, mode, accidentalCount, alphaTex: `${tonic}${mode === "minor" ? "minor" : ""}` };
}
