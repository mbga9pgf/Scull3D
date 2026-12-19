import * as THREE from 'three';
import type { StrokeState } from './types';

export interface ShellColors {
  hullPrimary: string;
  hullStripe: string;
  bladeAccent: string;
  jerseyColor: string;
}

/**
 * Procedural 3D Olympic 1x Single Scull Racing Shell with articulated animated rower
 * and feathered/squared sculling oars.
 *
 * Coordinate convention:
 *   Boat travels forward toward -Z (bow is at -Z, stern is at +Z).
 *   Rower sits facing +Z (toward the stern), pulling handles toward -Z on the drive,
 *   which sweeps the oar blades through the water toward +Z and propels the hull toward -Z!
 */
export class RowingShell3D {
  public readonly root = new THREE.Group();
  private readonly hullGroup = new THREE.Group();

  // Articulated rower & sliding seat parts
  private readonly seatGroup = new THREE.Group();
  private readonly torsoPivot = new THREE.Group();
  private readonly leftUpperLeg = new THREE.Mesh();
  private readonly rightUpperLeg = new THREE.Mesh();
  private readonly leftLowerLeg = new THREE.Mesh();
  private readonly rightLowerLeg = new THREE.Mesh();
  private readonly leftArmGroup = new THREE.Group();
  private readonly rightArmGroup = new THREE.Group();

  // Port (left, -X) and Starboard (right, +X) oarlocks & oars
  private readonly portOarSweep = new THREE.Group();
  private readonly portOarPitch = new THREE.Group();
  private readonly portOarRoll = new THREE.Group();
  private readonly stbdOarSweep = new THREE.Group();
  private readonly stbdOarPitch = new THREE.Group();
  private readonly stbdOarRoll = new THREE.Group();

  // Blade tip world-position helpers for splash particles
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

  private readonly _tmpVecA = new THREE.Vector3();
  private readonly _tmpVecB = new THREE.Vector3();
  private ghostVisualActive = false;
  private readonly savedMaterials = new Map<
    THREE.Material,
    { opacity: number; transparent: boolean; emissiveHex: number; emissiveIntensity: number }
  >();

  constructor(colors: ShellColors, laneNumber: number) {
    this.root.add(this.hullGroup);
    this.buildHull(colors, laneNumber);
    this.buildRiggerAndOars(colors);
    this.buildRower(colors);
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

  private buildHull(colors: ShellColors, laneNumber: number): void {
    const hullMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(colors.hullPrimary),
      roughness: 0.2,
      metalness: 0.08,
      clearcoat: 0.72,
      clearcoatRoughness: 0.14,
    });
    const stripeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colors.hullStripe),
      roughness: 0.3,
      metalness: 0.15,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x1c2128,
      roughness: 0.45,
      metalness: 0.35,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xd0d7de,
      roughness: 0.3,
      metalness: 0.78,
    });

    // Sleek 8.2m tapered single scull hull built from lofted stations
    const hullLen = 8.2;
    const segmentsZ = 24;
    const radialSegs = 12;
    const geom = new THREE.CylinderGeometry(1, 1, hullLen, radialSegs, segmentsZ, false);
    geom.rotateX(Math.PI / 2);

    const pos = geom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i); // -4.1 (bow) to +4.1 (stern)
      const t = z / (hullLen * 0.5); // -1..+1
      // Pointed bow & stern taper profile
      const widthProfile = Math.pow(Math.max(0.015, 1 - t * t), 0.72);
      const beamHalf = 0.24 * widthProfile;
      const depth = 0.17 * Math.pow(Math.max(0.04, 1 - t * t), 0.55);

      const x = pos.getX(i) * beamHalf;
      let y = pos.getY(i) * depth;
      // Flatten top deck slightly and sharpen keel bottom
      if (y > 0) {
        y *= 0.55;
      } else {
        y *= 1.15;
      }
      // Subtle bow sheer rise
      const sheer = Math.max(0, -t - 0.3) * 0.08;
      pos.setXYZ(i, x, y + 0.09 + sheer, z);
    }
    geom.computeVertexNormals();

    const hullMesh = new THREE.Mesh(geom, hullMat);
    hullMesh.castShadow = true;
    hullMesh.receiveShadow = true;
    this.hullGroup.add(hullMesh);

    // Racing deck accent stripe
    const stripeGeom = new THREE.BoxGeometry(0.11, 0.02, 5.2);
    const stripeMesh = new THREE.Mesh(stripeGeom, stripeMat);
    stripeMesh.position.set(0, 0.185, -0.3);
    this.hullGroup.add(stripeMesh);

    // Recessed dark carbon cockpit
    const cockpit = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 1.85), carbonMat);
    cockpit.position.set(0, 0.175, 0.05);
    this.hullGroup.add(cockpit);

    // Aluminum slide tracks
    for (const sx of [-0.11, 0.11]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.018, 0.88), metalMat);
      rail.position.set(sx, 0.205, 0.02);
      this.hullGroup.add(rail);
    }

    // Foot stretcher angled plate (toward bow, -Z)
    const stretcher = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.03), carbonMat);
    stretcher.position.set(0, 0.23, -0.58);
    stretcher.rotation.x = 0.52;
    this.hullGroup.add(stretcher);

    // White rubber safety bow ball
    const bowBall = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 })
    );
    bowBall.position.set(0, 0.15, -hullLen * 0.5 - 0.02);
    this.hullGroup.add(bowBall);

    // Bow lane number card
    const numCard = new THREE.Mesh(
      new THREE.BoxGeometry(0.015, 0.14, 0.16),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 })
    );
    numCard.position.set(0, 0.24, -3.2);
    this.hullGroup.add(numCard);

    // Subtle colored lane indicator dot on bow card
    const badge = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.05, 0.08),
      stripeMat
    );
    badge.position.set(0, 0.24, -3.2);
    this.hullGroup.add(badge);

    // Stern skeg fin
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.14, 0.28), carbonMat);
    fin.position.set(0, -0.02, 2.8);
    this.hullGroup.add(fin);

    this.bowTip.position.set(0, 0.06, -hullLen * 0.5);
    this.hullGroup.add(this.bowTip);

    // Silence unused param lint cleanly
    void laneNumber;
  }

  private buildRiggerAndOars(colors: ShellColors): void {
    const riggerMat = new THREE.MeshStandardMaterial({
      color: 0xd8dee6,
      roughness: 0.28,
      metalness: 0.75,
    });
    const shaftMat = new THREE.MeshStandardMaterial({
      color: 0x15181e,
      roughness: 0.35,
      metalness: 0.25,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x2b6cb0,
      roughness: 0.75,
    });
    const bladeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colors.bladeAccent),
      roughness: 0.32,
      metalness: 0.08,
    });
    const bladeWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xf4f7fb,
      roughness: 0.35,
    });

    // Bow-mounted carbon/alloy wing rigger spanning 1.60m across the hull
    const wingSpan = 1.62;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(wingSpan, 0.032, 0.065), riggerMat);
    wing.position.set(0, 0.31, -0.26);
    wing.castShadow = true;
    this.hullGroup.add(wing);

    // Wing diagonal stays back to gunwales
    for (const side of [-1, 1]) {
      const stay = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.65, 6), riggerMat);
      stay.position.set(side * 0.44, 0.26, -0.14);
      stay.rotation.z = side * 1.24;
      stay.rotation.y = side * 0.38;
      this.hullGroup.add(stay);

      // Oarlock pin
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.11, 8), riggerMat);
      pin.position.set(side * (wingSpan * 0.5), 0.35, -0.26);
      this.hullGroup.add(pin);
    }

    const createOarRig = (
      side: -1 | 1,
      sweepGroup: THREE.Group,
      pitchGroup: THREE.Group,
      rollGroup: THREE.Group,
      bladeTipHelper: THREE.Object3D
    ) => {
      // Pivot located at the oarlock pin
      sweepGroup.position.set(side * (wingSpan * 0.5), 0.37, -0.26);
      sweepGroup.add(pitchGroup);
      pitchGroup.add(rollGroup);
      this.hullGroup.add(sweepGroup);

      // Total scull length ~2.88m: inboard 0.86m (toward boat centerline), outboard 2.02m
      const inboard = 0.86;
      const outboard = 2.02;
      const totalLen = inboard + outboard;
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.018, totalLen, 8),
        shaftMat
      );
      shaft.rotation.z = Math.PI / 2;
      shaft.position.set(side * ((outboard - inboard) * 0.5), 0, 0);
      shaft.castShadow = true;
      rollGroup.add(shaft);

      // Handle grip (inboard end)
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.22, 8), gripMat);
      grip.rotation.z = Math.PI / 2;
      grip.position.set(-side * (inboard - 0.11), 0, 0);
      rollGroup.add(grip);

      // Hatchet blade at outboard tip (vertical when roll = 0, flat/feathered when roll = PI/2)
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 0.016), bladeMat);
      blade.position.set(side * (outboard - 0.12), -0.02, 0);
      blade.castShadow = true;
      rollGroup.add(blade);

      // Crisp white racing tip stripe on blade
      const tipStripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.184, 0.018), bladeWhiteMat);
      tipStripe.position.set(side * (outboard + 0.06), -0.02, 0);
      rollGroup.add(tipStripe);

      bladeTipHelper.position.set(side * (outboard + 0.05), -0.06, 0);
      rollGroup.add(bladeTipHelper);
    };

    createOarRig(-1, this.portOarSweep, this.portOarPitch, this.portOarRoll, this.portBladeTip);
    createOarRig(1, this.stbdOarSweep, this.stbdOarPitch, this.stbdOarRoll, this.stbdBladeTip);
  }

  private buildRower(colors: ShellColors): void {
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xe2b494, roughness: 0.65 });
    const jerseyMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colors.jerseyColor),
      roughness: 0.58,
    });
    const shortsMat = new THREE.MeshStandardMaterial({ color: 0x18202c, roughness: 0.72 });
    const capMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x11151c, roughness: 0.45 });

    // Sliding seat base
    this.seatGroup.position.set(0, 0.24, 0.05);
    this.hullGroup.add(this.seatGroup);

    const seatPad = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.035, 0.22), seatMat);
    this.seatGroup.add(seatPad);

    // Pelvis / shorts
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.13, 0.2), shortsMat);
    pelvis.position.set(0, 0.08, 0);
    pelvis.castShadow = true;
    this.seatGroup.add(pelvis);

    // Torso pivot (hinges forward toward -Z at catch, leans back toward +Z at finish)
    this.torsoPivot.position.set(0, 0.12, 0.01);
    this.seatGroup.add(this.torsoPivot);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.34, 6, 10), jerseyMat);
    torso.scale.set(1.12, 1.0, 0.78);
    torso.position.set(0, 0.27, 0);
    torso.castShadow = true;
    this.torsoPivot.add(torso);

    // Head + athletic rowing cap
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.112, 12, 10), skinMat);
    head.position.set(0, 0.61, 0);
    head.castShadow = true;
    this.torsoPivot.add(head);

    const capDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.118, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
      capMat
    );
    capDome.position.set(0, 0.625, 0);
    this.torsoPivot.add(capDome);

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.016, 0.1), capMat);
    visor.position.set(0, 0.64, -0.11); // faces feet & oar handles (-Z)
    this.torsoPivot.add(visor);

    // Articulated arms attached to shoulders
    const armGeom = new THREE.CylinderGeometry(0.04, 0.034, 0.52, 8);
    armGeom.translate(0, -0.26, 0);

    const buildArm = (side: -1 | 1, armGroup: THREE.Group) => {
      armGroup.position.set(side * 0.19, 0.44, 0.01);
      const armMesh = new THREE.Mesh(armGeom, skinMat);
      armMesh.castShadow = true;
      armGroup.add(armMesh);
      this.torsoPivot.add(armGroup);
    };
    buildArm(-1, this.leftArmGroup);
    buildArm(1, this.rightArmGroup);

    // Articulated thighs & shins (positioned in hullGroup space to connect seat -> foot stretcher)
    const thighGeom = new THREE.CylinderGeometry(0.056, 0.048, 0.44, 8);
    const shinGeom = new THREE.CylinderGeometry(0.045, 0.036, 0.44, 8);

    this.leftUpperLeg.geometry = thighGeom;
    this.leftUpperLeg.material = shortsMat;
    this.rightUpperLeg.geometry = thighGeom;
    this.rightUpperLeg.material = shortsMat;
    this.leftLowerLeg.geometry = shinGeom;
    this.leftLowerLeg.material = skinMat;
    this.rightLowerLeg.geometry = shinGeom;
    this.rightLowerLeg.material = skinMat;

    for (const m of [
      this.leftUpperLeg,
      this.rightUpperLeg,
      this.leftLowerLeg,
      this.rightLowerLeg,
    ]) {
      m.castShadow = true;
      this.hullGroup.add(m);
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
      // Pull from catch (0) to finish (1)
      this.strokePhase = Math.min(1, this.strokePhase + clampedDt * driveRate * 1.15);
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 1.0, Math.min(1, clampedDt * 22));
      this.bladeFeather = THREE.MathUtils.lerp(this.bladeFeather, 0.0, Math.min(1, clampedDt * 24));
    } else if (strokeState === 'dwelling') {
      this.strokePhase = THREE.MathUtils.lerp(this.strokePhase, 1.0, Math.min(1, clampedDt * 14));
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 0.15, Math.min(1, clampedDt * 18));
      this.bladeFeather = THREE.MathUtils.lerp(this.bladeFeather, 0.9, Math.min(1, clampedDt * 18));
    } else if (strokeState === 'recovery') {
      // Smooth glide forward toward catch (0)
      this.strokePhase = Math.max(0, this.strokePhase - clampedDt * recoveryRate);
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 0.0, Math.min(1, clampedDt * 14));
      // Square blades right before catch (phase < 0.2)
      const targetFeather = this.strokePhase < 0.18 ? 0.0 : 1.0;
      this.bladeFeather = THREE.MathUtils.lerp(
        this.bladeFeather,
        targetFeather,
        Math.min(1, clampedDt * 14)
      );
    } else {
      // Idle / waiting: relax at mid-recovery with blades resting flat
      this.strokePhase = THREE.MathUtils.lerp(this.strokePhase, 0.55, Math.min(1, clampedDt * 3.5));
      this.bladeDepth = THREE.MathUtils.lerp(this.bladeDepth, 0.0, Math.min(1, clampedDt * 8));
      this.bladeFeather = THREE.MathUtils.lerp(this.bladeFeather, 1.0, Math.min(1, clampedDt * 8));
    }

    // Smooth S-curve phase for natural biomechanics
    const p = this.strokePhase; // 0 = catch (compressed near bow), 1 = finish (extended toward stern)

    // 1. Sliding seat slides along Z: -0.18 (catch, near feet) -> +0.34 (finish, back toward stern)
    const seatZ = THREE.MathUtils.lerp(-0.18, 0.34, p);
    this.seatGroup.position.z = seatZ;

    // 2. Torso swing: +0.46 rad leaned toward bow (-Z) at catch -> -0.34 rad layback toward stern (+Z) at finish
    // Legs drive first (0..0.55), torso opens mid-drive (0.25..0.85)
    const torsoT = THREE.MathUtils.smoothstep(p, 0.18, 0.92);
    const torsoAngle = THREE.MathUtils.lerp(-0.48, 0.36, torsoT);
    this.torsoPivot.rotation.x = torsoAngle;

    // 3. Oar sweep angle:
    // At catch (p=0), handles are forward (toward -Z) so outboard blades reach far toward BOW (-Z)!
    // Wait: rower faces +Z (stern). Pushing hands toward feet (-Z) reaches blades toward stern (+Z)?
    // Let's check real rowing geometry:
    //   Boat moves toward -Z (bow). Rower sits facing +Z (stern) with feet toward -Z (bow).
    //   Wait! In a real scull, the rower sits facing the STERN (+Z) — so their FEET are toward the STERN (+Z) and their BACK faces the BOW (-Z)!
    //   Let's keep that biomechanically accurate:
    //   Wait: if our stretcher is at -0.58 (bow side), then rower is facing -Z (bow), which looks awesome from behind in a game, OR facing +Z (stern) like Olympic sculling.
    //   Let's check which looks more iconic and authentic: in real rowing, the rower faces the stern (+Z), pulls handles toward the bow (-Z), and oar blades pull through water from bow (-Z) toward stern (+Z)!
    //   Let's make the oars sweep from bow (-Z) at catch to stern (+Z) at finish — that propels the water toward +Z and pushes the boat forward toward -Z!
    const sweepAngle = THREE.MathUtils.lerp(-0.62, 0.56, p);
    this.portOarSweep.rotation.y = -sweepAngle;
    this.stbdOarSweep.rotation.y = sweepAngle;

    // Blade dip (pitch): submerged during drive, elevated clear of water on recovery
    const dipAngle = THREE.MathUtils.lerp(-0.14, 0.16, this.bladeDepth);
    this.portOarPitch.rotation.z = -dipAngle;
    this.stbdOarPitch.rotation.z = dipAngle;

    // Blade feathering (roll around shaft axis)
    const featherRad = this.bladeFeather * (Math.PI * 0.48);
    this.portOarRoll.rotation.x = featherRad;
    this.stbdOarRoll.rotation.x = -featherRad;

    // 4. Arms reach forward (-Z) toward the moving oar handles
    const armPitch = THREE.MathUtils.lerp(1.22, 0.48, p);
    const armSpread = THREE.MathUtils.lerp(0.14, 0.34, p);
    this.leftArmGroup.rotation.set(armPitch - torsoAngle * 0.65, 0, armSpread);
    this.rightArmGroup.rotation.set(armPitch - torsoAngle * 0.65, 0, -armSpread);

    // 5. Legs (simple 2-bone IK from hip on sliding seat to foot stretcher at z = -0.56)
    const footZ = -0.56;
    const footY = 0.22;
    const hipZ = seatZ - 0.04;
    const hipY = 0.30;
    // Knee lifts higher when compressed at catch (p=0), flattens at finish (p=1)
    const kneeZ = (hipZ + footZ) * 0.5;
    const kneeY = THREE.MathUtils.lerp(0.56, 0.31, Math.min(1, p * 1.25));

    for (const side of [-1, 1]) {
      const upper = side === -1 ? this.leftUpperLeg : this.rightUpperLeg;
      const lower = side === -1 ? this.leftLowerLeg : this.rightLowerLeg;
      const x = side * 0.085;
      this.placeLimbSegment(upper, x, hipY, hipZ, x, kneeY, kneeZ);
      this.placeLimbSegment(lower, x, kneeY, kneeZ, x, footY, footZ);
    }

    // 6. Realistic hull dynamics: subtle surge on drive, pitch bob, micro-wave roll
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

  private placeLimbSegment(
    mesh: THREE.Mesh,
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number
  ): void {
    this._tmpVecA.set(x1, y1, z1);
    this._tmpVecB.set(x2, y2, z2);
    mesh.position.copy(this._tmpVecA).lerp(this._tmpVecB, 0.5);
    const dir = this._tmpVecB.sub(this._tmpVecA);
    const len = dir.length();
    mesh.scale.set(1, len / 0.44, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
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
