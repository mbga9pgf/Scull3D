import * as THREE from 'three';
import type { StrokeState } from './types';

export interface ShellColors {
  hullPrimary: string;
  hullStripe: string;
  bladeAccent: string;
  jerseyColor: string;
}

/**
 * Procedural 3D Olympic 1x Single Scull Racing Shell (v1.2 Sculpted Model)
 *
 * Features:
 *  - Sculpted V-keel racing hull with black carbon bow/stern deck tips, recessed cockpit with
 *    angled coaming rim & wave deflector, white rubber bow ball, and painted bow number fin.
 *  - Authentic 3-stay tubular euro rigger with swivel oarlock gates, carbon sculling oars with
 *    buttons/collars, and asymmetrical striped Hatchet blades.
 *  - Anatomically proportioned sculpted rower facing the stern (+Z) with fitted racing unisuit,
 *    contrast race bib, sculpted head/hair/shades, rowing shoes on the foot stretcher, and real
 *    analytical 2-bone IK for both arms (locked onto the moving oar handles) and legs.
 *
 * Coordinate convention:
 *   Boat travels forward toward -Z (bow is at -Z, stern is at +Z).
 *   Rower sits facing +Z (toward the stern), pushing off the foot stretcher (+Z) and pulling the
 *   handles toward -Z (bow), sweeping the oar blades from bow (-Z) to stern (+Z) through the water!
 */
export class RowingShell3D {
  public readonly root = new THREE.Group();
  private readonly hullGroup = new THREE.Group();

  // Articulated rower & sliding seat parts
  private readonly seatGroup = new THREE.Group();
  private readonly torsoPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();

  // Shoulder sockets inside torsoPivot for live 2-bone arm IK
  private readonly leftShoulderSocket = new THREE.Object3D();
  private readonly rightShoulderSocket = new THREE.Object3D();

  // Sculpted 2-bone arm meshes (placed in hullGroup space via analytical IK)
  private readonly leftUpperArm = new THREE.Group();
  private readonly rightUpperArm = new THREE.Group();
  private readonly leftForearm = new THREE.Group();
  private readonly rightForearm = new THREE.Group();
  private readonly leftElbowJoint = new THREE.Mesh();
  private readonly rightElbowJoint = new THREE.Mesh();
  private readonly leftHand = new THREE.Mesh();
  private readonly rightHand = new THREE.Mesh();

  // Sculpted 2-bone leg meshes (placed in hullGroup space via analytical IK)
  private readonly leftUpperLeg = new THREE.Group();
  private readonly rightUpperLeg = new THREE.Group();
  private readonly leftLowerLeg = new THREE.Group();
  private readonly rightLowerLeg = new THREE.Group();
  private readonly leftKneeJoint = new THREE.Mesh();
  private readonly rightKneeJoint = new THREE.Mesh();

  // Port (-X, rower's right hand when facing +Z) and Starboard (+X, rower's left hand) oars
  private readonly portOarSweep = new THREE.Group();
  private readonly portOarPitch = new THREE.Group();
  private readonly portOarRoll = new THREE.Group();
  private readonly stbdOarSweep = new THREE.Group();
  private readonly stbdOarPitch = new THREE.Group();
  private readonly stbdOarRoll = new THREE.Group();

  // Handle grip IK target markers (children of oar roll groups)
  private readonly portHandleTarget = new THREE.Object3D();
  private readonly stbdHandleTarget = new THREE.Object3D();

  // Blade tip & bow world-position helpers for splash particles
  private readonly portBladeTip = new THREE.Object3D();
  private readonly stbdBladeTip = new THREE.Object3D();
  private readonly bowTip = new THREE.Object3D();

  // Animation phase state
  private strokePhase = 0.0; // 0 = catch, 1 = finish
  private bladeDepth = 0.0; // 0 = lifted (recovery), 1 = submerged (drive)
  private bladeFeather = 1.0; // 0 = squared (vertical), 1 = feathered (horizontal)
  private pitchBob = 0;
  private rollTilt = 0;
  private surgeVisual = 0;
  private wasDriving = false;

  // Reusable scratch vectors (zero per-frame allocations)
  private readonly _vUp = new THREE.Vector3(0, 1, 0);
  private readonly _vA = new THREE.Vector3();
  private readonly _vB = new THREE.Vector3();
  private readonly _vDir = new THREE.Vector3();
  private readonly _vPole = new THREE.Vector3();
  private readonly _vMid = new THREE.Vector3();
  private readonly _vBend = new THREE.Vector3();
  private readonly _vPerp = new THREE.Vector3();
  private readonly _vShoulderL = new THREE.Vector3();
  private readonly _vShoulderR = new THREE.Vector3();
  private readonly _vHandlePort = new THREE.Vector3();
  private readonly _vHandleStbd = new THREE.Vector3();
  private readonly _vJoint = new THREE.Vector3();
  private readonly _invHullMat = new THREE.Matrix4();

  private ghostVisualActive = false;
  private readonly savedMaterials = new Map<
    THREE.Material,
    { opacity: number; transparent: boolean; emissiveHex: number; emissiveIntensity: number }
  >();

  constructor(colors: ShellColors, laneNumber: number) {
    this.root.add(this.hullGroup);
    this.buildHull(colors, laneNumber);
    this.buildRiggerAndOars(colors);
    this.buildRower(colors, laneNumber);

    // Pose cleanly at mid-drive on construction so even static previews look athletic
    this.poseAtPhase(0.45, 0.85, 0.0);
  }

  /**
   * Toggle translucent holographic cyan styling when this shell is replaying a player's Ghost row.
   */
  public setGhostAppearance(enabled: boolean): void {
    if (this.ghostVisualActive === enabled) return;
    this.ghostVisualActive = enabled;
    const ghostTint = new THREE.Color('#22d3ee');

    this.hullGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        if (enabled) {
          if (!this.savedMaterials.has(m)) {
            this.savedMaterials.set(m, {
              opacity: m.opacity,
              transparent: m.transparent,
              emissiveHex: m.emissive.getHex(),
              emissiveIntensity: m.emissiveIntensity,
            });
          }
          m.transparent = true;
          m.opacity = 0.56;
          m.emissive.copy(ghostTint);
          m.emissiveIntensity = 0.42;
          m.needsUpdate = true;
        } else {
          const orig = this.savedMaterials.get(m);
          if (orig) {
            m.opacity = orig.opacity;
            m.transparent = orig.transparent;
            m.emissive.setHex(orig.emissiveHex);
            m.emissiveIntensity = orig.emissiveIntensity;
            m.needsUpdate = true;
          }
        }
      }
      obj.castShadow = !enabled;
    });
  }

  private createBowNumberTexture(laneNumber: number, accentHex: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 128, 20);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 122, 122);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 76px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(laneNumber), 64, 74);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBibTexture(laneNumber: number, vestHex: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = vestHex;
    ctx.fillRect(0, 0, 256, 128);
    // Crisp white racing bib on BOTH front (+Z, u=0.5 -> x=128) and back (-Z, u=0/1 -> x=0/256)
    const drawBibAt = (cx: number) => {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(cx - 34, 24, 68, 72);
      ctx.strokeStyle = 'rgba(15,23,42,0.18)';
      ctx.lineWidth = 3;
      ctx.strokeRect(cx - 34, 24, 68, 72);
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 40px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`0${laneNumber}`, cx, 61);
    };
    drawBibAt(128); // Front chest (+Z)
    drawBibAt(0); // Back seam wrap left
    drawBibAt(256); // Back seam wrap right
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildHull(colors: ShellColors, laneNumber: number): void {
    const hullMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(colors.hullPrimary),
      roughness: 0.16,
      metalness: 0.08,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });
    const stripeMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(colors.hullStripe),
      roughness: 0.22,
      metalness: 0.12,
      clearcoat: 0.65,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x181d25,
      roughness: 0.36,
      metalness: 0.35,
    });
    const cockpitInnerMat = new THREE.MeshStandardMaterial({
      color: 0x10141b,
      roughness: 0.68,
      metalness: 0.18,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xdbe2ea,
      roughness: 0.24,
      metalness: 0.82,
    });

    // 1. Sleek 8.4m lofted single scull hull with sharp V-keel, flat decks & carbon bow/stern tips
    const hullLen = 8.4;
    const segmentsZ = 44;
    const radialSegs = 18;
    const geom = new THREE.CylinderGeometry(1, 1, hullLen, radialSegs, segmentsZ, false);
    geom.rotateX(Math.PI / 2);

    const baseHullCol = new THREE.Color(colors.hullPrimary);
    const carbonTipCol = new THREE.Color(0x161b22);
    const pos = geom.attributes.position;
    const vColors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i); // -4.2 (bow) to +4.2 (stern)
      const t = z / (hullLen * 0.5); // -1..+1
      const t2 = t * t;
      const widthProfile = Math.pow(Math.max(0.008, 1 - t2), 0.78);
      const beamHalf = 0.255 * widthProfile;
      const depth = 0.185 * Math.pow(Math.max(0.025, 1 - t2), 0.52);

      let x = pos.getX(i) * beamHalf;
      let y = pos.getY(i) * depth;
      const origY = pos.getY(i);

      if (y > 0) {
        const inCockpit = z > -0.62 && z < 0.90 && Math.abs(x) < beamHalf * 0.78;
        y = inCockpit ? 0.035 : y * 0.48 + 0.038;
      } else {
        y *= 1.18;
        x *= 0.94;
      }

      const bowSheer = Math.max(0, -t - 0.28) * 0.09;
      const sternSheer = Math.max(0, t - 0.45) * 0.045;
      pos.setXYZ(i, x, y + 0.095 + bowSheer + sternSheer, z);

      // Paint crisp angled black carbon canvas tips at bow (-Z) and stern (+Z), matching reference!
      const isCarbonTip =
        (z < -3.05 && origY > -0.15) ||
        (z > 3.05 && origY > -0.25) ||
        (z > 2.65 && origY > 0.38);
      const c = isCarbonTip ? carbonTipCol : baseHullCol;
      vColors[i * 3] = c.r;
      vColors[i * 3 + 1] = c.g;
      vColors[i * 3 + 2] = c.b;
    }
    geom.setAttribute('color', new THREE.BufferAttribute(vColors, 3));
    geom.computeVertexNormals();

    hullMat.color.setHex(0xffffff);
    hullMat.vertexColors = true;

    const hullMesh = new THREE.Mesh(geom, hullMat);
    hullMesh.castShadow = true;
    hullMesh.receiveShadow = true;
    this.hullGroup.add(hullMesh);

    // 2. Seamless sleek cockpit coaming rim (no protruding corner sticks)
    const rimShape = new THREE.Shape();
    rimShape.moveTo(0, -0.78);
    rimShape.quadraticCurveTo(0.245, -0.52, 0.245, 0.14);
    rimShape.quadraticCurveTo(0.245, 0.78, 0, 1.06);
    rimShape.quadraticCurveTo(-0.245, 0.78, -0.245, 0.14);
    rimShape.quadraticCurveTo(-0.245, -0.52, 0, -0.78);

    const rimHole = new THREE.Path();
    rimHole.moveTo(0, -0.70);
    rimHole.quadraticCurveTo(0.205, -0.46, 0.205, 0.14);
    rimHole.quadraticCurveTo(0.205, 0.72, 0, 0.98);
    rimHole.quadraticCurveTo(-0.205, 0.72, -0.205, 0.14);
    rimHole.quadraticCurveTo(-0.205, -0.46, 0, -0.70);
    rimShape.holes.push(rimHole);

    const coamingGeom = new THREE.ExtrudeGeometry(rimShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.006,
      bevelSegments: 2,
    });
    coamingGeom.rotateX(Math.PI / 2);
    const coamingMesh = new THREE.Mesh(coamingGeom, stripeMat);
    coamingMesh.position.set(0, 0.232, 0);
    this.hullGroup.add(coamingMesh);

    // 3. Recessed dark carbon cockpit floor
    const cockpitFloor = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.04, 1.56), cockpitInnerMat);
    cockpitFloor.position.set(0, 0.155, 0.14);
    this.hullGroup.add(cockpitFloor);

    // 5. Twin polished aluminum slide tracks
    for (const sx of [-0.11, 0.11]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.018, 0.88), metalMat);
      rail.position.set(sx, 0.19, 0.02);
      this.hullGroup.add(rail);
    }

    // 6. Angled carbon foot stretcher plate + strapped racing rowing shoes (at +Z stern side)
    const stretcher = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.026), carbonMat);
    stretcher.position.set(0, 0.23, 0.68);
    stretcher.rotation.x = -0.56;
    this.hullGroup.add(stretcher);

    const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55 });
    const shoeTrimMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 });
    for (const side of [-1, 1]) {
      const shoeGroup = new THREE.Group();
      shoeGroup.position.set(side * 0.082, 0.24, 0.65);
      shoeGroup.rotation.x = -0.56;

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.21, 0.042), shoeMat);
      shoeGroup.add(sole);
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 6), shoeMat);
      toe.scale.set(0.95, 1.1, 0.8);
      toe.position.set(0, 0.09, -0.015);
      shoeGroup.add(toe);
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.032, 0.052), shoeTrimMat);
      strap.position.set(0, 0.02, -0.012);
      shoeGroup.add(strap);
      this.hullGroup.add(shoeGroup);
    }

    // 7. White rubber safety bow ball (FISA regulation)
    const bowBall = new THREE.Mesh(
      new THREE.SphereGeometry(0.046, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 })
    );
    bowBall.position.set(0, 0.175, -hullLen * 0.5 - 0.025);
    this.hullGroup.add(bowBall);

    // 8. Tall FISA Bow Number Card with crisp printed lane number (like reference!)
    const numTex = this.createBowNumberTexture(laneNumber, colors.hullStripe);
    const cardEdgeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45 });
    const cardFaceMat = new THREE.MeshStandardMaterial({ map: numTex, roughness: 0.4 });
    const numCard = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.19, 0.20), [
      cardFaceMat,
      cardFaceMat,
      cardEdgeMat,
      cardEdgeMat,
      cardEdgeMat,
      cardEdgeMat,
    ]);
    numCard.position.set(0, 0.295, -3.32);
    numCard.castShadow = true;
    this.hullGroup.add(numCard);

    // 9. Carbon skeg fin underneath stern
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.15, 0.30), carbonMat);
    fin.position.set(0, -0.02, 2.85);
    this.hullGroup.add(fin);

    this.bowTip.position.set(0, 0.08, -hullLen * 0.5);
    this.hullGroup.add(this.bowTip);
  }

  private buildTubeBetween(
    parent: THREE.Object3D,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    radius: number,
    mat: THREE.Material
  ): THREE.Mesh {
    const dir = p2.clone().sub(p1);
    const len = dir.length();
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 8), mat);
    mesh.position.copy(p1).lerp(p2, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private createHatchetBladeMesh(
    side: -1 | 1,
    bladeAccent: string
  ): THREE.Group {
    const group = new THREE.Group();

    // Authentic Concept2 Smoothie2 / Fat2 asymmetrical hatchet blade silhouette
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.025);
    shape.lineTo(0.14, -0.048);
    shape.quadraticCurveTo(0.36, -0.095, 0.52, -0.082);
    shape.lineTo(0.55, 0.085);
    shape.quadraticCurveTo(0.30, 0.105, 0.12, 0.048);
    shape.lineTo(0, 0.025);
    shape.closePath();

    const bladeGeom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.003,
      bevelSize: 0.003,
      bevelSegments: 2,
    });
    bladeGeom.translate(0, 0, -0.006);

    const bladeWhiteMat = new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.25,
      metalness: 0.05,
      clearcoat: 0.65,
    });
    const bladeAccentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(bladeAccent),
      roughness: 0.28,
      metalness: 0.08,
    });
    const bladeNavyMat = new THREE.MeshStandardMaterial({
      color: 0x1d4ed8,
      roughness: 0.32,
      metalness: 0.1,
    });

    const bladeMesh = new THREE.Mesh(bladeGeom, bladeWhiteMat);
    bladeMesh.castShadow = true;
    if (side === -1) {
      bladeMesh.scale.x = -1;
    }
    group.add(bladeMesh);

    // Crisp racing diagonal tip stripes (red/gold + navy double chevron like the reference image!)
    const stripe1 = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.168, 0.022), bladeAccentMat);
    stripe1.position.set(side * 0.42, 0.0, 0);
    stripe1.rotation.z = side * 0.16;
    group.add(stripe1);

    const stripe2 = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.168, 0.022), bladeNavyMat);
    stripe2.position.set(side * 0.48, 0.0, 0);
    stripe2.rotation.z = side * 0.16;
    group.add(stripe2);

    return group;
  }

  private buildRiggerAndOars(colors: ShellColors): void {
    const riggerMat = new THREE.MeshStandardMaterial({
      color: 0xeef2f7,
      roughness: 0.24,
      metalness: 0.65,
    });
    const gateMat = new THREE.MeshStandardMaterial({
      color: 0x1e2430,
      roughness: 0.4,
      metalness: 0.35,
    });
    const shaftMat = new THREE.MeshStandardMaterial({
      color: 0x14181f,
      roughness: 0.32,
      metalness: 0.28,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x2563eb,
      roughness: 0.72,
    });
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.3,
    });

    const pinHalfSpan = 0.82;
    const pinY = 0.42;
    const pinZ = 0.26; // Rigger pin positioned slightly sternward of seat travel center

    // Authentic 3-stay tubular euro rigger on both sides (matching reference!)
    for (const side of [-1, 1]) {
      const pinBottom = new THREE.Vector3(side * pinHalfSpan, pinY - 0.04, pinZ);

      // Front (bow-ward) stay
      this.buildTubeBetween(
        this.hullGroup,
        new THREE.Vector3(side * 0.215, 0.21, pinZ - 0.48),
        pinBottom,
        0.011,
        riggerMat
      );
      // Rear (stern-ward) stay
      this.buildTubeBetween(
        this.hullGroup,
        new THREE.Vector3(side * 0.215, 0.21, pinZ + 0.42),
        pinBottom,
        0.011,
        riggerMat
      );
      // Lower diagonal brace
      this.buildTubeBetween(
        this.hullGroup,
        new THREE.Vector3(side * 0.20, 0.15, pinZ - 0.02),
        pinBottom,
        0.009,
        riggerMat
      );

      // Vertical oarlock pin + dark swivel oarlock gate (exact reference detail)
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.11, 8), riggerMat);
      pin.position.set(side * pinHalfSpan, pinY, pinZ);
      this.hullGroup.add(pin);

      const gate = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.068, 0.042), gateMat);
      gate.position.set(side * pinHalfSpan, pinY + 0.012, pinZ);
      this.hullGroup.add(gate);
    }

    const createOarRig = (
      side: -1 | 1,
      sweepGroup: THREE.Group,
      pitchGroup: THREE.Group,
      rollGroup: THREE.Group,
      handleTarget: THREE.Object3D,
      bladeTipHelper: THREE.Object3D
    ) => {
      sweepGroup.position.set(side * pinHalfSpan, pinY + 0.01, pinZ);
      sweepGroup.add(pitchGroup);
      pitchGroup.add(rollGroup);
      this.hullGroup.add(sweepGroup);

      // Standard FISA scull: 0.87m inboard, 2.04m outboard (2.91m total)
      const inboard = 0.87;
      const outboard = 2.04;
      const shaftLen = inboard + outboard - 0.42;

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.013, 0.018, shaftLen, 10),
        shaftMat
      );
      shaft.rotation.z = Math.PI / 2;
      shaft.position.set(side * ((outboard - 0.42 - inboard) * 0.5), 0, 0);
      shaft.castShadow = true;
      rollGroup.add(shaft);

      // Oar sleeve + button collar seated right against the oarlock swivel gate
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.16, 10), collarMat);
      sleeve.rotation.z = Math.PI / 2;
      sleeve.position.set(0, 0, 0);
      rollGroup.add(sleeve);

      const button = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.022, 12), gateMat);
      button.rotation.z = Math.PI / 2;
      button.position.set(-side * 0.05, 0, 0);
      rollGroup.add(button);

      // Textured ergonomic sculling handle grip
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.018, 0.22, 10), gripMat);
      grip.rotation.z = Math.PI / 2;
      grip.position.set(-side * (inboard - 0.11), 0, 0);
      rollGroup.add(grip);

      // Exact grip center target for hand IK (subtle vertical crossover offset: port slightly higher)
      handleTarget.position.set(-side * (inboard - 0.11), side === -1 ? 0.016 : -0.012, 0);
      rollGroup.add(handleTarget);

      // Sculpted asymmetrical striped Hatchet blade
      const bladeGroup = this.createHatchetBladeMesh(side, colors.bladeAccent);
      bladeGroup.position.set(side * (outboard - 0.44), -0.015, 0);
      rollGroup.add(bladeGroup);

      bladeTipHelper.position.set(side * (outboard + 0.05), -0.05, 0);
      rollGroup.add(bladeTipHelper);
    };

    createOarRig(
      -1,
      this.portOarSweep,
      this.portOarPitch,
      this.portOarRoll,
      this.portHandleTarget,
      this.portBladeTip
    );
    createOarRig(
      1,
      this.stbdOarSweep,
      this.stbdOarPitch,
      this.stbdOarRoll,
      this.stbdHandleTarget,
      this.stbdBladeTip
    );
  }

  /**
   * Build a sculpted tapered anatomical limb segment oriented along +Y from y=0 to y=length.
   */
  private buildSculptedLimb(
    targetGroup: THREE.Group,
    length: number,
    rStart: number,
    rMid: number,
    rEnd: number,
    primaryMat: THREE.Material,
    secondaryMat?: THREE.Material,
    splitRatio = 0.42
  ): void {
    if (!secondaryMat) {
      const pts = [
        new THREE.Vector2(Math.max(0.008, rStart * 0.85), 0),
        new THREE.Vector2(rStart, length * 0.12),
        new THREE.Vector2(rMid, length * 0.45),
        new THREE.Vector2(rEnd * 1.08, length * 0.85),
        new THREE.Vector2(Math.max(0.008, rEnd * 0.82), length),
      ];
      const geom = new THREE.LatheGeometry(pts, 10);
      const mesh = new THREE.Mesh(geom, primaryMat);
      mesh.castShadow = true;
      targetGroup.add(mesh);
      return;
    }

    // Two-tone limb (e.g. sleeve + bare skin, or unisuit shorts + bare knee, or calf + white sock)
    const splitY = length * splitRatio;
    const upperPts = [
      new THREE.Vector2(Math.max(0.01, rStart * 0.88), 0),
      new THREE.Vector2(rStart * 1.04, splitY * 0.35),
      new THREE.Vector2(THREE.MathUtils.lerp(rStart, rMid, 0.85), splitY),
    ];
    const upperMesh = new THREE.Mesh(new THREE.LatheGeometry(upperPts, 10), primaryMat);
    upperMesh.castShadow = true;
    targetGroup.add(upperMesh);

    const lowerPts = [
      new THREE.Vector2(THREE.MathUtils.lerp(rStart, rMid, 0.82), splitY),
      new THREE.Vector2(rMid * 0.96, THREE.MathUtils.lerp(splitY, length, 0.35)),
      new THREE.Vector2(rEnd * 1.04, length * 0.88),
      new THREE.Vector2(Math.max(0.008, rEnd * 0.82), length),
    ];
    const lowerMesh = new THREE.Mesh(new THREE.LatheGeometry(lowerPts, 10), secondaryMat);
    lowerMesh.castShadow = true;
    targetGroup.add(lowerMesh);
  }

  private buildRower(colors: ShellColors, laneNumber: number): void {
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b898, roughness: 0.62 });
    const jerseyBaseColor = new THREE.Color(colors.jerseyColor);
    const jerseyMat = new THREE.MeshStandardMaterial({
      color: jerseyBaseColor,
      roughness: 0.52,
    });
    // High-contrast racing vest/bib panel inspired by reference image
    const vestHex =
      laneNumber === 3 ? '#bef264' : laneNumber === 2 ? '#fde047' : '#e2e8f0';
    const bibTex = this.createBibTexture(laneNumber, vestHex);
    const bibMat = new THREE.MeshStandardMaterial({
      map: bibTex,
      roughness: 0.55,
    });
    const shortsMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.62 });
    const sockMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
    const hairColors = [0x3b2618, 0x2a1d15, 0xc82333, 0x6b4423];
    const hairMat = new THREE.MeshStandardMaterial({
      color: hairColors[(laneNumber - 1) % hairColors.length],
      roughness: 0.56,
    });
    const shadesMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.14,
      metalness: 0.85,
    });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 0.45 });

    // 1. Contoured carbon sliding seat
    this.seatGroup.position.set(0, 0.215, 0.02);
    this.hullGroup.add(this.seatGroup);

    const seatPad = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.032, 0.22), seatMat);
    this.seatGroup.add(seatPad);

    // 2. Sculpted pelvis / hip shorts block
    const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.10, 6, 12), shortsMat);
    pelvis.rotation.z = Math.PI / 2;
    pelvis.scale.set(1.0, 1.0, 0.88);
    pelvis.position.set(0, 0.08, 0);
    pelvis.castShadow = true;
    this.seatGroup.add(pelvis);

    // 3. Torso pivot (hinges forward toward +Z feet at catch, leans back toward -Z bow at finish)
    this.torsoPivot.position.set(0, 0.115, -0.01);
    this.seatGroup.add(this.torsoPivot);

    // Athletic tapered V-shape torso via LatheGeometry
    const torsoPts = [
      new THREE.Vector2(0.118, 0.0), // waist
      new THREE.Vector2(0.128, 0.14), // lower ribs
      new THREE.Vector2(0.160, 0.34), // broad chest / lats
      new THREE.Vector2(0.144, 0.44), // upper shoulders
      new THREE.Vector2(0.062, 0.48), // collar / traps
    ];
    const torsoGeom = new THREE.LatheGeometry(torsoPts, 16);
    torsoGeom.scale(1.16, 1.0, 0.72);
    const torsoMesh = new THREE.Mesh(torsoGeom, jerseyMat);
    torsoMesh.castShadow = true;
    this.torsoPivot.add(torsoMesh);

    // Racing vest + crisp front/back white numbered bib contoured cleanly over torso (zero Z-clipping)
    const bibPts = [
      new THREE.Vector2(0.128, 0.09),
      new THREE.Vector2(0.138, 0.16),
      new THREE.Vector2(0.164, 0.34),
      new THREE.Vector2(0.156, 0.40),
    ];
    const bibWrapGeom = new THREE.LatheGeometry(bibPts, 18);
    bibWrapGeom.scale(1.175, 1.0, 0.745);
    const bibWrap = new THREE.Mesh(bibWrapGeom, bibMat);
    this.torsoPivot.add(bibWrap);

    // Sculpted deltoid shoulder caps + sockets for 2-bone arm IK
    for (const side of [-1, 1]) {
      const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), jerseyMat);
      shoulderCap.scale.set(1.0, 0.92, 0.92);
      shoulderCap.position.set(side * 0.195, 0.405, 0.01);
      shoulderCap.castShadow = true;
      this.torsoPivot.add(shoulderCap);
    }
    this.leftShoulderSocket.position.set(0.20, 0.40, 0.015); // rower's left (+X when facing +Z)
    this.rightShoulderSocket.position.set(-0.20, 0.40, 0.015); // rower's right (-X when facing +Z)
    this.torsoPivot.add(this.leftShoulderSocket, this.rightShoulderSocket);

    // 4. Sculpted Neck + Head + Athletic Swept Hair + Slim Curved Wraparound Sunglasses
    this.headGroup.position.set(0, 0.475, 0.01);
    this.torsoPivot.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.055, 0.095, 10), skinMat);
    neck.position.set(0, 0.04, 0);
    this.headGroup.add(neck);

    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.102, 16, 14), skinMat);
    cranium.scale.set(0.90, 1.10, 0.98);
    cranium.position.set(0, 0.155, 0.008);
    cranium.castShadow = true;
    this.headGroup.add(cranium);

    // Subtle nose & ears facing +Z (stern)
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.036, 6), skinMat);
    nose.rotation.x = Math.PI * 0.5;
    nose.position.set(0, 0.145, 0.106);
    this.headGroup.add(nose);

    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.020, 8, 6), skinMat);
      ear.scale.set(0.50, 1.15, 0.72);
      ear.position.set(side * 0.092, 0.15, 0.0);
      this.headGroup.add(ear);
    }

    // Sleek fitted athletic hair crop swept back (matching the reference's clean sporty silhouette)
    const hairCrown = new THREE.Mesh(
      new THREE.SphereGeometry(0.105, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      hairMat
    );
    hairCrown.scale.set(0.93, 1.08, 1.03);
    hairCrown.position.set(0, 0.165, -0.006);
    hairCrown.rotation.x = -0.30;
    this.headGroup.add(hairCrown);

    const hairSweep = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), hairMat);
    hairSweep.scale.set(1.18, 0.45, 1.15);
    hairSweep.position.set(0, 0.242, 0.025);
    hairSweep.rotation.x = -0.18;
    this.headGroup.add(hairSweep);

    // Slim curved wraparound sports lens (sits flush across brow without bulky block edges)
    const shades = new THREE.Mesh(
      new THREE.CylinderGeometry(0.098, 0.096, 0.028, 14, 1, true, -Math.PI * 0.28, Math.PI * 0.56),
      shadesMat
    );
    shades.position.set(0, 0.168, 0.012);
    this.headGroup.add(shades);

    // 5. Sculpted 2-Bone Arms (short-sleeve upper arm + elbow + forearm + gripping fist)
    this.buildSculptedLimb(this.leftUpperArm, 0.30, 0.056, 0.048, 0.040, jerseyMat, skinMat, 0.46);
    this.buildSculptedLimb(this.rightUpperArm, 0.30, 0.056, 0.048, 0.040, jerseyMat, skinMat, 0.46);
    this.buildSculptedLimb(this.leftForearm, 0.28, 0.042, 0.038, 0.028, skinMat);
    this.buildSculptedLimb(this.rightForearm, 0.28, 0.042, 0.038, 0.028, skinMat);

    const elbowGeom = new THREE.SphereGeometry(0.040, 10, 8);
    const handGeom = new THREE.SphereGeometry(0.038, 10, 8);
    this.leftElbowJoint.geometry = elbowGeom;
    this.leftElbowJoint.material = skinMat;
    this.rightElbowJoint.geometry = elbowGeom;
    this.rightElbowJoint.material = skinMat;
    this.leftHand.geometry = handGeom;
    this.leftHand.material = skinMat;
    this.rightHand.geometry = handGeom;
    this.rightHand.material = skinMat;

    // 6. Sculpted 2-Bone Legs (unisuit thigh + bare lower thigh + knee + calf + white sock)
    this.buildSculptedLimb(this.leftUpperLeg, 0.43, 0.076, 0.066, 0.052, shortsMat, skinMat, 0.56);
    this.buildSculptedLimb(this.rightUpperLeg, 0.43, 0.076, 0.066, 0.052, shortsMat, skinMat, 0.56);
    this.buildSculptedLimb(this.leftLowerLeg, 0.42, 0.050, 0.054, 0.034, skinMat, sockMat, 0.72);
    this.buildSculptedLimb(this.rightLowerLeg, 0.42, 0.050, 0.054, 0.034, skinMat, sockMat, 0.72);

    const kneeGeom = new THREE.SphereGeometry(0.050, 10, 8);
    this.leftKneeJoint.geometry = kneeGeom;
    this.leftKneeJoint.material = skinMat;
    this.rightKneeJoint.geometry = kneeGeom;
    this.rightKneeJoint.material = skinMat;

    this.hullGroup.add(
      this.leftUpperArm,
      this.rightUpperArm,
      this.leftForearm,
      this.rightForearm,
      this.leftElbowJoint,
      this.rightElbowJoint,
      this.leftHand,
      this.rightHand,
      this.leftUpperLeg,
      this.rightUpperLeg,
      this.leftLowerLeg,
      this.rightLowerLeg,
      this.leftKneeJoint,
      this.rightKneeJoint
    );
  }

  /**
   * Exact analytical 2-bone IK solver in hullGroup local space.
   * Computes joint position (elbow or knee) given root, target, segment lengths, and pole direction.
   */
  private solveTwoBoneIK(
    rootPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    len1: number,
    len2: number,
    poleDir: THREE.Vector3,
    jointOut: THREE.Vector3
  ): void {
    this._vDir.subVectors(targetPos, rootPos);
    const rawDist = this._vDir.length();
    const minDist = Math.abs(len1 - len2) + 0.02;
    const maxDist = len1 + len2 - 0.008;
    const d = THREE.MathUtils.clamp(rawDist, minDist, maxDist);

    if (rawDist > 0.0001) {
      this._vDir.divideScalar(rawDist);
    } else {
      this._vDir.set(0, 0, 1);
    }

    // Law of cosines for distance along root->target and perpendicular bend height
    const a = (len1 * len1 - len2 * len2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, len1 * len1 - a * a));

    // Project poleDir perpendicular to root->target
    this._vPole.copy(poleDir).normalize();
    const proj = this._vPole.dot(this._vDir);
    this._vPerp.copy(this._vPole).addScaledVector(this._vDir, -proj);
    if (this._vPerp.lengthSq() < 1e-6) {
      this._vPerp.set(0, 1, 0);
    } else {
      this._vPerp.normalize();
    }

    jointOut
      .copy(rootPos)
      .addScaledVector(this._vDir, a)
      .addScaledVector(this._vPerp, h);
  }

  private orientLimbGroup(
    group: THREE.Group,
    pStart: THREE.Vector3,
    pEnd: THREE.Vector3,
    restLength: number
  ): void {
    group.position.copy(pStart);
    this._vBend.subVectors(pEnd, pStart);
    const len = Math.max(0.05, this._vBend.length());
    this._vBend.divideScalar(len);
    group.quaternion.setFromUnitVectors(this._vUp, this._vBend);
    group.scale.set(1, len / restLength, 1);
  }

  /**
   * Apply full rowing pose (seat, torso, oars, 2-bone arm IK, and 2-bone leg IK) at normalized phase p (0..1).
   */
  public poseAtPhase(p: number, bladeDepth: number, bladeFeather: number): void {
    // 1. Sliding seat slides along Z: +0.24 (catch near stern foot stretcher) -> -0.26 (finish toward bow)
    const seatZ = THREE.MathUtils.lerp(0.24, -0.26, p);
    this.seatGroup.position.z = seatZ;

    // 2. Torso swing: +0.46 rad leaned forward toward feet (+Z) at catch -> -0.34 rad layback toward bow (-Z) at finish
    const torsoT = THREE.MathUtils.smoothstep(p, 0.16, 0.92);
    const torsoAngle = THREE.MathUtils.lerp(0.46, -0.34, torsoT);
    this.torsoPivot.rotation.x = torsoAngle;
    // Keep head gazing level toward the stern horizon
    this.headGroup.rotation.x = -torsoAngle * 0.62;

    // 3. Oar sweep:
    // Catch (p=0): blades reach far toward BOW (-Z), handles reach forward toward rower's feet (+Z)
    // Finish (p=1): blades sweep backward toward STERN (+Z), handles pull into rower's lower ribs (-Z)
    const sweepAngle = THREE.MathUtils.lerp(-0.58, 0.50, p);
    this.portOarSweep.rotation.y = sweepAngle;
    this.stbdOarSweep.rotation.y = -sweepAngle;

    // Blade dip (pitch): positive dipAngle dips outboard blades DOWN into the water & lifts handles UP to chest!
    // Right-handed Z rotation: y' = x*sin(theta). Port outboard is -X (+theta -> y'<0); Stbd outboard is +X (-theta -> y'<0).
    const dipAngle = THREE.MathUtils.lerp(-0.07, 0.15, bladeDepth);
    this.portOarPitch.rotation.z = dipAngle;
    this.stbdOarPitch.rotation.z = -dipAngle;

    // Blade feathering (roll around shaft axis)
    const featherRad = bladeFeather * (Math.PI * 0.48);
    this.portOarRoll.rotation.x = featherRad;
    this.stbdOarRoll.rotation.x = -featherRad;

    // CRITICAL: Update from this.root downward so hullGroup.matrixWorld matches world positions at ANY lane/distance!
    this.root.updateMatrixWorld(true);
    this._invHullMat.copy(this.hullGroup.matrixWorld).invert();

    this.leftShoulderSocket.getWorldPosition(this._vShoulderL).applyMatrix4(this._invHullMat);
    this.rightShoulderSocket.getWorldPosition(this._vShoulderR).applyMatrix4(this._invHullMat);
    this.stbdHandleTarget.getWorldPosition(this._vHandleStbd).applyMatrix4(this._invHullMat);
    this.portHandleTarget.getWorldPosition(this._vHandlePort).applyMatrix4(this._invHullMat);

    // 4. Analytical 2-Bone Arm IK:
    // Rower faces +Z: rower's LEFT shoulder (+X) grips STARBOARD handle (+X oarlock);
    // rower's RIGHT shoulder (-X) grips PORT handle (-X oarlock).
    this._vMid.set(0.88, -0.22, -0.35); // Left elbow flares outward (+X) at athletic height
    this.solveTwoBoneIK(this._vShoulderL, this._vHandleStbd, 0.30, 0.28, this._vMid, this._vJoint);
    this.orientLimbGroup(this.leftUpperArm, this._vShoulderL, this._vJoint, 0.30);
    this.orientLimbGroup(this.leftForearm, this._vJoint, this._vHandleStbd, 0.28);
    this.leftElbowJoint.position.copy(this._vJoint);
    this.leftHand.position.copy(this._vHandleStbd);

    this._vMid.set(-0.88, -0.22, -0.35); // Right elbow flares outward (-X) at athletic height
    this.solveTwoBoneIK(this._vShoulderR, this._vHandlePort, 0.30, 0.28, this._vMid, this._vJoint);
    this.orientLimbGroup(this.rightUpperArm, this._vShoulderR, this._vJoint, 0.30);
    this.orientLimbGroup(this.rightForearm, this._vJoint, this._vHandlePort, 0.28);
    this.rightElbowJoint.position.copy(this._vJoint);
    this.rightHand.position.copy(this._vHandlePort);

    // 5. Analytical 2-Bone Leg IK (Hip on sliding seat -> Knee -> Rowing shoe at z = +0.62)
    const hipY = 0.295;
    const hipZ = seatZ + 0.05;
    const ankleY = 0.24;
    const ankleZ = 0.62;

    for (const side of [-1, 1]) {
      const upper = side === 1 ? this.leftUpperLeg : this.rightUpperLeg;
      const lower = side === 1 ? this.leftLowerLeg : this.rightLowerLeg;
      const knee = side === 1 ? this.leftKneeJoint : this.rightKneeJoint;

      this._vA.set(side * 0.095, hipY, hipZ);
      this._vB.set(side * 0.082, ankleY, ankleZ);
      this._vMid.set(side * 0.14, 1.0, 0.08); // knees flex upward (+Y) and slightly outward
      this.solveTwoBoneIK(this._vA, this._vB, 0.43, 0.42, this._vMid, this._vJoint);

      this.orientLimbGroup(upper, this._vA, this._vJoint, 0.43);
      this.orientLimbGroup(lower, this._vJoint, this._vB, 0.42);
      knee.position.copy(this._vJoint);
    }
  }

  /**
   * Update rower kinematics, oar feathering/squaring, and subtle hull motion.
   * Returns true on the exact frame a blade catch splash should trigger.
   */
  public updateAnimation(
    dt: number,
    strokeState: StrokeState,
    strokeRate: number,
    speedMps: number,
    watts: number,
    timeSec: number
  ): { catchTriggered: boolean; isDriving: boolean } {
    const clampedDt = Math.min(dt, 0.08);
    const spm = Math.max(16, Math.min(44, strokeRate || 22));
    const cycleSec = 60 / spm;
    const driveRate = 1 / Math.max(0.45, cycleSec * 0.34);
    const recoveryRate = 1 / Math.max(0.75, cycleSec * 0.62);

    const isDriving = strokeState === 'driving';
    const catchTriggered = isDriving && !this.wasDriving;
    this.wasDriving = isDriving;

    if (strokeState === 'driving') {
      this.strokePhase = Math.min(1, this.strokePhase + clampedDt * driveRate * 1.15);
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 1.0, Math.min(1, clampedDt * 22));
      this.bladeFeather = THREE.MathUtils.lerp(this.bladeFeather, 0.0, Math.min(1, clampedDt * 24));
    } else if (strokeState === 'dwelling') {
      this.strokePhase = THREE.MathUtils.lerp(this.strokePhase, 1.0, Math.min(1, clampedDt * 14));
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 0.15, Math.min(1, clampedDt * 18));
      this.bladeFeather = THREE.MathUtils.lerp(this.bladeFeather, 0.9, Math.min(1, clampedDt * 18));
    } else if (strokeState === 'recovery') {
      this.strokePhase = Math.max(0, this.strokePhase - clampedDt * recoveryRate);
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 0.0, Math.min(1, clampedDt * 14));
      const targetFeather = this.strokePhase < 0.18 ? 0.0 : 1.0;
      this.bladeFeather = THREE.MathUtils.lerp(
        this.bladeFeather,
        targetFeather,
        Math.min(1, clampedDt * 14)
      );
    } else {
      // Idle / waiting: relax at mid-stroke ready posture
      this.strokePhase = THREE.MathUtils.lerp(this.strokePhase, 0.48, Math.min(1, clampedDt * 3.5));
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 0.0, Math.min(1, clampedDt * 8));
      this.bladeFeather = THREE.MathUtils.lerp(this.bladeFeather, 1.0, Math.min(1, clampedDt * 8));
    }

    // Apply full articulated rower & oar pose
    this.poseAtPhase(this.strokePhase, this.bladeDepth, this.bladeFeather);

    // Realistic hull dynamics: subtle surge on drive, pitch bob, micro-wave roll
    const powerNorm = Math.min(1.4, watts / 300);
    const targetPitch = (isDriving ? 0.016 * powerNorm : -0.008) + Math.sin(timeSec * 2.1) * 0.004;
    this.pitchBob = THREE.MathUtils.lerp(this.pitchBob, targetPitch, Math.min(1, clampedDt * 8));
    this.rollTilt = Math.sin(timeSec * 1.65 + this.root.position.x) * (0.014 + 0.006 * (speedMps / 5));
    const targetSurge = isDriving ? -0.14 * powerNorm : 0.0;
    this.surgeVisual = THREE.MathUtils.lerp(this.surgeVisual, targetSurge, Math.min(1, clampedDt * 6));

    this.hullGroup.rotation.x = this.pitchBob;
    this.hullGroup.rotation.z = this.rollTilt;
    this.hullGroup.position.y = Math.sin(timeSec * 2.3) * 0.015;
    this.hullGroup.position.z = this.surgeVisual;

    return { catchTriggered, isDriving };
  }

  public getBladeTipWorldPositions(
    portOut: THREE.Vector3,
    stbdOut: THREE.Vector3
  ): void {
    this.portBladeTip.getWorldPosition(portOut);
    this.stbdBladeTip.getWorldPosition(stbdOut);
  }

  public getBowWorldPosition(out: THREE.Vector3): void {
    this.bowTip.getWorldPosition(out);
  }
}
