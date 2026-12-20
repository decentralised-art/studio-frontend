import { MUSIC_SCORE_PLUGIN_ID } from "$lib/score/codebook";
import { MIDI_CLIP_PLUGIN_ID } from "$lib/studio/plugins/registry";
import { groupMidiStreams } from "$lib/studio/plugins/runtime";
import {
  buildMidiWorldInput,
  buildMusicXmlWorldInput,
  buildToneWorldInput,
  MIDI_CLIP_WORLD_ID,
  MUSICXML_SCORE_WORLD_ID,
  TONE_WORLD_ID,
} from "./registry";
import type { WorldDescriptor, WorldRuntimeInput } from "./types";

// One local phrase heard through three different Worlds. No chain execution is implied.
const pitch = [60, 67, 69, 74, 72, 64, 62, 67, 55, 62, 64, 69, 67, 76, 74, 60];
const duration = [0.5, 0.5, 1, 1.5, 0.5, 1, 1, 2, 0.5, 0.5, 1, 1.5, 0.5, 1, 1, 2];
const velocity = [90, 72, 84, 98, 68, 80, 74, 86, 88, 70, 82, 94, 68, 80, 72, 84];
const time = duration.map((_, i) => duration.slice(0, i).reduce((sum, d) => sum + d, 0));
const toTicks = (beats: number) => beats * 2520;
const measured = {
  onset_tick: time.map(toTicks),
  duration_tick: duration.map(toTicks),
  pitch_midi: pitch,
  velocity_midi: velocity,
};
const sample = {
  surface: "world-page",
  label: "Local study",
  particlesCount: pitch.length,
} as const;

const streams = (data: Record<string, number[]>) =>
  Object.entries(data).map(([field, values]) => ({
    feature_path: `/study:0/${field}:0`,
    data: values,
  }));

const sampleRuntime = (pluginId: string, values: Record<string, number[]>) => {
  const input = streams(values);
  return { pluginId, connectorTargets: [], streams: input, midiGroups: groupMidiStreams(input) };
};

export async function catalogueSample(world: WorldDescriptor): Promise<WorldRuntimeInput | null> {
  if (world.source !== "first-party") return null;
  switch (world.id) {
    case MIDI_CLIP_WORLD_ID:
      return buildMidiWorldInput({
        ...sample,
        runtimeData: sampleRuntime(MIDI_CLIP_PLUGIN_ID, { pitch, time, duration, velocity }),
      });
    case MUSICXML_SCORE_WORLD_ID: {
      const { buildScorePluginRuntimeData } = await import("$lib/studio/plugins/scoreRuntime");
      return buildMusicXmlWorldInput({
        ...sample,
        scoreData: buildScorePluginRuntimeData(sampleRuntime(MUSIC_SCORE_PLUGIN_ID, measured)),
      });
    }
    case TONE_WORLD_ID:
      return buildToneWorldInput({
        ...sample,
        streams: streams({
          ...measured,
          tone_sample_set: [2],
          tone_sample_index: [1, 5, 9, 3, 10, 4, 8, 2, 12, 6, 11, 7],
          tone_visual_variant: [1],
          tone_color_r: [1.3],
          tone_color_g: [0.9],
          tone_color_b: [1.5],
          tone_shape_sides: [5],
          tone_reactivity: [2],
        }).map(({ feature_path, data }) => ({ path: feature_path, data })),
      });
    default:
      return null;
  }
}

// The MIDI and notation runtimes export files. Audition that same phrase at the default tempo.
export function auditionSample(context: AudioContext, onEnd: () => void) {
  const start = context.currentTime + 0.04;
  const secondsPerBeat = 60 / 120;
  pitch.forEach((note, i) => {
    const at = start + time[i] * secondsPerBeat;
    const end = at + duration[i] * secondsPerBeat;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 440 * 2 ** ((note - 69) / 12);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime((0.13 * velocity[i]) / 127, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, end + 0.15);
    oscillator.connect(gain).connect(context.destination);
    if (i === pitch.length - 1) oscillator.onended = onEnd;
    oscillator.start(at);
    oscillator.stop(end + 0.16);
  });
}
