import artworkSvg from './assets/beagle-left-panting/rig.svg?raw';
import artworkJson from './assets/beagle-left-panting/rig.json?raw';
import werIdleUrl from './assets/beagle-left-panting/wer-idle.svg';
import werLoopUrl from './assets/beagle-left-panting/wer-loop.png';
import type { DogRigPose } from './dogRigRenderer';

type Side = 'left' | 'right';
type Point = { x: number; y: number };
type PawPose = 'idle' | 'mouse' | 'keyboard';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = 2048;
const SCALE = 0.125;
const rig = JSON.parse(artworkJson) as {
  artworkTransform: { scale: number; translate: [number, number] };
  arms: Record<Side, {
    shoulder: [number, number];
    pawTip: [number, number];
    poses: Record<PawPose, { wrist: [number, number]; pawTip: [number, number] }>;
  }>;
  tail: { root: [number, number] };
  eyes: Record<Side, { clipPath: string; scleraCenter: [number, number] }>;
};

function imageFor(svg: SVGSVGElement): HTMLImageElement {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  return image;
}

/** SVG layers stay in registration; only eyes, forelegs, paws and tail move. */
export class PantingDogRigRenderer {
  private readonly body: HTMLImageElement;
  private readonly head: HTMLImageElement;
  private readonly tailIdle: HTMLImageElement;
  private readonly idleArms: Record<Side, HTMLImageElement>;
  private readonly activePaws: Record<Side, Record<'mouse' | 'keyboard', HTMLImageElement>>;
  private readonly pupils: Record<Side, HTMLImageElement>;
  private readonly eyeClips: Record<Side, Path2D>;
  private werIdle: HTMLImageElement | null = null;
  private werLoop: HTMLImageElement | null = null;
  private werCycleStartedAt: number | null = null;

  constructor() {
    const source = new DOMParser().parseFromString(artworkSvg, 'image/svg+xml').documentElement;
    const sourceArtwork = source.querySelector('#artwork');
    const layer = (ids: string[]): HTMLImageElement => {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('xmlns', SVG_NS);
      svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
      svg.setAttribute('width', String(SIZE));
      svg.setAttribute('height', String(SIZE));
      const wrapper = document.createElementNS(SVG_NS, 'g');
      wrapper.setAttribute('transform', sourceArtwork?.getAttribute('transform') ?? '');
      const defs = source.querySelector('defs');
      if (defs) wrapper.appendChild(defs.cloneNode(true));
      for (const id of ids) {
        const original = source.querySelector(`#${id}`);
        if (!original) continue;
        const copy = original.cloneNode(true) as Element;
        copy.removeAttribute('style');
        wrapper.appendChild(copy);
      }
      svg.appendChild(wrapper);
      return imageFor(svg);
    };

    this.body = layer(['base-body']);
    this.head = layer(['base-head', 'eye-left-white', 'eye-right-white', 'mouth-tongue']);
    this.tailIdle = layer(['tail-idle']);
    this.idleArms = { left: layer(['arm-left']), right: layer(['arm-right']) };
    this.activePaws = {
      left: { mouse: layer(['paw-left-mouse']), keyboard: layer(['paw-left-keyboard']) },
      right: { mouse: layer(['paw-right-mouse']), keyboard: layer(['paw-right-keyboard']) },
    };
    // Pupil artwork is extracted without its clip parent; Canvas applies the
    // original eye path after the artwork transform has been restored.
    this.pupils = { left: layer(['eye-left-pupil']), right: layer(['eye-right-pupil']) };
    this.eyeClips = {
      left: new Path2D(source.querySelector(`#${rig.eyes.left.clipPath} path`)?.getAttribute('d') ?? ''),
      right: new Path2D(source.querySelector(`#${rig.eyes.right.clipPath} path`)?.getAttribute('d') ?? ''),
    };

    const werImage = new Image();
    werImage.onload = () => { this.werIdle = werImage; };
    werImage.src = werIdleUrl;
    const loopImage = new Image();
    loopImage.onload = () => { this.werLoop = loopImage; };
    loopImage.src = werLoopUrl;
  }

  private idleMix(pose: DogRigPose): number {
    if (!this.werIdle && !this.werLoop) return 0;
    const paws = Math.min(pose.paws.left.idleWeight, pose.paws.right.idleWeight);
    return Math.max(0, Math.min(1, paws * (1 - pose.tail.reach)));
  }

  drawWerIdle(ctx: CanvasRenderingContext2D, pose: DogRigPose): void {
    if (!this.werIdle && !this.werLoop) return;
    const alpha = this.idleMix(pose);
    if (alpha < 0.005) {
      this.werCycleStartedAt = null;
      return;
    }
    const origin = this.origin(pose);
    ctx.save();
    ctx.globalAlpha *= alpha;
    if (this.werLoop) {
      const now = performance.now();
      if (alpha < 0.95) this.werCycleStartedAt = null;
      else this.werCycleStartedAt ??= now;
      const frame = this.werCycleStartedAt === null
        ? 0
        : Math.floor((now - this.werCycleStartedAt) / 85) % 17;
      ctx.drawImage(
        this.werLoop,
        (frame % 6) * 298 + 20, Math.floor(frame / 6) * 286 + 40, 268, 240,
        origin.x + 25, origin.y + 34, 196, 176,
      );
    } else if (this.werIdle) {
      ctx.drawImage(this.werIdle, origin.x + 25, origin.y + 42, 196, 166);
    }
    ctx.restore();
  }

  private origin(pose: Pick<DogRigPose, 'centerX' | 'baseY'>): Point {
    return { x: pose.centerX - 124, y: pose.baseY - 198 };
  }

  private point(origin: Point, coords: [number, number]): Point {
    return { x: origin.x + coords[0] * SCALE, y: origin.y + coords[1] * SCALE };
  }

  private drawLayer(ctx: CanvasRenderingContext2D, image: HTMLImageElement, origin: Point, alpha = 1, dx = 0, dy = 0): void {
    if (!image.complete || !image.naturalWidth || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.drawImage(image, origin.x + dx, origin.y + dy, SIZE * SCALE, SIZE * SCALE);
    ctx.restore();
  }

  getIdlePaw(centerX: number, baseY: number, side: Side): Point {
    const origin = this.origin({ centerX, baseY });
    return this.point(origin, rig.arms[side].pawTip);
  }

  getGroomPaw(centerX: number, baseY: number, side: Side): Point {
    const origin = this.origin({ centerX, baseY });
    const eye = this.point(origin, rig.eyes[side].scleraCenter);
    return { x: eye.x, y: eye.y - 22 };
  }

  drawTail(ctx: CanvasRenderingContext2D, pose: DogRigPose): void {
    const origin = this.origin(pose);
    const reach = Math.max(0, Math.min(1, pose.tail.reach));
    const active = 1 - this.idleMix(pose);
    this.drawLayer(ctx, this.tailIdle, origin, (1 - reach) * active);
    if (reach < 0.005) return;
    const root = this.point(origin, rig.tail.root);
    const tip = { x: pose.tail.tipX, y: pose.tail.tipY - pose.tail.hover };
    const cp1 = { x: root.x + 19, y: root.y + 24 };
    const cp2 = { x: Math.max(root.x + 20, tip.x + 20), y: tip.y - 18 };
    const points: Point[] = [];
    const opposite: Point[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const u = 1 - t;
      const x = u ** 3 * root.x + 3 * u ** 2 * t * cp1.x + 3 * u * t ** 2 * cp2.x + t ** 3 * tip.x;
      const y = u ** 3 * root.y + 3 * u ** 2 * t * cp1.y + 3 * u * t ** 2 * cp2.y + t ** 3 * tip.y;
      const dx = 3 * u ** 2 * (cp1.x - root.x) + 6 * u * t * (cp2.x - cp1.x) + 3 * t ** 2 * (tip.x - cp2.x);
      const dy = 3 * u ** 2 * (cp1.y - root.y) + 6 * u * t * (cp2.y - cp1.y) + 3 * t ** 2 * (tip.y - cp2.y);
      const length = Math.hypot(dx, dy) || 1;
      const width = 8 - 4 * t;
      points.push({ x: x - dy / length * width, y: y + dx / length * width });
      opposite.push({ x: x + dy / length * width, y: y - dx / length * width });
    }
    const path = new Path2D();
    path.moveTo(points[0].x, points[0].y);
    points.slice(1).forEach(p => path.lineTo(p.x, p.y));
    opposite.reverse().forEach(p => path.lineTo(p.x, p.y));
    path.closePath();
    ctx.save();
    ctx.globalAlpha *= reach * active;
    const color = ctx.createLinearGradient(root.x, root.y, tip.x, tip.y);
    color.addColorStop(0, '#57483f');
    color.addColorStop(0.3, '#dda05f');
    color.addColorStop(0.72, '#dda05f');
    color.addColorStop(0.73, '#fffafa');
    color.addColorStop(1, '#fffafa');
    ctx.fillStyle = color;
    ctx.strokeStyle = '#080706';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.fill(path);
    ctx.stroke(path);
    ctx.restore();
  }

  drawBody(ctx: CanvasRenderingContext2D, pose: DogRigPose): void {
    this.drawLayer(ctx, this.body, this.origin(pose), 1 - this.idleMix(pose));
  }

  drawHead(ctx: CanvasRenderingContext2D, pose: DogRigPose): void {
    const origin = this.origin(pose);
    ctx.save();
    ctx.globalAlpha *= 1 - this.idleMix(pose);
    this.drawLayer(ctx, this.head, origin);
    for (const side of ['left', 'right'] as const) {
      const pupil = this.pupils[side];
      if (!pupil.complete || !pupil.naturalWidth) continue;
      ctx.save();
      const originalTransform = ctx.getTransform();
      ctx.translate(origin.x, origin.y);
      ctx.scale(SCALE, SCALE);
      ctx.translate(...rig.artworkTransform.translate);
      ctx.scale(rig.artworkTransform.scale, rig.artworkTransform.scale);
      ctx.clip(this.eyeClips[side]);
      ctx.setTransform(originalTransform);
      // The authored pupils start at the left edge of each eye. Center them
      // at neutral gaze, then travel across the available white area.
      const dx = (pose.gazeX + 1) * 75 * SCALE;
      const dy = pose.gazeY * 30 * SCALE;
      ctx.drawImage(pupil, origin.x + dx, origin.y + dy, SIZE * SCALE, SIZE * SCALE);
      ctx.restore();
    }
    ctx.restore();
  }

  drawArm(ctx: CanvasRenderingContext2D, pose: DogRigPose, side: Side, phase: 'active' | 'idle' | 'front'): void {
    const origin = this.origin(pose);
    const paw = pose.paws[side];
    const idle = Math.max(0, Math.min(1, paw.idleWeight));
    const activeDog = 1 - this.idleMix(pose);
    const dragged = paw.mode === 'scruff';
    if (phase === 'idle') {
      this.drawLayer(ctx, this.idleArms[side], origin, (dragged ? 1 : idle) * activeDog);
      return;
    }
    if ((phase === 'front') !== (paw.mode === 'groom')) return;
    if (dragged) return;
    const active = (1 - idle) * activeDog;
    if (active < 0.005) return;
    const kind = paw.mode === 'mouse' ? 'mouse' : 'keyboard';
    const anchors = rig.arms[side];
    const variant = anchors.poses[kind];
    const shoulder = this.point(origin, anchors.shoulder);
    const tipAtRest = this.point(origin, variant.pawTip);
    const offset = { x: paw.pos.x - tipAtRest.x, y: paw.pos.y - tipAtRest.y };
    const wrist = this.point(origin, variant.wrist);
    wrist.x += offset.x;
    wrist.y += offset.y;
    const dx = wrist.x - shoulder.x;
    const dy = wrist.y - shoulder.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    const rootWidth = 10.5;
    const endWidth = 6.5;
    const bend = side === 'left' ? -5 : 5;
    const cp1 = { x: shoulder.x + dx * 0.29 + bend, y: shoulder.y + dy * 0.31 };
    const cp2 = { x: shoulder.x + dx * 0.73 + bend, y: shoulder.y + dy * 0.74 };
    const path = new Path2D();
    path.moveTo(shoulder.x + nx * rootWidth, shoulder.y + ny * rootWidth);
    path.bezierCurveTo(cp1.x + nx * rootWidth, cp1.y + ny * rootWidth, cp2.x + nx * endWidth, cp2.y + ny * endWidth, wrist.x + nx * endWidth, wrist.y + ny * endWidth);
    path.lineTo(wrist.x - nx * endWidth, wrist.y - ny * endWidth);
    path.bezierCurveTo(cp2.x - nx * endWidth, cp2.y - ny * endWidth, cp1.x - nx * rootWidth, cp1.y - ny * rootWidth, shoulder.x - nx * rootWidth, shoulder.y - ny * rootWidth);
    path.closePath();
    ctx.save();
    ctx.globalAlpha *= active;
    ctx.fillStyle = '#fffafa';
    ctx.strokeStyle = '#080706';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.fill(path);
    ctx.stroke(path);
    this.drawLayer(ctx, this.activePaws[side][kind], origin, 1, offset.x, offset.y);
    ctx.restore();
  }
}
