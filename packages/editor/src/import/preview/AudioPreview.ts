import { drawWaveform } from '../../audio/waveform';
import { formatDuration, type PreviewFacts } from './facts';
import { previewUrl, type PreviewSource, type PreviewSurface } from './PreviewSurface';

const WAVE_HEIGHT = 96;

/** A clip's length, channels and rate: said above its settings, and settled into them for its tile's line. */
export function clipFacts(clip: { readonly seconds: number; readonly channels: number; readonly sampleRate: number }): PreviewFacts {
  const line = `${formatDuration(clip.seconds)} · ${clip.channels === 1 ? 'mono' : `${clip.channels} channels`} · ${Math.round(
    clip.sampleRate / 1000,
  )} kHz`;
  const facts = { seconds: clip.seconds, channels: clip.channels, sampleRate: clip.sampleRate };
  return {
    describe: () => [line],
    settle: (settings) => (settings.kind === 'audio' ? { ...settings, facts } : settings),
  };
}

/**
 * A waveform, and a button to hear it.
 *
 * The waveform earns its place for the same reason the image does: it is what
 * distinguishes a clip that starts with two seconds of silence, or that is
 * clipped to the ceiling, from one that is fine — and both are decisions about
 * the file rather than about the settings.
 *
 * Decoded through `AudioContext`, which also answers the three things worth
 * knowing about a sound file: how long, how many channels, at what rate.
 */
export class AudioPreview implements PreviewSurface {
  private context: AudioContext | null = null;
  private audio: HTMLAudioElement | null = null;
  private element: HTMLElement | null = null;
  private resize: ResizeObserver | null = null;

  async open(container: HTMLElement, source: PreviewSource): Promise<PreviewFacts | null> {
    const url = previewUrl(source);
    const panel = document.createElement('div');
    panel.className = 'flex h-full w-full flex-col items-center justify-center gap-3 p-6';
    container.append(panel);
    this.element = panel;

    const canvas = document.createElement('canvas');
    canvas.className = 'w-full';
    canvas.height = WAVE_HEIGHT;
    panel.append(canvas);

    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = url;
    audio.className = 'w-full';
    panel.append(audio);
    this.audio = audio;

    try {
      const response = await fetch(url);
      const bytes = await response.arrayBuffer();
      // Its own context, closed on dispose: the editor's audio graph belongs to
      // play mode, and a file that is not imported yet has no business in it.
      this.context = new AudioContext();
      const buffer = await this.context.decodeAudioData(bytes);
      drawWaveform(canvas, buffer);
      // A canvas is `w-full` in CSS but a fixed pixel buffer underneath, so a
      // panel that changes width leaves the waveform drawn at the old one —
      // stretched or cut, and visibly wrong now that the preview fills the
      // window rather than a 256 px band.
      this.resize = new ResizeObserver(() => drawWaveform(canvas, buffer));
      this.resize.observe(panel);
      return clipFacts({ seconds: buffer.duration, channels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
    } catch {
      // Undecodable by this browser, which is not a reason to refuse the
      // import: the player it ships to may well handle it.
      canvas.remove();
      return null;
    }
  }

  dispose(): void {
    this.resize?.disconnect();
    this.resize = null;
    this.audio?.pause();
    void this.context?.close();
    this.context = null;
    this.element?.remove();
    this.element = null;
  }
}
