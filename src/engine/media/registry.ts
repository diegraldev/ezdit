import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  Input,
  type InputVideoTrack,
  VideoSampleSink,
} from 'mediabunny';
import { MediaError, wrapMediaError } from './errors';
import { SerialQueue } from './serialQueue';
import type { MediaAsset, Rotation } from './types';

export interface VideoRuntime {
  input: Input;
  track: InputVideoTrack;
  sink: VideoSampleSink;
  packets: EncodedPacketSink;
  width: number;
  height: number;
  duration: number;
  fps: number | null;
  rotation: Rotation;
  /** Serializes every decode on this track to avoid competing decoders. */
  queue: SerialQueue;
}

async function openVideoRuntime(asset: MediaAsset): Promise<VideoRuntime> {
  const input = new Input({ source: new BlobSource(asset.file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) {
      throw new MediaError('unsupported', `"${asset.name}" can no longer be read.`);
    }
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new MediaError('no-video', `"${asset.name}" has no video track.`);
    if (!(await track.canDecode())) {
      throw new MediaError(
        'unsupported-codec',
        `This browser cannot decode the video codec in "${asset.name}".`,
      );
    }

    return {
      input,
      track,
      sink: new VideoSampleSink(track),
      packets: new EncodedPacketSink(track),
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
      duration: await track.computeDuration(),
      fps: asset.metadata.fps,
      rotation: asset.metadata.rotation,
      queue: new SerialQueue(),
    };
  } catch (error) {
    input.dispose();
    throw wrapMediaError(error, 'decode-failed', `Could not open "${asset.name}".`);
  }
}

/**
 * Assets registered with the engine and their lazily opened decoders. The source
 * is a `File`, so mediabunny performs ranged reads from disk and no video is ever
 * held in memory as a whole.
 */
export class MediaRegistry {
  private readonly assets = new Map<string, MediaAsset>();
  private readonly videos = new Map<string, Promise<VideoRuntime>>();

  add(asset: MediaAsset): void {
    this.assets.set(asset.id, asset);
  }

  has(assetId: string): boolean {
    return this.assets.has(assetId);
  }

  get(assetId: string): MediaAsset {
    const asset = this.assets.get(assetId);
    if (!asset) {
      throw new MediaError('not-found', 'That media asset is no longer in the project.');
    }
    return asset;
  }

  list(): MediaAsset[] {
    return [...this.assets.values()];
  }

  getVideo(assetId: string): Promise<VideoRuntime> {
    const asset = this.get(assetId);
    if (!asset.metadata.hasVideo) {
      throw new MediaError('no-video', `"${asset.name}" has no video track.`);
    }

    const existing = this.videos.get(assetId);
    if (existing) return existing;

    const opened = openVideoRuntime(asset);
    this.videos.set(assetId, opened);
    opened.catch(() => {
      if (this.videos.get(assetId) === opened) this.videos.delete(assetId);
    });
    return opened;
  }

  remove(assetId: string): void {
    this.assets.delete(assetId);
    const video = this.videos.get(assetId);
    this.videos.delete(assetId);
    video
      ?.then((runtime) => runtime.input.dispose())
      .catch(() => {
        // Opening already failed and disposed the input.
      });
  }

  dispose(): void {
    for (const video of this.videos.values()) {
      video
        .then((runtime) => runtime.input.dispose())
        .catch(() => {
          // Opening already failed and disposed the input.
        });
    }
    this.videos.clear();
    this.assets.clear();
  }
}
