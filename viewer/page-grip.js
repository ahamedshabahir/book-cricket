import { MathUtils, Quaternion, Vector3 } from "three";

// Each pair of UVs marks where the finger rests on the closed and lifted book.
// The thumb enters from the tail edge. The other fingers bear on the cover.
const CONTACTS = [
  {
    name: "Thumb",
    closed: [0.6, 1], open: [0.721, 0.99],
    straight: [0.8, -0.06, -0.6], curled: [0.81, 0.25, -0.53],
    delay: 0.09,
  },
  {
    name: "Index",
    closed: [0.842, 0.9], open: [0.99, 0.95],
    straight: [0.72, -0.49, -0.49], curled: [0.78, -0.1, -0.62],
    delay: 0, clearance: 0.0035, rise: 0.0025,
  },
  {
    name: "Middle",
    closed: [0.772, 0.79], open: [0.707, 0.714],
    straight: [0.61, -0.12, -0.78], curled: [0.76, -0.36, -0.54],
    delay: 0.14, clearance: 0.0014,
  },
  {
    name: "Ring",
    closed: [0.624, 0.756], open: [0.574, 0.713],
    straight: [0.51, -0.16, -0.85], curled: [0.65, -0.45, -0.61],
    delay: 0.2, clearance: 0.005,
  },
  {
    name: "Little",
    closed: [0.359, 0.777], open: [0.399, 0.751],
    straight: [0.42, -0.18, -0.89], curled: [0.54, -0.59, -0.6],
    delay: 0.26, clearance: 0.007,
  },
];

const UP = new Vector3(0, 1, 0);
const TAIL = new Vector3(0, 0, 1);
const ACROSS_WRIST = new Vector3(0.59, 0, 0.807).normalize();
const ALONG_ARM = new Vector3(0.807, 0, -0.59).normalize();
const WRIST = new Vector3(0.002, 0.034, 0.109);
const ELBOW = WRIST.clone().addScaledVector(ALONG_ARM, -0.25);

class Finger {
  constructor(hand, contact) {
    this.contact = contact;
    this.thumb = contact.name === "Thumb";
    this.base = hand.getObjectByName(contact.name);
    this.middle = hand.getObjectByName(contact.name + "_middle");
    this.end = hand.getObjectByName(contact.name + "_distal");
    this.knuckle = this.base.getWorldPosition(new Vector3());
    this.restProximal = this.middle.position.clone().normalize();
    this.restMiddle = this.end.position.clone().normalize();
    this.proximalLength = this.middle.position.length();
    this.middleLength = this.end.position.length();
    const { axis, surface } = this.end.userData.fingerPad;
    this.tipAxis = new Vector3(...axis);
    this.skin = surface.map((point) => new Vector3(...point));
    this.straight = new Vector3(...contact.straight).normalize();
    this.curled = new Vector3(...contact.curled).normalize();
    this.bend = this.thumb ? new Vector3(0.54, -0.42, 0.74) : new Vector3(0.45, 0.85, -0.31);
    const tipLength = Math.max(...this.skin.map((p) => p.dot(this.tipAxis)));
    this.distalLength = tipLength * 0.72;
    if (this.thumb) this.skin = this.skin.filter((p) => p.dot(this.tipAxis) > 0.48 * tipLength);
    this.target = new Vector3();
    this.normal = new Vector3();
    this.tip = new Vector3();
    this.nextTip = new Vector3();
    this.pad = new Vector3();
    this.line = new Vector3();
    this.side = new Vector3();
    this.proximal = new Vector3();
    this.intermediate = new Vector3();
    this.distalRotation = new Quaternion();
    this.rotation = new Quaternion();
  }

  // The surface normal moves across the fleshy pad as the sheet rolls.
  // A soft minimum over the scanned fingertip avoids jumps between vertices.
  findPad() {
    this.rotation.copy(this.distalRotation).invert();
    this.side.copy(this.normal).applyQuaternion(this.rotation);
    let nearest = Infinity;
    for (const point of this.skin) nearest = Math.min(nearest, point.dot(this.side));
    this.pad.set(0, 0, 0);
    let total = 0;
    for (const point of this.skin) {
      const weight = Math.exp((nearest - point.dot(this.side)) / 0.00055);
      this.pad.addScaledVector(point, weight);
      total += weight;
    }
    this.pad.divideScalar(total).applyQuaternion(this.distalRotation);
  }

  place(book, lift, wrist, inversePalm) {
    const { closed, open, delay } = this.contact;
    const t = MathUtils.smoothstep(lift, delay, 1);
    const tuck = this.thumb ? 0.02 * Math.sin(Math.PI * t) ** 2 : 0;
    const u = MathUtils.lerp(closed[0], open[0], t) - tuck;
    const v = MathUtils.lerp(closed[1], open[1], t);
    const packet = this.thumb ? 0.12 : 0.925;
    book.leafPoint(u, v, this.thumb ? 0 : 1, packet, this.target);
    book.leafNormal(u, v, packet, this.normal);
    if (this.thumb) {
      const under = MathUtils.smoothstep(lift, 0.13, 0.78);
      this.normal.negate().lerp(TAIL, 1 - 0.82 * under).normalize();
      this.target.z += 0.0022 + 0.007 * (1 - under);
      // Rest at the same height while the closed book switches to a new page.
      const restHeight = 0.011;
      const contactHeight = (this.target.y + restHeight + Math.hypot(this.target.y - restHeight, 0.001)) / 2;
      this.target.y = MathUtils.lerp(restHeight, contactHeight, under);
    }
    this.target.addScaledVector(this.normal, 0.0009 + t * (this.contact.clearance || 0));
    // The fore-edge rolls back toward the middle phalanx as the corner rises.
    // Leave clearance for that joint as the pad follows the outside of the curl.
    this.target.y += t * (this.contact.rise || 0);
    this.target.sub(wrist).applyQuaternion(inversePalm);
    this.normal.applyQuaternion(inversePalm);
    this.tip.lerpVectors(this.straight, this.curled, t)
      .normalize().applyQuaternion(inversePalm);
    this.solveBend(t);
  }

  solveBend(t) {
    // The distal joint flexes with the middle joint. For a given flexion angle,
    // the reach of the three phalanges is fixed. Solve its length, then aim the
    // chain in the finger's bend plane. This keeps the nail and knuckle aligned.
    const coupling = this.thumb
      ? 0.56
      : MathUtils.lerp(0.26, this.contact.name === "Index" ? 0.08 : 0.41, t);
    const passes = this.thumb ? 12 : 7;
    for (let pass = 0; pass < passes; pass++) {
      this.distalRotation.setFromUnitVectors(this.tipAxis, this.tip);
      this.findPad();
      this.line.copy(this.target).sub(this.knuckle).sub(this.pad)
        .addScaledVector(this.tip, this.distalLength);
      let reach = this.line.length();
      if (this.thumb) {
        // Ease into full extension so the thumb does not lock straight mid-turn.
        const limit = this.proximalLength + this.middleLength + this.distalLength - 0.00045;
        reach = (reach + limit - Math.hypot(reach - limit, 0.001)) / 2;
      }
      this.line.normalize();
      this.side.copy(this.bend).addScaledVector(this.line, -this.line.dot(this.bend)).normalize();
      let low = 0, high = this.thumb ? 1.52 : 1.90;
      let x, y, flex, endFlex;
      for (let step = 0; step < 13; step++) {
        flex = (low + high) / 2;
        endFlex = (1 + coupling) * flex;
        x = this.proximalLength + this.middleLength * Math.cos(flex) + this.distalLength * Math.cos(endFlex);
        y = this.middleLength * Math.sin(flex) + this.distalLength * Math.sin(endFlex);
        if (x * x + y * y > reach * reach) low = flex;
        else high = flex;
      }
      const angle = Math.atan2(y, x);
      this.direction(this.proximal, angle);
      this.direction(this.intermediate, angle - flex);
      this.direction(this.nextTip, angle - endFlex);
      // Relax each contact estimate to avoid alternating between sides of the thumb pad.
      if (this.thumb && pass + 1 < passes) this.tip.lerp(this.nextTip, 0.4).normalize();
      else this.tip.copy(this.nextTip);
    }
    this.distalRotation.setFromUnitVectors(this.tipAxis, this.tip);
    this.base.quaternion.setFromUnitVectors(this.restProximal, this.proximal);
    this.rotation.copy(this.base.quaternion).invert();
    this.intermediate.applyQuaternion(this.rotation);
    this.middle.quaternion.setFromUnitVectors(this.restMiddle, this.intermediate);
    this.rotation.multiplyQuaternions(this.base.quaternion, this.middle.quaternion).invert();
    this.end.quaternion.multiplyQuaternions(this.rotation, this.distalRotation);
  }

  direction(out, angle) {
    return out.copy(this.line).multiplyScalar(Math.cos(angle))
      .addScaledVector(this.side, Math.sin(angle));
  }
}

export class PageGrip {
  constructor(hand) {
    this.hand = hand;
    this.palm = hand.getObjectByName("Palm");
    // The standalone model opens on the held pose. Measure the skeleton in
    // its bind pose before fitting it to the current page thickness.
    hand.traverse((object) => {
      if (object.isBone) object.quaternion.identity();
      if (!object.isSkinnedMesh) return;
      object.castShadow = object.receiveShadow = true;
      object.frustumCulled = false;
      object.material.map.anisotropy = 8;
    });
    hand.updateMatrixWorld(true);
    this.fingers = CONTACTS.map((contact) => new Finger(hand, contact));
    this.inversePalm = new Quaternion();
    this.roll = new Quaternion();
  }

  update(book, lift) {
    const turn = MathUtils.smoothstep(lift, 0.04, 0.97);
    const { hand, palm } = this;
    hand.quaternion.setFromAxisAngle(UP, -0.026 * (1 - turn));
    hand.position.copy(WRIST).sub(ELBOW)
      .addScaledVector(ALONG_ARM, -0.023 * (1 - turn))
      .applyQuaternion(hand.quaternion).add(ELBOW);
    palm.quaternion.setFromAxisAngle(ACROSS_WRIST, -0.29 + 0.19 * turn);
    palm.quaternion.multiply(this.roll.setFromAxisAngle(ALONG_ARM, -0.035 + 0.095 * turn));
    this.inversePalm.multiplyQuaternions(hand.quaternion, palm.quaternion).invert();
    for (const finger of this.fingers) finger.place(book, lift, hand.position, this.inversePalm);
  }
}
