import dogSvg from './assets/beagle/dog-rig.svg?raw';
import dogRigJson from './assets/beagle/dog-rig.json?raw';

type Side = 'left' | 'right';
type Point = { x: number; y: number };

export interface DogRigPose {
  centerX: number;
  baseY: number;
  gazeX: number;
  gazeY: number;
  paws: Record<Side, { pos: Point; mode: string; idleWeight: number; curlWeight: number; impactSquash: number }>;
  tail: { reach: number; tipX: number; tipY: number; hover: number; impactSquash: number };
}
const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE = 2048;
const SCALE = 0.125;
const rig = JSON.parse(dogRigJson) as {
  anchors: {
    leftArm: { shoulder: [number, number]; mouseShoulder: [number, number]; pawTip: [number, number] };
    rightArm: { shoulder: [number, number]; pawTip: [number, number] };
    tail: { root: [number, number] };
    eyes: Record<Side, { maxOffset: [number, number] }>;
  };
};

function makeImage(root: SVGSVGElement): HTMLImageElement {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  return image;
}

function pathFor(root: SVGSVGElement, id: string): string {
  return root.querySelector<SVGPathElement>(`#${id}`)?.getAttribute('d') ?? '';
}

/** Keeps the reference drawing intact at rest and animates only its movable parts. */
export class DogRigRenderer {
  private body: HTMLImageElement;
  private head: HTMLImageElement;
  private tail: HTMLImageElement;
  private arms: Record<Side, HTMLImageElement>;
  private pupils: Record<Side, HTMLImageElement>;
  private eyeClips: Record<Side, Path2D>;

  constructor() {
    const parsed = new DOMParser().parseFromString(dogSvg, 'image/svg+xml');
    const source = parsed.documentElement as unknown as SVGSVGElement;
    const layer = (ids: string[]): SVGSVGElement => {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('xmlns', SVG_NS);
      svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
      svg.setAttribute('width', String(SIZE));
      svg.setAttribute('height', String(SIZE));
      const defs = source.querySelector('defs');
      if (defs) svg.appendChild(defs.cloneNode(true));
      for (const id of ids) {
        const element = source.querySelector(`#${id}`);
        if (element) {
          const copy = element.cloneNode(true) as Element;
          copy.removeAttribute('display');
          svg.appendChild(copy);
        }
      }
      return svg;
    };

    this.body = makeImage(layer(['body']));
    const head = layer(['head', 'face-eyes']);
    head.querySelector('#eye-left-pupil-container')?.remove();
    head.querySelector('#eye-right-pupil-container')?.remove();
    this.head = makeImage(head);
    this.tail = makeImage(layer(['tail']));
    this.arms = {
      left: makeImage(layer(['arm-left-idle'])),
      right: makeImage(layer(['arm-right-idle'])),
    };
    this.pupils = {
      left: makeImage(layer(['eye-left-pupil'])),
      right: makeImage(layer(['eye-right-pupil'])),
    };
    this.eyeClips = {
      left: new Path2D(pathFor(source, 'eye-left-white')),
      right: new Path2D(pathFor(source, 'eye-right-white')),
    };
  }

  private origin(pose: Pick<DogRigPose, 'centerX' | 'baseY'>): Point {
    return { x: pose.centerX - 196 + 72, y: pose.baseY - 308 + 60 };
  }

  getIdlePaw(centerX: number, baseY: number, side: Side): Point {
    const origin = this.origin({ centerX, baseY });
    const [x, y] = side === 'left' ? rig.anchors.leftArm.pawTip : rig.anchors.rightArm.pawTip;
    return { x: origin.x + x * SCALE, y: origin.y + y * SCALE };
  }

  private drawLayer(ctx: CanvasRenderingContext2D, image: HTMLImageElement, origin: Point, alpha = 1): void {
    if (!image.complete || !image.naturalWidth || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.drawImage(image, origin.x, origin.y, SIZE * SCALE, SIZE * SCALE);
    ctx.restore();
  }

  drawTail(ctx: CanvasRenderingContext2D, pose: DogRigPose): void {
    const origin = this.origin(pose);
    const reach = Math.max(0, Math.min(1, pose.tail.reach));
    this.drawLayer(ctx, this.tail, origin, 1 - reach);
    if (reach < 0.005) return;

    const root = {
      x: origin.x + rig.anchors.tail.root[0] * SCALE,
      y: origin.y + rig.anchors.tail.root[1] * SCALE,
    };
    const tip = { x: pose.tail.tipX, y: pose.tail.tipY - pose.tail.hover };
    const cp1 = { x: root.x + 35, y: root.y + 5 };
    const cp2 = { x: Math.max(root.x + 44, tip.x + 26), y: tip.y - 22 };
    const left: Point[] = [];
    const right: Point[] = [];
    for (let i = 0; i <= 28; i++) {
      const t = i / 28;
      const u = 1 - t;
      const x = u ** 3 * root.x + 3 * u ** 2 * t * cp1.x + 3 * u * t ** 2 * cp2.x + t ** 3 * tip.x;
      const y = u ** 3 * root.y + 3 * u ** 2 * t * cp1.y + 3 * u * t ** 2 * cp2.y + t ** 3 * tip.y;
      const dx = 3 * u ** 2 * (cp1.x - root.x) + 6 * u * t * (cp2.x - cp1.x) + 3 * t ** 2 * (tip.x - cp2.x);
      const dy = 3 * u ** 2 * (cp1.y - root.y) + 6 * u * t * (cp2.y - cp1.y) + 3 * t ** 2 * (tip.y - cp2.y);
      const length = Math.hypot(dx, dy) || 1;
      const width = (11 - 4 * t) * (1 + pose.tail.impactSquash * 0.08);
      left.push({ x: x - dy / length * width, y: y + dx / length * width });
      right.push({ x: x + dy / length * width, y: y - dx / length * width });
    }
    const shape = new Path2D();
    shape.moveTo(left[0].x, left[0].y);
    left.slice(1).forEach(p => shape.lineTo(p.x, p.y));
    right.reverse().forEach(p => shape.lineTo(p.x, p.y));
    shape.closePath();
    ctx.save();
    ctx.globalAlpha *= reach;
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.8;
    const gradient = ctx.createLinearGradient(root.x, root.y, tip.x, tip.y);
    gradient.addColorStop(0, '#55443a');
    gradient.addColorStop(0.36, '#55443a');
    gradient.addColorStop(0.37, '#d39c65');
    gradient.addColorStop(0.72, '#d39c65');
    gradient.addColorStop(0.73, '#ffffff');
    gradient.addColorStop(1, '#ffffff');
    ctx.fillStyle = gradient;
    ctx.strokeStyle = '#000000';
    ctx.fill(shape);
    ctx.stroke(shape);
    ctx.restore();
  }

  drawBody(ctx: CanvasRenderingContext2D, pose: DogRigPose): void {
    this.drawLayer(ctx, this.body, this.origin(pose));
  }

  drawHead(ctx: CanvasRenderingContext2D, pose: DogRigPose): void {
    const origin = this.origin(pose);
    this.drawLayer(ctx, this.head, origin);
    for (const side of ['left', 'right'] as const) {
      const pupil = this.pupils[side];
      if (!pupil.complete || !pupil.naturalWidth) continue;
      ctx.save();
      ctx.translate(origin.x, origin.y);
      ctx.scale(SCALE, SCALE);
      ctx.clip(this.eyeClips[side]);
      const [maxX, maxY] = rig.anchors.eyes[side].maxOffset;
      ctx.translate(pose.gazeX * maxX * 0.9, pose.gazeY * maxY * 0.88);
      ctx.drawImage(pupil, 0, 0);
      ctx.restore();
    }
  }

  drawArm(ctx: CanvasRenderingContext2D, pose: DogRigPose, side: Side, phase: 'active' | 'idle'): void {
    const origin = this.origin(pose);
    const paw = pose.paws[side];
    const idle = Math.max(0, Math.min(1, paw.idleWeight));
    const onMouse = paw.mode === 'mouse';
    if (phase === 'idle') {
      this.drawLayer(ctx, this.arms[side], origin, idle);
      return;
    }
    const active = Math.max(0, 1 - idle);
    if (active < 0.005) return;

    const [sx, sy] = side === 'left'
      ? (onMouse ? rig.anchors.leftArm.mouseShoulder : rig.anchors.leftArm.shoulder)
      : rig.anchors.rightArm.shoulder;
    const shoulder = { x: origin.x + sx * SCALE, y: origin.y + sy * SCALE };
    const tip = paw.pos;
    const dx = tip.x - shoulder.x;
    const dy = tip.y - shoulder.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const wrist = { x: tip.x - dx / len * 9, y: tip.y - dy / len * 9 };
    const bend = side === 'left' ? -7 : 7;
    const rootWidth = onMouse ? 8.5 : 10;
    const wristWidth = 7.5;
    const cp1 = { x: shoulder.x + dx * 0.32 + bend, y: shoulder.y + dy * 0.2 };
    const cp2 = { x: shoulder.x + dx * 0.73 + bend, y: shoulder.y + dy * 0.72 };
    const path = new Path2D();
    path.moveTo(shoulder.x + nx * rootWidth, shoulder.y + ny * rootWidth);
    path.bezierCurveTo(cp1.x + nx * 10, cp1.y + ny * 10, cp2.x + nx * wristWidth, cp2.y + ny * wristWidth, wrist.x + nx * wristWidth, wrist.y + ny * wristWidth);
    path.lineTo(wrist.x - nx * wristWidth, wrist.y - ny * wristWidth);
    path.bezierCurveTo(cp2.x - nx * wristWidth, cp2.y - ny * wristWidth, cp1.x - nx * 10, cp1.y - ny * 10, shoulder.x - nx * rootWidth, shoulder.y - ny * rootWidth);
    path.closePath();
    ctx.save();
    ctx.globalAlpha *= active;
    if (onMouse) {
      // The shoulder sits on the white torso edge. Its fill stays opaque so
      // the face/body outline behind it cannot show through the upper arm.
      ctx.fillStyle = '#ffffff';
    } else {
      ctx.fillStyle = '#ffffff';
    }
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.8;
    ctx.lineJoin = 'round';
    ctx.fill(path);
    if (onMouse) {
      const edge = ctx.createLinearGradient(shoulder.x, shoulder.y, wrist.x, wrist.y);
      edge.addColorStop(0, 'rgba(0, 0, 0, 0.35)');
      edge.addColorStop(0.25, 'rgba(0, 0, 0, 0.72)');
      edge.addColorStop(0.55, '#000000');
      edge.addColorStop(1, '#000000');
      ctx.strokeStyle = edge;
      ctx.lineCap = 'round';
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(shoulder.x + nx * rootWidth * sign, shoulder.y + ny * rootWidth * sign);
        ctx.bezierCurveTo(
          cp1.x + nx * 10 * sign, cp1.y + ny * 10 * sign,
          cp2.x + nx * wristWidth * sign, cp2.y + ny * wristWidth * sign,
          wrist.x + nx * wristWidth * sign, wrist.y + ny * wristWidth * sign,
        );
        ctx.stroke();
      }
    } else {
      ctx.stroke(path);
    }
    const palmRx = paw.mode === 'mouse' ? 16 : 19;
    const palmRy = paw.mode === 'mouse' ? 13.5 : 16;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#000000';
    ctx.beginPath();
    ctx.ellipse(tip.x, tip.y - 2, palmRx * (1 + paw.impactSquash * 0.08), palmRy * (1 - paw.impactSquash * 0.07), side === 'left' ? -0.12 : 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (!onMouse) {
      ctx.fillStyle = '#d39c65';
      ctx.beginPath();
      ctx.ellipse(shoulder.x, shoulder.y - 3, 9, 8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
