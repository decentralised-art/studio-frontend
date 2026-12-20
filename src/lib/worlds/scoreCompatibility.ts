/** The published scalar roles that can produce notation in Score. */
const notationScalars = new Set([
  "pitch",
  "pitch_midi",
  "time",
  "onset_tick",
  "duration",
  "durationv2",
  "duration_tick",
  "kind",
  "note_kind",
  "rest",
]);

export function isScoreNotationFormat(format: unknown): boolean {
  if (!format || typeof format !== "object" || !("scalars" in format)) return false;
  const { scalars } = format;
  return (
    Array.isArray(scalars) &&
    scalars.some(
      (scalar) => typeof scalar === "string" && notationScalars.has(scalar.split(":", 1)[0]),
    )
  );
}
