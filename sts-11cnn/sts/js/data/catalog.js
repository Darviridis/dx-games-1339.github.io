/* Game data (spec sections 4, 5, 8, 9, 12). Pure data: no DOM, no three.js, no logic.
   Change numbers here, never inside the rules. Everything is deep-frozen. */
(function (root) {
  'use strict';
  const STS = root.STS = root.STS || {};
  const freeze = o => { for (const v of Object.values(o)) if (v && typeof v === 'object') freeze(v); return Object.freeze(o); };

  const hulls = {
    firefly: {
      id: 'firefly', name: 'Firefly', slots: 2, cost: 100, integrity: 100, visibility: 1000,
      crossingTime: 300,                        // seconds to cross the map diagonal at direct speed
      jump: { rangeFrac: 0.20, prepTime: 45 },  // range as a share of the diagonal D; seconds of preparation
      // Visual only: generator formula (1 standard, 2 tornado), size class (see view.classes), cuboid count and seed of the generated model.
      model: { formula: 1, cls: 0, N: 6, seed: 20240607 },      // Corvette class (reference sizes): bounding diameter 6
      // Hit location (spec 8.10.8): how often each part is the one that is hit. composition.hull is the HULL SIZE, not the hull integrity above.
      composition: { hull: 200, internals: [{ id: 'reactor', size: 50 }] },
      dangerZone: { small: 100, large: 250 }   // 8.10.9: radii in map units around this hull when it explodes
    },
    mole: {
      id: 'mole', name: 'Mole', slots: 4, cost: 200, integrity: 180, visibility: 1700,
      crossingTime: 600,
      jump: { rangeFrac: 0.40, prepTime: 120 },
      model: { formula: 1, cls: 1, N: 9, seed: 7771 },           // Frigate class: diameter 11.2 (visibility 1700 / 1000 is close to 11.2 / 6)
      composition: { hull: 300, internals: [{ id: 'reactor', size: 50 }] },
      dangerZone: { small: 150, large: 300 }
    }
  };

  const weapons = {
    small_cannon: {
      vRef: 225, id: 'small_cannon', type: 'weapon', name: 'Small Cannon', slots: 1, cost: 20,
      impact: 110, aimTime: 8, aimVariation: 0.25, cooldown: 3,
      preferredRange: 500, maxRange: 2000, preferredVisibility: 2000,
      visibilityIncrease: 0.20
    },
    medium_cannon: {
      vRef: 275, id: 'medium_cannon', type: 'weapon', name: 'Medium Cannon', slots: 2, cost: 40,
      impact: 240, aimTime: 12, aimVariation: 0.25, cooldown: 6,
      preferredRange: 750, maxRange: 3000, preferredVisibility: 3400,
      visibilityIncrease: 0.40,
      // aim_multiplier (spec 8.10.8): scales the INTERVAL of a part in the hit location roll. Not related to the aim TIME hook aimMultiplier of weapons.js.
      componentAim: { reactor: 1.75 }
    }
  };

  const shields = {
    small_shield: { id: 'small_shield', type: 'shield', name: 'Small Shield', slots: 1, cost: 20, strength: 110, integrity: 100 },
    medium_shield: { id: 'medium_shield', type: 'shield', name: 'Medium Shield', slots: 3, cost: 60, strength: 200, integrity: 180 }
  };

  const rules = {
    budget: 1000,
    matchBudget: { min: 100, max: 5000, step: 100 },   // limits for the Match Configuration screen (spec 3.3); step is only the spinner increment
    maxFleet: 10,
    maxShieldsPerCraft: 1,                      // default #5 in the plan: the spec does not say how several shields resolve
    thinkCycle: 15,                             // seconds
    commandLifetime: 180,                       // seconds

    // 8.5 distance accuracy and 8.4 firing limit
    distanceAccuracy: { fullFrac: 0.5, zeroFrac: 2, slope: 60, floor: 10 },

    // 8.8.2 visibility penalty: every shot adds its own stack (they compound); each stack is full for 10 s,
    // then fades linearly to nothing over the next 20 s
    visibilityDebuff: { hold: 10, decay: 20 },

    // 8.9 shields
    shield: {
      base: 10, slope: 100,
      degradation: [0, 30, 60, 90],             // by previous successful deflections (3 or more = 90)
      minPercent: 5, maxPercent: 95,
      distancePenaltyMax: 30, distancePenaltyRangeFrac: 0.75,
      deflectLossFactor: 0.25, penetrateLossFactor: 0.5,
      regenDelay: 30, regenRate: 1
    },

    // 8.10.4 hull outcome chances for a HULL hit, in percent, by impact ratio = weapon impact / hull integrity.
    // Hull integrity is static (8.10.2): it is only used for this ratio and never reduced by hits.
    // Between two rows every chance changes in a straight line; above the last row the last row applies. Each row adds up to 100.
    hullOutcome: [
      { ratio: 0, damaged: 100, disabled: 0, destroyed: 0 },
      { ratio: 1.1, damaged: 70, disabled: 20, destroyed: 10 },      // Firefly hit by a Small Cannon (110 / 100)
      { ratio: 2.4, damaged: 45, disabled: 30, destroyed: 25 },      // Firefly hit by a Medium Cannon (240 / 100)
      { ratio: 4, damaged: 20, disabled: 35, destroyed: 45 }         // placeholder for future weapons: no current weapon and hull reach it
    ],

    // 8.10.8: what a hit on each part of a craft's composition does. A part with no row here is an error (rules.componentOutcome throws).
    //   table:  one outcome roll on rules.hullOutcome (impact ratio), outcomes damaged / disabled / destroyed
    //   always: a fixed outcome, no roll
    componentOutcomes: {
      hull: { kind: 'table' },
      reactor: { kind: 'always', outcome: 'reactor_bloom' }
    },

    reactorBloom: {
      // Demo wins on effects: its sequence is 8 s bloom + 4 s consumption + 1.5 s charge = 13.5 s (spec said 5 s).
      fuse: 13.5
    },

    // 8.10.9 danger zones of every explosion (a craft destroyed by a hull hit, or the end of a Reactor Bloom). The radii belong to the exploding
    // craft's hull (hulls.*.dangerZone). Small zone: ordinary explosion = Damaged, Reactor Bloom = removed. Large zone: the debuffs.
    dangerZones: {
      visibilityIncrease: 0.50, visibilityDuration: 15,
      aimIncrease: 0.25, aimDuration: 10
    },

    // 9.2 movement
    movement: {
      jumpSpeedFrac: 0.5,                       // jump speed = 0.5 x map diagonal per second
      accelFrac: 1 / 3000                       // default #11 (step 7): one constant acceleration for every hull, D / 3000 per second squared.
                                                // A Firefly (D/300 per second) needs 10 s to reach full speed, a Mole (D/600) needs 5 s.
    },

    // Projectiles (step 8). Speed is a share of the map diagonal per second: 0.1 x 5000 = 500 u/s on Open Space, so a Small Cannon shot
    // at its preferred range (500) flies 1 s and at its maximum range (2000) flies 4 s. A shot that misses ends at a random point
    // between min and max map units from where the target was when the shot was fired.
    // hugeMiss: a shot at a craft that is jumping (9.2) always misses by a lot; no hit roll is made, only the offset (this range) is drawn.
    projectile: { speedFrac: 0.1, miss: { min: 40, max: 120 }, hugeMiss: { min: 300, max: 700 } },

    // Behaviour layer (step 10, defaults #18 to #25 in docs/PLAN.md). Distances in map units unless a Frac says it is a share of the diagonal D.
    autonomy: {
      chargeStandoff: 0.5,                      // default #9: Charge stops at this share of the preferred range of the craft's shortest-range weapon
      unarmedStandoff: 150,                     // a craft with no weapon that charges stops this far from its target
      coverDepth: 0.5,                          // take cover: the craft heads for the point this share of the cover radius from the cover centre (0 = centre)
      nearRadiusFrac: 0.05                      // default #10: Highlight Cover on a map with no cover points picks a random point within this share of D of the issuer
    },

    // Simulation clock (step 7). The simulation advances in fixed ticks; the view asks the clock how many to run each frame.
    sim: {
      tick: 0.1,                                // seconds of simulated time per step
      timeScales: [0.5, 1, 2, 5],               // simulated seconds per real second the player can pick (the top speed is 5x since step 10b)
      defaultScale: 1,
      maxStepsPerFrame: 40,                     // a slow frame never runs more than this many ticks (the rest is dropped, so there is no spiral)
      maxFrameSeconds: 0.25                     // a real frame longer than this (a sleeping tab, say) counts as this long
    }
  };

  // Behaviour options (spec section 7), used by the lobby, the AI and the behaviour layer.
  const behaviour = {
    targeting: ['random', 'closest', 'highest_hit_chance', 'respond_to_commands'],
    firing: ['fire_at_will', 'fire_at_hit_chance'],
    movement: ['random', 'charge', 'take_cover', 'respond_to_commands'],
    commands: ['none', 'highlight_target', 'highlight_cover', 'highlight_aggression'],

    // Defaults for a newly bought craft. fireThreshold is the X of "Fire at Hit Chance X", in percent.
    defaults: { targeting: 'closest', firing: 'fire_at_will', fireThreshold: 50, movement: 'charge', commands: 'none', jumps: false },   // jumps are off for a new craft (changed after step 11); the lobby switch turns them on
    fireThreshold: { min: 1, max: 100 },

    // Lobby text (spec 7), one entry per option.
    // jumps: a per-craft yes / no (not a list of options): when off the craft always moves directly, however far and however slow that is.
    jumpsLabel: { title: 'Allow jumps', hint: 'When on, the craft jumps whenever that is the faster way to a destination (9.2). When off it always moves directly.' },
    labels: {
      targeting: { title: 'Targeting', options: {
        random: { label: 'Random', hint: 'Picks any enemy craft at random.' },
        closest: { label: 'Closest', hint: 'Prefers the nearest enemy craft.' },
        highest_hit_chance: { label: 'Highest hit chance', hint: 'Prefers the enemy it is most likely to hit right now.' },
        respond_to_commands: { label: 'Respond to commands', hint: 'Attacks targets that allies have highlighted. Stands idle when there are none.' }
      } },
      firing: { title: 'Firing criterion', options: {
        fire_at_will: { label: 'Fire at will', hint: 'Fires as soon as the target can be engaged.' },
        fire_at_hit_chance: { label: 'Fire at hit chance X', hint: 'Aims at the target, then waits until the hit chance reaches X.' }
      } },
      movement: { title: 'Movement', options: {
        random: { label: 'Random', hint: 'Heads for random destinations.' },
        charge: { label: 'Charge', hint: 'Moves toward its target to improve its hit chance.' },
        take_cover: { label: 'Take cover', hint: 'Prefers an available cover position.' },
        respond_to_commands: { label: 'Respond to commands', hint: 'Follows movement orders from allies. Stands idle when there are none.' }
      } },
      commands: { title: 'Commands', options: {
        none: { label: 'None', hint: 'Never gives commands to allies.' },
        highlight_target: { label: 'Highlight target', hint: 'Marks the enemy it chooses as a target for allies to focus on.' },
        highlight_cover: { label: 'Highlight cover', hint: 'Sends allies to the cover point closest to itself.' },
        highlight_aggression: { label: 'Highlight aggression', hint: 'Marks any enemy that targets it, for allies to focus on.' }
      } }
    }
  };

  // Who the player faces (spec 3.3). Each entry becomes one extra player in the match; more local players can be added later.
  const opponents = {
    human: { id: 'human', kind: 'human', label: 'Player 2', name: 'Player 2', hint: 'A second person on this device. You take turns building and deploying.' },
    ai: { id: 'ai', kind: 'ai', label: 'AI opponent', name: 'AI opponent', hint: 'The computer builds and deploys its own fleet.' }
  };

  // Team colours for up to four local players (blue and amber are the classic colour-blind-safe pair; markers also differ in shape by hull).
  const teamColors = ['#4fb8ff', '#ffa63d', '#3ecf6e', '#c58bff'];

  // Battlefield view (step 5), all visual. Lengths in map units, sizes in screen pixels.
  // Visual settings. Taken from the reference arena (scaling_arena_v11), which has authority over the older step 5 look.
  const view = {
    // Ship classes of the reference: bounding diameters in map units, names, and the default cuboid count of each class.
    classes: { od: [6, 11.2, 20.8, 38.7, 72], names: ['Corvette', 'Frigate', 'Cruiser', 'Battleship', 'Dreadnought'], defaultN: [6, 9, 13, 18, 26] },
    hover: 2,                                                         // ships float this far above the map plane
    camera: {
      near: 0.1, far: 60000, pixelRatioMax: 1.5,
      fov: { free: 45, tactical: 40, engage: 45 },                    // degrees, per view
      // tactical: the camera looks at a focus point from `dist` away at `tilt` degrees above the horizon (90 = straight down).
      // The reference limits dist to 3000 on an 8000 map; here the limit is large enough to see a whole map.
      tactical: { dist: 200, min: 20, max: 8000, tilt: 45 },
      presets: { top: { tilt: 90 }, angled: { tilt: 38 } },           // whole-map views (reference: from above / angled)
      fitMargin: 0.9,                                                 // a fitted map keeps its corners inside this share of the screen
      engageDefault: 'C',
      engage: {                                                       // engagement camera variants (reference ENG_VARS): pitch, yaw in degrees, focus bias towards the target
        A: { name: 'Tactical top', pitch: 60, yaw: 90, bias: 0.5 }, B: { name: 'Cinematic side', pitch: 18, yaw: 90, bias: 0.5 },
        C: { name: 'Three-quarter (sway)', pitch: 35, yaw: 55, bias: 0.55, sway: 1 }, D: { name: 'Shooter shoulder', pitch: 25, yaw: 0, bias: 0.65 },
        E: { name: 'Impact flank', pitch: 30, yaw: 155, bias: 0.8, dm: 0.7 }
      },
      dragSpeed: 0.005, wheelSensitivity: 0.001, keyZoom: 1.25, slide: 0.8,   // radians per pixel; zoom per wheel unit; zoom per key press; slide speed in distances per second
      padding: 0.15                                                   // how far past the map edge the focus may go, as a share of the map size
    },
    light: { ambient: [0x8a9bb8, 0.65], sun: [0xffffff, 0.9], sunAt: [6, 10, 8] },
    floor: 0x0b111c, border: 0x8caae0,
    // grids: spacing, colour, opacity, and the camera heights between which the grid fades out completely (null = never)
    grids: [{ step: 1000, color: 0x7896c8, opacity: 0.4, fade: null }, { step: 100, color: 0x7896c8, opacity: 0.2, fade: [2500, 6000] }, { step: 10, color: 0x7896c8, opacity: 0.12, fade: [150, 700] }],
    // light line sweeping head to tail over every hull (reference HL; minPx / bloomMinPx keep it visible on small craft)
    highlight: { on: true, interval: 12.5, dur: 3.8, width: 0.1, trail: 0.5, strength: 0.75, rim: 1, color: '#ffffff', minPx: 3, bloom: 0.65, bloomSize: 0.5, bloomMinPx: 23, xray: 0.45, xrayLine: 1 },
    // engine trails (reference trailCfg); colour 'engine' or 'ship'
    trail: { on: true, life: 6, bright: 1, width: 1, tail: 0.2, fade: 1.5, minPx: 2, color: 'engine', engineColor: 0x6fd0ff },
    // effect scale (reference KCFG, v12): every effect is scaled by ITS OWN distance to the camera: k = clamp((d / ref) ^ power, min, max).
    // Effects (flashes, halos, projectile cores, ribbons, impacts) use ref / power / min / max; particles and smoke use refP / powerP / minP / maxP.
    kappa: { auto: true, fixed: 1, ref: 100, power: 0.7, min: 0.8, max: 6, refP: 41.76, powerP: 0.4425, minP: 2, maxP: 3, minDist: 5 },
    // Weapon looks (step 11), from the reference arena's projectile settings: Small Cannon = reference "Cannon 1" (C1), Medium Cannon = reference "Cannon 2" (C2).
    // Visual values only: speed, cooldown, hit chance, range and the reference's own miss logic are NOT here (the simulation decides them). `power` is the
    // reference's projectile strength for the shield reactions; vRef = the reference's shot speed, used only to pace the launch smoke; k* settings scale effects (see kappa below); everything else is described in the reference.
    weaponFx: {
      small_cannon: {
      vRef: 275, coreRadius: 0.1, coreLen: 0.9, haloSize: 3, haloOffset: 0.5, haloOpacity: 0.6, muzzle: 1, ribTail: 0.1, ribWidth: 0.9, ribTaper: 0.5, ribOpacity: 0.35,
      ribCurve: 1.2, ribL: 10, ribFade: 5, contactCount: 26, contactSize: 4.8, contactForce: 1.5, contactSpread: 0.9, contactLift: 0.35, contactDrag: 1.2,
      contactLife: 1.35, contactFlash: 1.2, b1Count: 70, b1Spread: 12, b1Speed: 8.8, b1Life: 2.76, b1Size: 0.4, b1Bright: 0.9, b2Count: 30, b2Spread: 28, b2Speed: 28,
      b2Life: 1.2, b2Size: 0.4, b2Bright: 1.2, exitRate: 18, exitDur: 4, exitSmokeSize: 3.6, exitLife: 2.5, exitOpacity: 0.35, exitDrag: 0.9, exitLift: 0.3, dmgSize: 1.08,
      heatSize: 1.44, heatTime: 16, exitFlash: 4, core: "#e4f0ff", halo: "#4d9dff", tint: "#b7c8fb", b2: "#cfe4ff", heat: "#2a6bff", lnCount: 0, lnSpread: 6, lnDist: 80,
      lnFade: 3, lnSize: 0.35, lnBright: 1.2, lnColor: "#ff2a1a", lnFlash: 4.4, lnFlashColor: "#471c9c", lnSmokeCount: 75, lnSmokeSpread: 7, lnSmokeSize: 2,
      lnSmokeFade: 5, lnSmokeOpacity: 0.45, lnSmokeDist: 18, lnRandDist: 0.15, lnSmokeRandDist: 0.75, lnSpeed: 1, lnRandSpeed: 0.2, lnRandSize: 0.3, lnRandLife: 0.3,
      lnRandPos: 0.1, lnFlashSize: 41, lnFlashTime: 0.25, lnFlashCurve: 1.5, lnFlashOffset: 0.8, lnFlashDisc: 7.6, lnSmokeSpeed: 1.09, lnSmokeGrow: 2.25,
      lnSmokeRandSpeed: 0.55, lnSmokeRandSize: 0.9, lnSmokeRandLife: 0.7, lnSmokeRandPos: 0.2, power: 2.3, lnType: "target", lnGlow: 0, lnGlowOp: 0.35, lnStartOp: 1,
      lnRise: 0, lnFlicker: 0, lnFlickerAmt: 0.5, lnSizeEnd: 0.6, l2Count: 0, l2Spread: 6, l2Dist: 80, l2Speed: 1, l2Fade: 3, l2Size: 0.35, l2Bright: 1.2,
      l2Color: "#ff2a1a", l2RandSpeed: 0.2, l2RandDist: 0.15, l2RandSize: 0.3, l2RandLife: 0.3, l2RandPos: 0.1, l2Type: "target", l2Glow: 0, l2GlowOp: 0.35, l2StartOp: 1,
      l2Rise: 0, l2Flicker: 0, l2FlickerAmt: 0.5, l2SizeEnd: 0.6, lnSmokeDur: 0, lnSmokeDelay: 0, lnSmokeSpreadType: "target", plLight: 1, plRadius: 15,
      plColor: "#4d9dff", plFlicker: 0.15, plFlickerRate: 12, ctFlash: 0, ctFlashSize: 11, ctFlashTime: 0.66, ctFlashCurve: 1.5, ctFlashOffset: 0.8, ctFlashDisc: 5.22,
      ctFlashColor: "#ffffff", kOverride: 0, kMax: 0, lnVT: 0, lnHold: 0, lnAcc: 0, lnCap: 0, l2VT: 0, l2Hold: 0, l2Acc: 0, l2Cap: 0, lnSmokeColor: "#aab0b8",
      lnSmokeColor2: "#6c717a", lnSmokeVT: 0, lnSmokeHold: 0, lnSmokeAcc: 0, lnSmokeCap: 0, contactVT: 0, contactHold: 0, contactAcc: 0, contactCap: 0, contactDist: 0,
      exitVT: 0, exitHold: 0, exitAcc: 0, exitCap: 0, exitDist: 0, exitSpeed: 1, lnSmokeColRand: 0.3, contactColor: "#959ba5", contactColRand: 0.3, exitColor: "#9aa0a8",
      exitColRand: 0.3
    },
      medium_cannon: {
      vRef: 275, coreRadius: 0.1, coreLen: 0.9, haloSize: 4, haloOffset: 0.5, haloOpacity: 0.75, muzzle: 1, ribTail: 0.1, ribWidth: 0.9, ribTaper: 0.5, ribOpacity: 0.35,
      ribCurve: 1.2, ribL: 10, ribFade: 6, contactCount: 26, contactSize: 4.8, contactForce: 1.5, contactSpread: 0.9, contactLift: 0.35, contactDrag: 1.2,
      contactLife: 1.35, contactFlash: 1.2, b1Count: 70, b1Spread: 12, b1Speed: 8.8, b1Life: 7.6, b1Size: 0.4, b1Bright: 0.9, b2Count: 30, b2Spread: 14, b2Speed: 22.2,
      b2Life: 2.9, b2Size: 0.4, b2Bright: 1.2, exitRate: 24, exitDur: 8, exitSmokeSize: 2.05, exitLife: 10, exitOpacity: 0.65, exitDrag: 0, exitLift: 0.05, dmgSize: 1.08,
      heatSize: 1.44, heatTime: 16, exitFlash: 4, core: "#ffffff", halo: "#94ff30", tint: "#ffff00", b2: "#cfe4ff", heat: "#ff0000", lnCount: 0, lnSpread: 6, lnDist: 80,
      lnFade: 3, lnSize: 0.35, lnBright: 1.2, lnColor: "#ff2a1a", lnFlash: 2.8, lnFlashColor: "#ffffff", lnSmokeCount: 78, lnSmokeSpread: 25, lnSmokeSize: 6.15,
      lnSmokeFade: 5, lnSmokeOpacity: 0.1, lnSmokeDist: 20, lnRandDist: 0.15, lnSmokeRandDist: 0.7, lnSpeed: 1, lnRandSpeed: 0.2, lnRandSize: 0.3, lnRandLife: 0.3,
      lnRandPos: 0.1, lnFlashSize: 11, lnFlashTime: 0.66, lnFlashCurve: 1.5, lnFlashOffset: 0.8, lnFlashDisc: 5.22, lnSmokeSpeed: 0.4, lnSmokeGrow: 1.33,
      lnSmokeRandSpeed: 0.5, lnSmokeRandSize: 0.2, lnSmokeRandLife: 0.05, lnSmokeRandPos: 0.2, power: 2.3, lnType: "target", lnGlow: 0, lnGlowOp: 0.35, lnStartOp: 1,
      lnRise: 0, lnFlicker: 0, lnFlickerAmt: 0.5, lnSizeEnd: 0.6, l2Count: 0, l2Spread: 6, l2Dist: 80, l2Speed: 1, l2Fade: 3, l2Size: 0.35, l2Bright: 1.2,
      l2Color: "#ff2a1a", l2RandSpeed: 0.2, l2RandDist: 0.15, l2RandSize: 0.3, l2RandLife: 0.3, l2RandPos: 0.1, l2Type: "target", l2Glow: 0, l2GlowOp: 0.35, l2StartOp: 1,
      l2Rise: 0, l2Flicker: 0, l2FlickerAmt: 0.5, l2SizeEnd: 0.6, lnSmokeDur: 0, lnSmokeDelay: 0, lnSmokeSpreadType: "target", plLight: 1, plRadius: 15,
      plColor: "#4d9dff", plFlicker: 0.15, plFlickerRate: 12, ctFlash: 0, ctFlashSize: 11, ctFlashTime: 0.66, ctFlashCurve: 1.5, ctFlashOffset: 0.8, ctFlashDisc: 5.22,
      ctFlashColor: "#ffffff", kOverride: 0, kMax: 0, lnVT: 0, lnHold: 0, lnAcc: 0, lnCap: 0, l2VT: 0, l2Hold: 0, l2Acc: 0, l2Cap: 0, lnSmokeColor: "#ffffff",
      lnSmokeColor2: "#8c8c8c", lnSmokeVT: 0.066, lnSmokeHold: 0, lnSmokeAcc: 0, lnSmokeCap: 0, contactVT: 0, contactHold: 0, contactAcc: 0, contactCap: 0, contactDist: 0,
      exitVT: 0, exitHold: 0, exitAcc: 0, exitCap: 0, exitDist: 0, exitSpeed: 1, lnSmokeColRand: 0.65, contactColor: "#959ba5", contactColRand: 0.3, exitColor: "#9aa0a8",
      exitColRand: 0.3
    }
    },
    // Shield look (reference SH): colour, breathing, the ring reactions (ringNone / ringFull / ringMid / ringPen), flashes, particles, and the radius by craft size.
    shield: {
      on: true, color: "#4da6ff", opacity: 0.075, pulse: 0.65, pulseTime: 10, strong: 2.5, hitDrop: 0.5, recover: 15, wave: 3, waveTime: 1.4, ringNone: 1.1, ringFull: 2.5,
      ringMid: 0.6667, ringPen: 0.75, ringOpacity: 0.5, flashColor: "#3d8bff", flashSize: 1.6, flashTime: 1.7, flashBright: 2.5, ppDrift: 0.3, ppDrag: 0.25,
      rpColor: "#c9fe67", rpCount: 8, rpSize: 2.6, rpLife: 6, rpHalo: 2.3, rpHaloOp: 0.35, rpFlicker: 0.7, rpFlickerAmt: 0.6, pCount: 20, pSize: 1.25, pSpeed: 4,
      pLife: 5.1, pColor: "#5aa8ff", ppColor: "#eeff00", ppLife: 10, pf1Time: 0.77, pf1Curve: 0.9, pf1Offset: -0.1, pf1Disc: 0.6, pf1Color: "#46ff5a", pf1Delay: 0,
      pf1RandDelay: 0.03, pf1RandSize: 0.25, pf1RandTime: 0.2, pf1RandPos: 0.3, pf2Time: 0.5, pf2Curve: 1.5, pf2Offset: 0.6, pf2Disc: 1.25, pf2Color: "#ffffff",
      pf2Delay: 0.08, pf2RandDelay: 0.1, pf2RandSize: 0.55, pf2RandTime: 0.2, pf2RandPos: 0.35, pf3Time: 1.7, pf3Curve: 3.2, pf3Offset: 0.3, pf3Disc: 0.85,
      pf3Color: "#ffff00", pf3Delay: 0.26, pf3RandDelay: 0.22, pf3RandSize: 0.25, pf3RandTime: 0.2, pf3RandPos: 0.2, scaleOn: true, scaleRef: 10, scaleMin: 0.1,
      ppCount: 12, radSmallSize: 5, radSmallMul: 4, radMidSize: 20, radMidMul: 2, radBigSize: 50, radBigMul: 1, ppSize: 0.7
    },
    beacon: 0.035, labelScale: [0.2, 0.03],                           // ring size and label size, as a share of the screen height
    axisLabels: 1000
  };

  // Deployment (step 6, spec 3.5). Positions move in these steps (map units); the AI placeholder fleet is used until the real AI builder exists (step 15).
  const deploy = {
    nudgeSteps: [1, 10, 50, 100], defaultStep: 10,
    aiPlaceholder: {
      maxCount: 5,                                                   // the placeholder fleet is cut short when the budget runs out
      craft: [
        { hull: 'firefly', equipment: ['small_cannon', 'small_shield'] },
        { hull: 'mole', equipment: ['medium_cannon', 'small_shield'] },
        { hull: 'firefly', equipment: ['small_cannon', 'small_shield'] },
        { hull: 'firefly', equipment: ['small_cannon', 'small_shield'] },
        { hull: 'mole', equipment: ['medium_cannon', 'small_shield'] }
      ]
    }
  };

  const equipment = Object.assign({}, weapons, shields);   // one lookup by id

  STS.data = freeze({ hulls, weapons, shields, equipment, rules, behaviour, opponents, teamColors, view, deploy });
})(typeof globalThis !== 'undefined' ? globalThis : window);
