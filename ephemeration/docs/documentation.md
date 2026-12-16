# Space Tactical Simulator — Game Design Documentation

File: `documentation.md` Document status: Design specification, revision 10 (see the revision log) Platform: Single-page web application Distribution: GitHub Pages Technology stack: TBD

# Revision Log

## Revision 11 (economy settled; AI opponent; headless runner, step 15)

**Prices (6.3) now follow one rule: every slot costs 30**, in the hull and in the equipment. Firefly hull 60 (2 slots), Mole hull 120 (4 slots), Small Cannon 30, Small Shield 30, Medium Cannon 60 (2 slots), Medium Shield 90 (3 slots). A fully equipped craft therefore costs 60 a slot and **equipment is exactly half of the cost**: ten Fireflies with a Small Cannon and a Small Shield cost **1,200**, five Moles with four slots of equipment cost **1,200** (the 6.2 targets). The Mole example is a Medium Cannon + a Small Cannon + a Small Shield (240); Medium Cannon + Medium Shield needs 5 slots and does not fit. The old prices (hulls 100 / 200, equipment 20 a slot) are in `docs/balance/prices-spec-6.3.json` (load it on the Game Balance screen to go back).

**AI opponent (1.3, 13 item 7):** a random fleet that fits the budget and a random, coherent set of orders, placed automatically (see `js/sim/ai.js`). **Headless runner:** `tools/balance.js` plays many battles without a screen (`random`, `duel`, `economy`).

## Revision 10 (environments: step 13 readings)

Default #13 is now fixed in data (`rules.environment` in `catalog.js`, `intensity` on gas areas in `maps.js`). A craft is inside an area while its **centre is within the circle** (edge included). Every area it is inside gives one **visibility multiplier** and they **stack by multiplication**: an asteroid field gives **x0.75**; a gas cloud gives **1 - intensity x 0.5** (intensity 0..1 per area, default 1; the shipped clouds use 0.8, 0.5 and 0.7). A multiplier below 1 is cover (less visibility, fewer hits, 8.6). Areas never block movement, targeting or shots. Rocks that a Reactor Bloom removes change the look only: the logical area keeps its multiplier. Looks (visual only): rocks glow (and cool down over 30 s, with a red halo) and play the weapon contact effects when shots pass through them or a small zone explosion reaches them, darken a little per hit, are shoved briefly by the large zone and come back, and **disintegrate** when a bloom removes them; gas clouds are drifting puffs that follow one shared wind (40 degrees, 6 u/s). Ships pushing asteroids and the shield flash on contact with an asteroid are **not** implemented (the step task skips pushing; the flash belongs to it).

## Revision 9 (Reactor Bloom lasts 30 s)

The Reactor Bloom is longer: the **active time is 15 s** (was 8 s) and the **consumption and charge together take another 15 s**, so the explosion comes **30 s** after the reactor hit (was 13.5 s). The visual split is 15 s bloom, 11 s consumption, 4 s charge. Everything else of Revision 8 stands. The blue ray of the shot that started the bloom now **grows** during the active time as in the visual demo (it lengthens, widens and brightens as the bloom intensifies), starting from the size of an ordinary damage ray. A craft that has been removed from the game no longer shows the highlight sweep. Read "13.5 s", "8 s" and "5.5 s" in 8.10.5, 8.10.6, 8.10.9 and the tables as 30 s, 15 s and 15 s.

## Revision 8 (Reactor Bloom: the craft is eliminated when the ball forms)

The 13.5 s of a Reactor Bloom are now two stages for the simulation, not one (8.10.5):

- **Active stage, the first 8 s after the reactor hit.** Unchanged: the spacecraft keeps all its systems (it moves, fires, deflects and is a valid target). The shot that started the bloom leaves a **blue ray** in the hull: it is the ordinary damage ray (the orange one of a Damaged or Disabled hull) along the shot line, in the bloom's colour. The blue marks which shot started the bloom.
- **Elimination, 8 s after the hit.** The reactor consumes the spacecraft. From that tick it is **destroyed**: it stops where it is, drops its destination, its targets and its aims, it no longer fires, its shield is gone, enemies can no longer target it and shots still in flight at it do nothing. It does **not** make an ordinary explosion (no fireball, no wreckage, no Damaged neighbours at this moment). What remains is a ball of light at the place where it stopped (visual only: the hull heats up and dissolves into it over 4 s, then it charges for 1.5 s).
- **Explosion, 13.5 s after the hit** (5.5 s after the elimination). The ball explodes: the Reactor Bloom explosion of 8.10.9, once, with its danger zones, centred where the craft stopped. It is blue, with a flat blue ring and a distortion shock wave, and it leaves no wreckage.

Consequences: the Reactor Bloom countdown to the **explosion** is still 13.5 s; the new parameter is the **active time** of 8 s (`rules.reactorBloom.active`). A craft that another Reactor Bloom explosion removes **before** the 8 s are over is removed and never explodes (as before). A craft that has already been consumed is no longer a craft: the small zone of another explosion does not remove it, and its ball still explodes on time. A craft's loss for the win condition counts from its elimination, not from the explosion. This replaces "keeps all its systems for the whole 13.5 s and is destroyed when the countdown ends" of Revision 2 and 5.

## Revision 7 (danger zone sizes)

The danger zones of 8.10.9 have fixed radii, set by the hull of the spacecraft that explodes: **Firefly small 100 units, large 250 units; Mole small 150 units, large 300 units.** This replaces the radii of Revision 6 (3 and 12 times the craft radius). What the zones do is unchanged. The visual reference still draws its own zones at the old proportions; the game uses these numbers.

## Revision 6 (new visual reference; danger zones)

The visual reference is now `docs/reference/scaling_arena_v12.html`. It replaces `scaling_arena_v11.html` with the authority given in Revision 3: visuals only.

**One change to the simulation, taken from the reference by decision: danger zones (new 8.10.9).**

- Every explosion has a **small** and a **large** danger zone around the exploding spacecraft: 3 and 12 times its craft radius.
- Small zone of an ordinary explosion (Destroyed): every other spacecraft in it becomes Damaged.
- Small zone of a Reactor Bloom explosion: every other spacecraft and every asteroid in it is removed from the game.
- Large zone of **both** kinds: the visibility and aiming time debuffs of 8.10.5.
- This replaces the Reactor Bloom explosion radius of 300 and the rule "the explosion does no damage". An ordinary explosion, which had no effect on its neighbours, now has both zones.

**Adopted from the new reference as visuals only** (no simulation effect): gas clouds with wind, the craft identification rays (one vertical coloured ray per craft), the ring reactions of the shields, the distance-based effect scale, the heating and pushing of asteroids by explosions, and the removal of fog.

**Not adopted:** the Accelerator Critical failure. Spacecraft have no accelerator, and no part of it is to be ported into the game. The Riptide and the beam weapons stay unused. The weapon statistics of the reference stay demo values (Revision 3).

## Revision 5 (behaviour layer; readings fixed while implementing step 10)

Sections 7, 8.2 and 9.2 are implemented as written. Where they were silent, these readings are in force (full list: `PLAN.md`, defaults #18 to #25):

- **Cover (7):** cover points are the asteroid fields of the map (gas clouds are not cover). Take Cover and Highlight Cover use the field nearest to the craft (distance to its edge); followers head for the point half a radius from its centre. A map with no asteroid field has no cover: Take Cover stands idle, Highlight Cover names a random point within 5% of the diagonal around the issuer.
- **Commands (7):** one live command per issuer and kind; allies only; a craft never follows its own command; a command is gone exactly 180 s after it was issued; the commands of an issuer that is later Damaged, Disabled or destroyed stay until they expire; a target command whose target is destroyed is skipped (the next-highest authority is used). Highlight Target names the target of the issuer's first weapon that has one; Highlight Aggression names the closest enemy with a weapon aimed at the issuer, looked up at the issuer's thinking tick.
- **Thinking cycles (7):** each craft's first cycle starts 0.1 to 15 s after the battle begins (random per craft), then every 15 s. A craft in a jump does not think, a Damaged, Disabled or destroyed craft does not think, a burning craft does. When a craft thinks it selects a target for each weapon, then its movement, then its command, in that order. An idle task brakes the craft to a stop.
- **Charge (7):** moves towards the target of its shortest-range weapon and stops at 0.5 x that weapon's preferred range; a craft with no weapon picks a target itself and stops 150 units away.
- **Allow jumps (7, 9.2):** every craft has an on / off option "Allow jumps" in the fleet lobby (default on). When off, the craft always uses Direct Movement, even where a jump would be faster. It is part of the craft's fixed configuration.
- **Time scales (3.6):** the combat screen offers 0.5x, 1x, 2x and 5x; 5x is the top speed.
- **Jump (9.2):** only an intact craft jumps. The craft stops at once, drops its targets and aim, idles for the preparation time and then flies at the jump speed with no acceleration. A shot fired at a jumping craft is a huge miss (no hit roll, it lands 300 to 700 units away); shots already in flight at it become huge misses when the jump starts; so a jumping craft is never hit. A craft that is somehow made Damaged, Disabled or Destroyed mid-jump stops where it is.

## Revision 4 (hit location, outcomes and the Disabled state; readings fixed while implementing step 9)

- **Two-stage hit resolution (new 8.10.8, 8.10.4 to 8.10.6):** a hit that gets past the shield (or hits an unshielded craft) first lands on a **part** of the spacecraft: the hull or the reactor (more parts can be added later). A numeric composition model decides which one: every part owns an interval of a number line whose length is its size, and one roll picks the interval. A weapon may enlarge the interval of a part with an aim multiplier (Medium Cannon: reactor 1.75). Only then is the outcome decided.
- **Reactor hit:** always starts the Reactor Bloom (100%, no roll). **Hull hit:** one roll on the existing impact-ratio table, whose outcomes are now **Damaged, Disabled, Destroyed**. The Reactor Bloom column of the old table was renamed **Disabled**; the numbers did not change.
- **New condition Disabled (8.10.5):** all systems are off: engines, weapons and the shield. Damaged keeps its shield. Condition order: intact < Damaged < Disabled < Reactor Bloom < Destroyed (a craft only ever gets worse).
- **Reactor Bloom takes no system away (8.10.5):** a spacecraft in a bloom countdown keeps its engines, weapons and shield for the first 8 s and is then consumed by its reactor (Revision 8; originally it kept them for the whole 13.5 s). This replaces the earlier "immobilized" rule. A craft that was already Damaged or Disabled keeps the systems it already had off; the bloom gives nothing back.
- **Hits on a craft in bloom (8.10.6):** no outcome, but the hit location is still rolled so that the view can show where it landed (a reactor hit shows the reactor penetration ray).
- **Shield (8.9.8, 8.9.9):** a Disabled craft's shield is offline for good: it takes no hits, draws no roll and does not regenerate, and its state is frozen. A Damaged craft's shield works as before.
- **Hull size (4.2) is not hull integrity:** hull size only says how often the hull is the part that is hit; integrity stays static and only feeds the impact ratio.
- **Reactor Bloom debuffs (8.10.5), reading fixed in step 9:** the explosion applies them once, at the moment it goes off, to every spacecraft that is not destroyed within 300 units, of any faction. The exploding craft is destroyed by the explosion and gets none; nothing nearby changes while the countdown runs. The explosion itself does no damage. (Radius and damage rule replaced by Revision 6, danger zones.) Visibility x1.5 lasts 15 s; aiming time x1.25 lasts 10 s and also stretches the remaining time of aims already in progress once. Debuffs of several explosions stack multiplicatively.
- **When the rolls are made:** the hit roll when the shot is fired; the shield roll, the location roll and the outcome roll when the projectile arrives, in that order and only when needed (with the impact, preferred range and shooter distance of the moment of firing).

## Revision 3 (visual authority of the reference arena)

A reference visual implementation, `docs/reference/scaling_arena_v12.html` (named `scaling_arena_v11.html` until Revision 6), now has higher authority than this document on everything visual. This document still governs the simulation logic. Corrections:

- **Ship models and sizes:** craft are generated cuboid hulls (the reference's "Craft Generation" formulas 1 and 2), drawn at class diameters Corvette 6, Frigate 11.2, Cruiser 20.8, Battleship 38.7, Dreadnought 72 units. Firefly is a Corvette and Mole a Frigate. Map sizes and all simulation numbers in this document are unchanged.
- **Camera and view:** a perspective camera with Tactical, Engagement, Free flight and whole-map views replaces any top-down or orthographic description. Craft are shown with ring beacons and labels instead of level-of-detail markers.
- **Effects:** shields, projectiles, damage, destruction, wreckage, the lens distortion and the Reactor Bloom sequence follow the reference. The Small Cannon is drawn as the reference's small cannon and the Medium Cannon as its Heavy plasma weapon.
- Where the reference's weapon mechanics (hit chances, volleys, speeds) differ from this document, this document wins; the reference supplies only the look.

## Revision 2

**Hull damage model replaced (section 8.10 rewritten).**

- Hull Integrity is a static value. A hit never reduces it.
- Integrity now only decides the chances of the possible outcomes of a hit that gets through the shield. The larger the impact of the weapon compared with the hull's integrity, the more likely the spacecraft is lost outright; weak weapons mostly immobilize it and need follow-up hits.
- Firefly hit by a Small Cannon: 70% Damaged, 20% Reactor Bloom, 10% Destroyed. Firefly hit by a Medium Cannon: 45% Damaged, 30% Reactor Bloom, 25% Destroyed. The Mole's chances follow from the same table (8.10.4).
- Removed: the Disassembled outcome, the impact-ratio bands (1.0 / 1.25 / 1.75), Effective Impact (the ±10% randomization), Remaining Hull Integrity and Cumulative Hull Damage.
- No weapon or hull statistic had to change: the table is anchored at the two Firefly ratios that the existing statistics produce (110 / 100 = 1.10 and 240 / 100 = 2.40). Weapon Impact also drives the shield formulas of section 8.9, so changing it would have moved the shield balance as well.

**Earlier corrections now written into the text:**

- A Damaged spacecraft cannot aim or fire, and is drawn like a destroyed one (8.10.5).
- The Reactor Bloom countdown is 13.5 seconds, following the visual demo's sequence, instead of 5 seconds (8.10.5).

**Earlier corrections still only recorded in `PLAN.md`** (they are not yet written into the text below and take precedence over it):

- Where the visual demo and this document disagree on visual effects, the demo wins. This document still governs the simulation logic.
- Visibility penalties from weapon fire stack per shot: ten Small Cannon shots multiply visibility by 1.2^10, and each stack runs on its own clock (section 8.8.2 describes one penalty per weapon).

Other sections changed in revision 2: 4.2 (note on static integrity), 12 (summary table) and 13 (outstanding decisions).

# 1. Project Overview

## 1.1. Game Concept

The project is a tactical space combat simulator in which players design spacecraft fleets, configure their equipment and combat behavior, deploy their fleets onto a battlefield, and observe autonomous combat.

The game focuses on preparation, strategic decisions, fleet composition, equipment allocation, and configuration of spacecraft behavior.

Players do not directly control spacecraft during combat.

Instead, they configure their spacecraft before the match, including their equipment, tactical configurations, orders, and priorities.

Once combat begins, all spacecraft execute their predefined behavior autonomously.

The outcome of a match depends on the quality of the player's fleet construction, equipment allocation, configuration, and deployment decisions.

## 1.2. Core Gameplay Principles

- Players construct fleets consisting of up to 10 spacecraft.
- Players purchase spacecraft hulls and equipment using a limited budget.
- Each spacecraft has a limited number of equipment slots.
- Players configure spacecraft before the match.
- Players deploy their spacecraft onto the battlefield.
- Combat is fully autonomous after deployment.
- Players cannot issue direct commands during combat.
- Players can observe combat and its outcomes.
- Combat calculations are determined by simulation logic rather than visual effects.

## 1.3. Game Mode

The initial implementation supports local multiplayer and AI opponents.

The game must support matches involving multiple players using the same local machine.

Each player independently configures and deploys their fleet.

Online multiplayer is not part of the initial implementation specification.

# 2. Technology Stack

The technology stack has not yet been defined.

Placeholder — To be completed later.

The application must operate as a single-page web application and be hosted through a GitHub repository using GitHub Pages.

The architecture should support:

- Running directly through a browser.
- Static hosting.
- No mandatory backend server.
- Local execution of game simulation logic.
- Separation of simulation logic and visual representation.
- Future expansion of game mechanics and content.

# 3. Application Structure

## 3.1. Main Menu

The application must provide a main menu with the following options:

1. Launch Match.
2. Launch Demo.
3. Glossary.
4. 3D Testing Scene.

## 3.2. Coming Soon Sections

The following sections must initially open placeholder screens displaying:

Coming Soon

- Demo.
- Glossary.
- 3D Testing Scene.

These features will be implemented later.

## 3.3. Match Configuration

Selecting Launch Match redirects the player to the match configuration screen.

The player must be able to configure:

- Battlefield map.
- Opponent configuration.
- Match budget.

### Opponent Configuration

The player must be able to select between:

- Player 2.
- AI opponent.

The architecture must support multiple local players.

### Budget Configuration

Players receive a predefined number of points that determine how many spacecraft and equipment items they can purchase.

Initial budget:

1,000 points per player.

## 3.4. Fleet Lobby

After completing match configuration, players enter the fleet lobby.

The lobby allows players to:

- Purchase spacecraft hulls.
- Add equipment to spacecraft.
- Configure spacecraft.
- Configure combat orders and priorities.
- Review their fleet.
- Exit to the main menu.
- Launch the match.

Each player must have a separate fleet roster.

The maximum fleet size is 10 spacecraft per player.

## 3.5. Match Deployment

After launching the match from the lobby, the application loads the selected battlefield and enters the deployment stage.

Each player deploys their spacecraft onto the map.

Players must be able to position their spacecraft before confirming deployment.

When a player finishes deployment, they press the READY button.

### Local Multiplayer Deployment

If multiple players participate using the same machine:

1. The first player deploys their fleet.
2. The first player presses READY.
3. The next player receives the opportunity to deploy.
4. The process repeats until every player is READY.
5. The match begins automatically.

If the last unready player presses READY, combat begins.

## 3.6. Autonomous Combat

When deployment is complete, all spacecraft are loaded into the active battlefield simulation.

Spacecraft begin executing their predefined configurations and orders.

Players cannot directly control spacecraft after combat begins.

The player can observe the match and its results.

## 3.7. Menu and Game Navigation Flow

The following chart maps the menu and match progression described in this
specification. The Demo, Glossary, and 3D Testing Scene remain placeholder
screens displaying `Coming Soon`. The chart does not introduce a post-match
results screen because one is not specified elsewhere in this document.

```mermaid
flowchart TD
    MAIN["Main Menu"]

    MAIN -->|Launch Match| CONFIG["Match Configuration"]
    MAIN -->|Launch Demo| DEMO["Demo — Coming Soon"]
    MAIN -->|Glossary| GLOSSARY["Glossary — Coming Soon"]
    MAIN -->|3D Testing Scene| TEST["3D Testing Scene — Coming Soon"]

    DEMO -->|Back| MAIN
    GLOSSARY -->|Back| MAIN
    TEST -->|Back| MAIN

    CONFIG --> MAP["Select Battlefield"]
    MAP --> OPP["Configure Opponents"]
    OPP --> BUDGET["Set Match Budget"]
    BUDGET --> LOBBY["Fleet Lobby"]

    LOBBY --> HULL["Purchase Spacecraft Hulls"]
    HULL --> EQUIP["Assign Equipment"]
    EQUIP --> SETTINGS["Configure Orders, Priorities and Tactics"]
    SETTINGS --> REVIEW["Review Fleet"]
    REVIEW -->|Continue editing| HULL
    REVIEW -->|Launch Match| DEPLOY["Match Deployment"]
    LOBBY -->|Exit| MAIN

    DEPLOY --> PLACE["Current Player Positions Fleet"]
    PLACE --> READY{"Player presses READY?"}
    READY -->|No| PLACE
    READY -->|Yes, players remain| NEXT["Next Local Player Deploys"]
    NEXT --> PLACE
    READY -->|Yes, all players ready| COMBAT["Autonomous Combat"]
    COMBAT --> OBSERVE["Observe Combat and Outcome"]
```

### Navigation notes

- The Main Menu provides the four options listed in Section 3.1.
- Launch Match opens Match Configuration, where the battlefield, opponents,
  and budget are configured.
- Completing configuration leads to the Fleet Lobby.
- The Fleet Lobby supports purchasing hulls, assigning equipment,
  configuring spacecraft, reviewing the fleet, exiting to the Main Menu,
  and launching the match.
- Launching the match opens Match Deployment.
- In local multiplayer, players deploy in sequence. Each player presses
  READY before the next player deploys. Combat begins when every player is
  READY.
- Combat is autonomous. Players observe the simulation and its outcome;
  direct spacecraft commands are unavailable during combat.
- The Demo, Glossary, and 3D Testing Scene open their specified placeholder
  screens.

# 4. Fleet Construction

## 4.1. General Rules

Each player can construct a fleet containing up to 10 spacecraft.

A spacecraft consists of:

- Hull.
- Equipment.
- Configuration.

Purchasing a hull consumes budget points.

Purchasing equipment also consumes budget points.

Equipment must be assigned to an individual spacecraft.

## 4.2. Initial Hull Types

Two spacecraft hull types are available initially.

Hull Integrity is a static value. It is never reduced by hits. It only determines the chances of the outcomes described in section 8.10.

Hull Size and Reactor Size (hit location) are separate statistics: they only say how likely a hit that gets past the shield is to land on the hull or on the reactor (8.10.8). Hull Size is **not** Hull Integrity.

### Firefly

A small spacecraft hull.

| Attribute | Value |
| --- | --- |
| Equipment Slots | 2 |
| Basic Visibility | 1,000 |
| Hull Integrity | 100 |
| Hull Size (hit location) | 200 |
| Reactor Size (hit location) | 50 |
| Hull Cost | 100 |

### Mole

A slightly larger spacecraft hull, but still considered small compared to future spacecraft types.

| Attribute | Value |
| --- | --- |
| Equipment Slots | 4 |
| Basic Visibility | 1,700 |
| Hull Integrity | 180 |
| Hull Size (hit location) | 300 |
| Reactor Size (hit location) | 50 |
| Hull Cost | 200 |

# 5. Equipment System

## 5.1. Equipment Slots

Every spacecraft has a limited number of equipment slots.

Equipment occupies a predefined number of slots.

A spacecraft cannot exceed its available slot capacity.

## 5.2. Weapons

Two weapon types are available initially.

### Small Cannon

| Attribute | Value |
| --- | --- |
| Equipment Slots | 1 |
| Equipment Cost | 20 |
| Weapon Impact | 110 |
| Base Aiming Time | 8 seconds |
| Aiming Variation | ±25% |
| Preferred Effective Range | 500 |
| Maximum Effective Range | 2,000 |
| Preferred Target Visibility | 2,000 |
| Cooldown | 3 seconds |
| Visibility Increase per Shot | 20% |

### Medium Cannon

| Attribute | Value |
| --- | --- |
| Equipment Slots | 2 |
| Equipment Cost | 40 |
| Weapon Impact | 240 |
| Base Aiming Time | 12 seconds |
| Aiming Variation | ±25% |
| Preferred Effective Range | 750 |
| Maximum Effective Range | 3,000 |
| Preferred Target Visibility | 3,400 |
| Cooldown | 6 seconds |
| Visibility Increase per Shot | 40% |
| Reactor Aim Multiplier | 1.75 |

The Medium Cannon has higher destructive impact and shield penetration capability but requires higher target visibility and has a less favorable accuracy curve at longer distances.

A weapon may have an aim multiplier for a part of the target spacecraft. It enlarges the interval of that part in the hit location roll (8.10.8), so shots of that weapon are more likely to land on that part. It does not change the chance to hit the spacecraft, the shield stage or the outcome chances. The Small Cannon has no aim multiplier.

## 5.3. Shields

Two shield types are available initially.

### Small Shield

| Attribute | Value |
| --- | --- |
| Equipment Slots | 1 |
| Equipment Cost | 20 |
| Shield Strength | 110 |
| Shield Integrity | 100 |

### Medium Shield

| Attribute | Value |
| --- | --- |
| Equipment Slots | 3 |
| Equipment Cost | 60 |
| Shield Strength | 200 |
| Shield Integrity | 180 |

# 6. Economy and Pricing

## 6.1. Player Budget

Each player receives 1,000 points.

Points are used to purchase:

- Spacecraft hulls.
- Equipment.

The maximum fleet size is 10 spacecraft.

## 6.2. Pricing Objectives

The initial pricing model must satisfy the following criteria:

- 10 fully equipped Fireflies should cost 1,200 points.
- 5 fully equipped Moles should cost 1,200 points.
- Equipment should account for approximately 50% of the total cost of a fully equipped fleet.
- Players must make compromises when constructing their fleets because the starting budget is only 1,000 points.

## 6.3. Initial Pricing Model

Every slot costs 30 points, in the hull and in the equipment (Revision 11).

| Item | Cost |
| --- | --- |
| Firefly Hull | 60 |
| Mole Hull | 120 |
| Small Cannon | 30 |
| Medium Cannon | 60 |
| Small Shield | 30 |
| Medium Shield | 90 |

### Fully Equipped Firefly

A Firefly has 2 equipment slots.

Example configuration:

- 1 Small Cannon.
- 1 Small Shield.

Total:

60 + 30 + 30 = 120 points.

Ten fully equipped Fireflies using this configuration cost 1,200 points.

### Fully Equipped Mole

A Mole has 4 equipment slots.

Example configuration:

- 1 Medium Cannon (2 slots).
- 1 Small Cannon.
- 1 Small Shield.

Total:

120 + 60 + 30 + 30 = 240 points.

Five fully equipped Moles using this configuration cost 1,200 points.

Both original 1,200-point fleet targets are met and equipment is half of the cost. (The earlier Mole example, a Medium Cannon plus a Medium Shield, needs 5 slots and does not fit a Mole.)

# 7. Spacecraft Configuration

Spacecraft must be configurable before combat.

The configuration system allows players to define how their spacecraft behave during autonomous combat.

The initial configuration system uses three manually configured behavioural categories:

- Targeting.
- Movement.
- Commands.

Players configure these behaviours in the Fleet Lobby. Each craft retains its selected configuration unchanged until the end of the match. Thinking cycles determine when a craft selects new tasks; they do not change its configured behaviour.

### Targeting

Target selection options:

- **Random:** Selects a random enemy craft from the opposing fleet.
- **Closest:** Prioritizes the closest enemy craft.
- **Highest Hit Chance:** Prioritizes the enemy craft against which it currently has the highest hit chance.
- **Respond to Commands:** Prioritizes targets highlighted by allied crafts.

Targeting also has a firing criterion. This is not a separate thinking category:

- **Fire at Will:** Fires as soon as the selected target can be engaged, subject to weapon availability and combat restrictions.
- **Fire at Hit Chance X:** Fires only when the hit chance against the selected target reaches or exceeds the player-defined threshold X. If the hit chance is below X, the craft aims at the target and waits.

### Movement Behaviour

Movement behaviour options:

- **Random:** Selects a random movement destination.
- **Charge:** Moves towards the target selected by the targeting configuration, attempting to improve hit chance.
- **Take Cover:** Prioritizes an available cover position.
- **Respond to Commands:** Prioritizes movement instructions assigned by allied crafts.

### Commands

Command options:

- **None:** Never assigns commands.
- **Highlight Target:** When the craft selects a target, it highlights that enemy for allies to focus on.
- **Highlight Cover:** Assigns a cover position for allies. It selects the cover point closest to itself. If no cover points are available, it assigns a random map position closest to itself.
- **Highlight Aggression:** When an enemy craft targets this craft, it highlights that enemy as a target for allies.

### Command Authority

Every craft has an authority rank determined by its position in the Fleet Lobby roster when selected. The left-most craft has the highest authority; authority decreases from left to right. There is always one highest-authority craft.

Commands from higher-authority crafts take precedence over commands from lower-authority crafts. If the highest-authority craft has not issued an applicable command, existing applicable commands from lower-authority crafts become available. The highest-authority craft that has issued an applicable command therefore supplies the command used by crafts configured to respond to commands.

Lower-authority commands are retained as fallback commands rather than discarded when a higher-authority command becomes available. Cover assignments follow the same authority rule.

Commands persist for 3 minutes after issuance. Expired commands are no longer available.

If a craft configured to Respond to Commands has no applicable command available, it stands idle.

### Thinking Cycles

Each craft makes behavioural decisions through its own thinking cycle. The normal cycle duration is 15 seconds.

At the beginning of an available thinking cycle, the craft evaluates the battlefield and selects tasks for its configured behavioural categories:

1. Selects a target and applies its firing criterion.
2. Selects a movement task or destination.
3. Determines whether to issue a command to allies.

The craft then executes the selected tasks until its next thinking cycle. It does not continuously re-evaluate its behaviour during execution.

If a selected target becomes invalid, the craft does not immediately select a replacement. It waits until its next thinking cycle.

The behavioural configuration remains fixed for the entire match; only the tasks selected during thinking cycles are reconsidered.

# 8. Combat System

## 8.1. General Combat Principles

Combat is fully autonomous.

Once combat begins, players cannot issue direct commands.

Spacecraft execute their predefined configurations and orders.

Combat calculations are entirely logic-based.

Visual effects must represent the results of the simulation rather than determine them.

For example, if a projectile is calculated to hit its target, the visual projectile must connect with that target.

## 8.2. Weapon Targeting and Aiming

Weapons require aiming before firing.

Each weapon operates independently.

Different weapons on the same spacecraft can aim at different targets simultaneously.

### Initial Aiming

When a weapon selects a target for the first time, it requires a randomized aiming period.

Initial aiming times:

| Weapon | Base Aiming Time | Variation |
| --- | --- | --- |
| Small Cannon | 8 seconds | ±25% |
| Medium Cannon | 12 seconds | ±25% |

The actual aiming time is randomized within the specified variation.

For example, a Small Cannon with an 8-second base aiming time can require between 6 and 10 seconds.

### Consecutive Shots

Once a weapon has aimed at a target:

- Consecutive shots at that target do not require additional aiming.
- The weapon can hold fire after completing its aiming process.
- The weapon must complete its cooldown after firing.

### Changing Targets

Selecting a new target requires a new aiming process.

Each weapon maintains its own targeting and aiming state.

## 8.3. Weapon Cooldown

After firing, each weapon must complete its cooldown period before firing again.

| Weapon | Cooldown |
| --- | --- |
| Small Cannon | 3 seconds |
| Medium Cannon | 6 seconds |

There is currently no ammunition limitation.

Weapon firing frequency is determined by aiming and cooldown.

## 8.4. Weapon Effective Range

Each weapon has:

- Preferred effective range.
- Maximum effective range.

Accuracy decreases as distance increases.

Weapons may fire at targets beyond their preferred effective range, but their hit probability decreases.

The exact maximum firing restrictions will be defined during balancing.

## 8.5. Distance-Based Weapon Accuracy

Every weapon has its own preferred effective firing distance.

Let:

- D = Current distance to target.
- R = Preferred Effective Range.
- Pd = Distance-based hit probability.

The formula is:

If D is less than or equal to 0.5 × R:

Pd = 100%

If D is greater than 0.5 × R and less than or equal to 2 × R:

Pd = 100 - 60 × (D / R - 0.5)

If D is greater than 2 × R:

Pd = 10%

All values are expressed as percentages.

This formula allows every weapon to achieve 100% distance-based accuracy at sufficiently close range.

## 8.6. Visibility-Based Weapon Accuracy

Each weapon has a preferred target visibility value.

Weapons require targets to have sufficient visibility to achieve their maximum accuracy.

Initial requirements:

| Weapon | Preferred Target Visibility |
| --- | --- |
| Small Cannon | 2,000 |
| Medium Cannon | 3,400 |

Let:

- V = Current target visibility.
- Vp = Weapon's preferred target visibility.
- Pv = Visibility-based hit probability.

Formula:

Pv = 100 × MIN(1, V / Vp)

The result is expressed as a percentage.

When target visibility reaches or exceeds the weapon's preferred visibility, visibility-based accuracy reaches 100%.

## 8.7. Final Weapon Accuracy

The final probability of hitting a target is determined by taking the minimum of:

1. Distance-based hit probability.
2. Visibility-based hit probability.

Formula:

Final Hit Probability = MIN(Pd, Pv)

Where:

- Pd = Distance-based hit probability.
- Pv = Visibility-based hit probability.

A weapon cannot compensate for poor visibility with close distance, or for excessive distance with high target visibility.

All weapons can achieve 100% hit probability when both distance and visibility requirements are satisfied.

## 8.8. Visibility System

### 8.8.1. Basic Visibility

Every spacecraft hull has a Basic Visibility statistic.

| Hull | Basic Visibility |
| --- | --- |
| Firefly | 1,000 |
| Mole | 1,700 |

Basic Visibility determines the initial visibility of a spacecraft before additional visibility modifiers are applied.

### 8.8.2. Visibility Increase from Weapon Fire

Firing a weapon increases the visibility of the firing spacecraft.

Initial visibility penalties:

| Weapon | Visibility Increase | Initial Duration | Decay Duration |
| --- | --- | --- | --- |
| Small Cannon | 20% | 10 seconds | 20 seconds |
| Medium Cannon | 40% | 10 seconds | 20 seconds |

After firing:

1. The visibility penalty is immediately applied.
2. The penalty remains at full strength for 10 seconds.
3. After 10 seconds without another shot from that weapon, the penalty begins to decay.
4. The penalty gradually decreases over the following 20 seconds.
5. The penalty disappears completely after 30 seconds.

Each weapon generates a separate visibility debuff.

Debuffs stack and expire independently.

### 8.8.3. Multiplicative Visibility Stacking

Visibility penalties use multiplicative stacking.

Formula:

V = V0 × PRODUCT(1 + Di)

Where:

- V = Current visibility.
- V0 = Base visibility.
- Di = Individual active visibility debuff, expressed as a decimal.

Two simultaneous 20% debuffs produce:

1,000 × 1.2 × 1.2 = 1,440.

This represents a 44% increase in visibility.

Each active debuff multiplies the spacecraft's visibility independently.

## 8.9. Shield System

### 8.9.1. Shield Characteristics

Shields provide spacecraft with a chance to deflect incoming shots before they damage the hull.

Each shield has:

- Shield Strength.
- Shield Integrity.
- Deflection Degradation.

### 8.9.2. Initial Shield Statistics

| Attribute | Small Shield | Medium Shield |
| --- | --- | --- |
| Equipment Slots | 1 | 3 |
| Equipment Cost | 20 | 60 |
| Shield Strength | 110 | 200 |
| Shield Integrity | 100 | 180 |

Shield Strength determines how effectively a shield resists incoming weapon impact.

Shield Integrity determines how much damage the shield can absorb before becoming depleted.

### 8.9.3. Shield Deflection Probability

The initial design target is approximately 90% deflection probability when incoming weapon Impact equals Shield Strength, at a relatively safe distance.

Penetration probability is calculated using:

P = 10 + 100 × (I / S - 1) + Degradation Penalty

Where:

- I = Weapon Impact.
- S = Shield Strength.

Degradation penalties:

| Previous Successful Deflections | Penalty |
| --- | --- |
| 0 | 0 |
| 1 | 30 |
| 2 | 60 |
| 3 or more | 90 |

All values are expressed in percentage points.

### 8.9.4. Distance Influence

Shots fired at closer distances are harder to deflect.

Let:

- D = Distance between attacker and defender.
- R = Preferred Effective Range of the incoming weapon.

Distance Penalty:

Distance Penalty = 30 × MAX(0, 1 - D / (0.75 × R))

The penalty is expressed in percentage points.

At distances equal to or greater than 75% of preferred effective range, there is no distance penalty.

At point-blank range, the full 30-percentage-point penalty applies.

### 8.9.5. Final Shield Penetration Formula

Final Penetration Probability:

MIN(95, MAX(5, P) + Distance Penalty)

Where:

P = 10 + 100 × (Weapon Impact / Shield Strength - 1) + Degradation Penalty.

Final Deflection Probability:

100 - Final Penetration Probability.

### 8.9.6. Shield Penetration Examples

At preferred effective range, with no previous successful deflections:

| Weapon | Shield | Impact | Strength | Penetration |
| --- | --- | --- | --- | --- |
| Small Cannon | Small Shield | 110 | 110 | 10% |
| Small Cannon | Medium Shield | 110 | 200 | 5% |
| Medium Cannon | Small Shield | 240 | 110 | 95% |
| Medium Cannon | Medium Shield | 240 | 200 | 30% |

The Medium Cannon has a 30% chance of penetrating a Medium Shield on its first shot at preferred range.

### 8.9.7. Shield Integrity Degradation

Every projectile that reaches a shield reduces its Integrity.

For a successful deflection:

Integrity Loss = Weapon Impact × 0.25 × (Weapon Impact / Shield Strength)

For a penetrating projectile:

Integrity Loss = Weapon Impact × 0.50 × (Weapon Impact / Shield Strength)

Integrity cannot fall below zero.

Larger weapons cause more shield degradation, even when successfully deflected.

### 8.9.8. Shield Depletion

When Integrity reaches zero:

- The shield becomes depleted.
- Further shots cannot be deflected.
- Subsequent projectiles proceed to hit location (8.10.8).

A shield that loses its final Integrity points after successfully deflecting a shot still deflects that particular shot.

It becomes depleted for subsequent shots.

The shield of a Damaged spacecraft keeps working. The shield of a Disabled spacecraft is offline (8.10.5): projectiles that hit a Disabled spacecraft do not meet a shield at all and proceed directly to hit location.

### 8.9.9. Shield Regeneration

Shields can regenerate lost Integrity over time, provided the spacecraft has not received any incoming hits for a specified period.

Regeneration rules:

- Shield regeneration begins after 30 consecutive seconds without receiving a hit.
- Shield Integrity regenerates at a rate of 1 unit per second.
- Regeneration continues until the shield reaches its maximum Shield Integrity.
- Any incoming hit immediately interrupts regeneration and resets the 30-second waiting period.
- Successfully deflected projectiles also count as incoming hits and reset the waiting period.
- Penetrating projectiles reset the waiting period as well.
- A depleted shield can fully regenerate using the same rules.
- A Damaged spacecraft's shield regenerates as usual. The shield of a Disabled spacecraft is offline for good: it does not regenerate and its Integrity and deflection counter stay as they were. A destroyed spacecraft does not regenerate.

Regeneration parameters:

| Parameter | Value |
| --- | --- |
| Time Without Incoming Hits | 30 seconds |
| Regeneration Rate | 1 Integrity / second |
| Small Shield Maximum Integrity | 100 |
| Medium Shield Maximum Integrity | 180 |
| Regeneration While Under Fire | Disabled |
| Regeneration After Depletion | Enabled |

Regeneration must use the simulation clock rather than visual effects timing.

Important: Shield regeneration restores Shield Integrity only. The successful-deflection degradation counter remains unchanged, so a regenerated shield does not automatically regain its original deflection probability.

## 8.10. Hull Damage and Destruction

### 8.10.1. Hull and Weapon Statistics

| Component | Statistic | Value |
| --- | --- | --- |
| Small Cannon | Impact | 110 |
| Medium Cannon | Impact | 240 |
| Firefly Hull | Hull Integrity | 100 |
| Mole Hull | Hull Integrity | 180 |

### 8.10.2. Hull Integrity Is Static

Hull Integrity is a fixed statistic of the hull. It never decreases, whatever happens to the spacecraft. A hit does not subtract damage from it, and nothing in the game repairs it.

Hull Integrity has one purpose: it is compared with the Weapon Impact of a projectile that gets through the shield, to decide how likely each possible outcome is (8.10.4).

The condition of a spacecraft is tracked as a state (intact, Damaged, Disabled, Reactor Bloom countdown, Destroyed) and not as a number of hit points.

### 8.10.3. Impact Ratio

Impact Ratio = Weapon Impact / Hull Integrity

Both values are the nominal statistics. The ±10% Effective Impact randomization of the earlier draft no longer exists. The variation between identical hits comes from the outcome roll described in 8.10.4. The shield formulas of section 8.9 use Weapon Impact as before.

A ratio of 1 means the weapon's impact equals the hull's integrity. The higher the ratio, the more the weapon overpowers the hull.

### 8.10.4. Outcome Chances

When a projectile penetrates the shield, or the spacecraft has no working shield, it first has a **hit location** (8.10.8): the hull or the reactor. This table is used for **hull** hits only. A hit on the hull has exactly one of three outcomes: Damaged, Disabled or Destroyed. (A hit on the reactor needs no table: it always starts the Reactor Bloom, see 8.10.8.)

The chances depend only on the Impact Ratio. The higher the ratio, the more likely the spacecraft is put out of action (Disabled) or destroyed and the less likely it is merely Damaged.

Reference points:

| Impact Ratio | Damaged | Disabled | Destroyed | Source of the point |
| --- | --- | --- | --- | --- |
| 0.00 | 100% | 0% | 0% | A weapon without impact never destroys a hull |
| 1.10 | 70% | 20% | 10% | Firefly hit by a Small Cannon (110 / 100) |
| 2.40 | 45% | 30% | 25% | Firefly hit by a Medium Cannon (240 / 100) |
| 4.00 | 20% | 35% | 45% | Extension for future weapons. No current weapon and hull reach it |

Calculation:

- Between two neighbouring reference points, each chance changes in a straight line with the Impact Ratio (linear interpolation).
- Above the last reference point, the chances of the last reference point apply.
- The three chances always add up to 100%.

Chances of a hull hit for the initial hulls and weapons:

| Hull | Weapon | Impact Ratio | Damaged | Disabled | Destroyed |
| --- | --- | --- | --- | --- | --- |
| Firefly | Small Cannon | 1.100 | 70.0% | 20.0% | 10.0% |
| Firefly | Medium Cannon | 2.400 | 45.0% | 30.0% | 25.0% |
| Mole | Small Cannon | 0.611 | 83.3% | 11.1% | 5.6% |
| Mole | Medium Cannon | 1.333 | 65.5% | 21.8% | 12.7% |

The combined chances per penetrating hit (location and outcome together) are in 8.10.8.

If a weapon's Impact or a hull's Integrity is changed, the chances move along the reference points automatically.

Resolution:

- One random number between 0 (included) and 1 (excluded) is drawn for every penetrating projectile that lands on the hull of a spacecraft that is not in a Reactor Bloom countdown.
- If it is below the Damaged chance, the outcome is Damaged.
- Otherwise, if it is below the Damaged chance plus the Disabled chance, the outcome is Disabled.
- Otherwise the outcome is Destroyed.

### 8.10.5. Consequences of a Successful Hit

A spacecraft only ever gets worse: intact, then Damaged, then Disabled, then Reactor Bloom, then Destroyed. An outcome that would leave the spacecraft in the same or a better condition changes nothing.

Damaged

Characteristics:

- The spacecraft is immobilized.
- The spacecraft cannot aim or fire.
- Its shield remains operational: it deflects, wears down and regenerates as before.
- The spacecraft is not destroyed.
- Its Hull Integrity is unchanged.
- The spacecraft is drawn like a destroyed spacecraft.
- The spacecraft remains a valid enemy target.

Disabled

Characteristics:

- All systems of the spacecraft are off: engines, weapons and the shield.
- It is immobilized and cannot aim or fire.
- Its shield is offline for good: it takes no hits, does not deflect and does not regenerate (nothing repairs it). Every projectile that hits a Disabled spacecraft reaches its hit location.
- The spacecraft is not destroyed. Its Hull Integrity is unchanged.
- The spacecraft is drawn like a destroyed spacecraft.
- The spacecraft remains a valid enemy target.

Destroyed

Characteristics:

- The spacecraft is immediately destroyed.
- The spacecraft explodes.
- The explosion has a small and a large danger zone (8.10.9).
- An explosion and fire visual effect is generated.
- The spacecraft is considered destroyed by the simulation.

Reactor Bloom

Characteristics:

- The spacecraft suffers a critical reactor-related event. It is caused only by a hit on the reactor, with 100% probability (8.10.8).
- The spacecraft enters a delayed destruction state.
- A reactor explosion occurs after a predefined period. Nothing can prevent or delay it, except that the small danger zone of another Reactor Bloom explosion removes the spacecraft first, if the reactor has not consumed it yet (8.10.9).
- The explosion has a small and a large danger zone (8.10.9).
- The spacecraft keeps all its systems for the **active time** (8 s): it can move, it can still fire, and its shield stays operational.
- When the active time ends the reactor **consumes** the spacecraft (Revision 8): it is eliminated at that moment. It becomes Destroyed (everything off, it stops, forgets its destination, targets and aims, is no valid target), without an explosion of its own. What is left is a ball of energy that does nothing in the game until it explodes when the countdown ends (the Reactor Bloom explosion, 8.10.9, centred where the craft stopped).
- A spacecraft that was already Damaged or Disabled when the reactor was hit keeps the systems it had: they stay off. The bloom does not repair or restore anything, so such a spacecraft burns immobile and unarmed (and, if it was Disabled, without a shield) until the reactor consumes it.

Reactor Bloom parameters:

| Parameter | Value |
| --- | --- |
| Time Until Explosion | 30 seconds |
| Active Time (until the spacecraft is consumed and eliminated) | 15 seconds |

The Time Until Explosion follows the sequence of the visual demo (8 seconds of bloom, 4 seconds of consumption and 1.5 seconds of charge). The earlier draft used 5 seconds. The active time is the demo's 8 seconds of bloom: the spacecraft is eliminated when the consumption begins, and the consumption and charge (5.5 s) are the ball alone.

What the explosion does to its surroundings is defined in 8.10.9.

### 8.10.6. Repeated Hits

Every projectile that penetrates the shield, or finds no working shield, first rolls its hit location (8.10.8). The rolls are independent and the chances are the same whatever the spacecraft's condition.

- A hit on the **reactor** starts the Reactor Bloom countdown of an intact, Damaged or Disabled spacecraft (a Reactor Bloom is worse than both).
- A hit on the **hull** rolls the outcome table of 8.10.4:
  - An intact spacecraft becomes Damaged or Disabled, or is Destroyed.
  - A Damaged spacecraft rolls again. If the result is Damaged, nothing changes and the shot is effectively wasted. Disabled disables it. Destroyed destroys it.
  - A Disabled spacecraft rolls again. Only Destroyed changes anything.
- A spacecraft in a Reactor Bloom countdown receives no further outcome from hits and the countdown is neither shortened nor extended. Its hit location is still rolled, for the visual effects only. Once it has been consumed (8 s after the hit) it is destroyed and hits do nothing.
- A Damaged or Disabled spacecraft is not more vulnerable than an intact one at the hull stage. A Disabled spacecraft is more exposed overall, because its shield is offline and every hit reaches its hit location.

This means that a weapon that is weak against a hull usually leaves it Damaged and needs several hits before a final blow lands. A strong weapon is likely to finish the spacecraft with a single hit.

Combined chances per penetrating hit on an intact spacecraft without shield (location and outcome together, 8.10.8):

| Hull | Weapon | Damaged | Disabled | Destroyed | Reactor Bloom | Lost outright (Destroyed + Bloom) | Average penetrating hits until lost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Firefly | Small Cannon | 56.00% | 16.00% | 8.00% | 20.00% | 28.00% | 3.6 |
| Firefly | Medium Cannon | 31.30% | 20.87% | 17.39% | 30.43% | 47.83% | 2.1 |
| Mole | Small Cannon | 71.43% | 9.52% | 4.76% | 14.29% | 19.05% | 5.3 |
| Mole | Medium Cannon | 50.72% | 16.87% | 9.83% | 22.58% | 32.41% | 3.1 |

A Disabled or Damaged spacecraft is out of the fight but still alive. "Lost outright" counts only spacecraft that will certainly be destroyed.

For example, a Firefly is hit by three Small Cannon shots that penetrate its shield and land on the hull. The Damaged chance is 70%, so a random number below 0.70 gives Damaged, a number from 0.70 up to below 0.90 gives Disabled, and 0.90 or more gives Destroyed.

- First hit, random number 0.42: Damaged. Hull Integrity is still 100.
- Second hit, random number 0.65: Damaged again. Nothing changes.
- Third hit, random number 0.81: Disabled. All systems, the shield included, are now off.

### 8.10.7. Enemy Knowledge of Damaged and Disabled Targets

Enemy spacecraft must not automatically know the internal state of opposing spacecraft.

Damaged and Disabled spacecraft remain valid targets.

Enemy spacecraft continue targeting these ships because they cannot reliably determine that the target has already been immobilized.

Consequently:

- Enemy spacecraft may continue aiming at Damaged and Disabled targets.
- Enemy spacecraft may continue firing at Damaged and Disabled targets.
- Additional shots may be wasted on already immobilized spacecraft.
- Spacecraft in a Reactor Bloom countdown may continue receiving incoming fire until the reactor consumes them (8 s after the hit). (During that time a spacecraft in a Reactor Bloom countdown is not immobilized: it keeps all its systems.) After that it is destroyed and is no longer a target.

This behavior is intentional.

### 8.10.8. Hit Location (Craft Composition)

A projectile that penetrates the shield, or finds no working shield, lands on one part of the spacecraft before any outcome is decided. Each spacecraft has a composition: a list of parts, the hull first. The parts of the initial hulls are the hull and the reactor.

Each part has a **size**. Every part owns an interval of a number line: the first interval starts at 0, and each following interval starts where the previous one ends. The length of an interval is the size of its part, multiplied by the weapon's **aim multiplier** for that part (1 if the weapon has none). One random roll between 0 (excluded) and the total length (included) picks the interval, and so the part that was hit. A roll exactly on the boundary between two intervals belongs to the lower part. The chance of a part is the length of its interval divided by the total length.

Properties:

- Adding a part does not change the sizes of the others. It enlarges the total length, so the chance of every earlier part shrinks by the same factor and the new part takes the difference.
- A multiplier raises the chance of one part and lowers the chances of all the others. It scales the interval, not the percentage: a part with 20% and a multiplier of 1.75 goes to 30.43%, not to 35%.
- If all multipliers are 1, the weapon does not matter for the hit location.
- The aim multiplier affects only the hit location. It does not change the chance to hit the spacecraft, the shield stage or the outcome chances.

Example 1 (hull size 200, reactor size 50). The hull owns the interval (0, 200], the reactor owns (200, 250], the total is 250: hull 80%, reactor 20%. A roll of 200 hits the hull, a roll of 200.0001 hits the reactor.

Example 2 (the same spacecraft, a weapon with an aim multiplier of 2.5 on the reactor). The reactor has an effective size of 125: the hull owns (0, 200], the reactor (200, 325], the total is 325: hull 61.54%, reactor 38.46%.

Hit location chances of the initial spacecraft:

| Spacecraft | Weapon | Hull interval | Reactor interval | Total | Hull | Reactor |
| --- | --- | --- | --- | --- | --- | --- |
| Firefly | Small Cannon (x1) | (0, 200] | (200, 250] | 250 | 80.00% | 20.00% |
| Firefly | Medium Cannon (x1.75) | (0, 200] | (200, 287.5] | 287.5 | 69.57% | 30.43% |
| Mole | Small Cannon (x1) | (0, 300] | (300, 350] | 350 | 85.71% | 14.29% |
| Mole | Medium Cannon (x1.75) | (0, 300] | (300, 387.5] | 387.5 | 77.42% | 22.58% |

Outcome by location:

- **Reactor hit:** always starts the Reactor Bloom, with a probability of 100%. No outcome roll is made, and neither the weapon's impact nor the hull's integrity plays any part: any penetrating hit that lands on the reactor starts the bloom, even from the weakest weapon. If the spacecraft is intact, Damaged or Disabled, the 13.5 second countdown starts. If it is already in a countdown, nothing changes (8.10.6).
- **Hull hit:** one outcome roll on the table of 8.10.4 (Damaged, Disabled or Destroyed), unless the spacecraft is already in a Reactor Bloom countdown.

The order of the random numbers for one arriving projectile is: shield roll (only if the shield is online and has Integrity left), hit location roll (always, also for a spacecraft in a countdown, so that the view knows where it landed), outcome roll (only for a hull hit on an intact, Damaged or Disabled spacecraft).

### 8.10.9. Danger Zones

A spacecraft explodes in one of two ways: an **ordinary explosion**, when a hull hit destroys it, or a **Reactor Bloom explosion**, when the countdown ends (the spacecraft itself was eliminated 5.5 s earlier; the explosion is that of its ball of energy, centred where it stopped). Either way the explosion has two danger zones, circles centred on the exploding spacecraft.

| Parameter | Value |
| --- | --- |
| Small zone radius, exploding Firefly | 100 units |
| Large zone radius, exploding Firefly | 250 units |
| Small zone radius, exploding Mole | 150 units |
| Large zone radius, exploding Mole | 300 units |
| Visibility Increase (large zone) | 50% |
| Visibility Debuff Duration | 15 seconds |
| Weapon Aiming Time Increase (large zone) | 25% |
| Aiming Debuff Duration | 10 seconds |

The radii depend only on the hull of the exploding spacecraft. An object is inside a zone when the distance from the centre of the explosion to the object's centre, minus the object's own radius (for a spacecraft, the radius of its model: about 2.9 for a Firefly and 5.4 for a Mole), is not larger than the zone radius: touching counts. Both zones act once, at the moment of the explosion, on spacecraft of every faction. The large zone includes the small one.

| | Ordinary explosion | Reactor Bloom explosion |
| --- | --- | --- |
| Small zone, spacecraft | Becomes Damaged | Removed from the game |
| Small zone, asteroids | No game effect (they heat up, visual only) | Removed from the game |
| Large zone, spacecraft | Debuffs | Debuffs |
| Large zone, asteroids | No game effect (they are pushed, visual only) | No game effect (they are pushed, visual only) |

**Small zone of an ordinary explosion.** Every other spacecraft in it becomes Damaged (8.10.5), with or without a shield: the shield does not protect against an explosion and loses no Integrity. No roll is made. A spacecraft only ever gets worse, so a Damaged or Disabled spacecraft does not change, and a spacecraft in a Reactor Bloom countdown stays in it with the systems it has.

**Small zone of a Reactor Bloom explosion.** Every other spacecraft in it is removed from the game at once, whatever its condition. It counts as destroyed. It has no explosion of its own, so it has no danger zones and there is no chain reaction; a countdown it was in ends without an explosion. A spacecraft that the reactor has already consumed is destroyed and is not removed again; its ball still explodes when its own countdown ends. It disintegrates visually and then disappears. Every asteroid in the zone is removed for good.

**Large zone.** Every spacecraft in it that is not destroyed gets the debuffs. The visibility increase multiplies with the other visibility modifiers (8.8.3). Aims that are already in progress have their remaining time increased by the same 25% once; aims started during the debuff duration are rolled with the increase. The debuffs of several explosions stack multiplicatively.

**Asteroid fields.** Removing asteroids does not change the logical area of an asteroid field (9.4): its visibility modifiers and its cover stay as they were.

Danger zones also act on a spacecraft that is jumping (the protection of 9.2 is against shots); a jumping spacecraft that becomes Damaged stops where it is.

# 9. Map Design and Environmental Conditions

## 9.1. General Map Characteristics

All maps represent open space environments.

The battlefield is a two-dimensional flat plane where spacecraft operate using X-Y coordinates.

Maps do not implement line-of-sight mechanics or physical visibility obstruction.

All spacecraft can theoretically detect and target other spacecraft regardless of intervening objects or environmental features, subject to their visibility statistics and weapon accuracy calculations.

The following principles apply:

- There are no line-of-sight restrictions.
- Physical objects do not block weapon targeting.
- Asteroids and debris do not block projectiles.
- Environmental conditions can modify spacecraft statistics, primarily visibility.
- Missed projectiles may visually travel above or below the battlefield plane, but this has no effect on simulation logic.

The visual representation may introduce additional depth to spacecraft, environmental objects, and projectiles, but this depth must not influence movement, targeting, collision resolution, or combat calculations.

## 9.2. Coordinate System and Movement

The battlefield uses a two-dimensional coordinate system.

Each spacecraft has an X-Y position.

Spacecraft movement is calculated using these coordinates.

There is no gameplay-related vertical movement.

The visual representation may introduce additional depth to spacecraft, environmental objects, and projectiles, but this depth must not influence movement, targeting, collision resolution, or combat calculations.

Missed projectiles can visually deviate above or below their intended targets to create more dynamic combat effects.

These deviations are purely visual and do not represent an additional movement dimension.

### Direct Movement

Direct Movement is the standard movement mode. A craft accelerates towards its direct movement speed and travels in the desired direction towards its selected destination.

While moving directly, a craft can operate normally: it can target, aim, fire, receive commands, and issue commands.

The fastest craft, the Firefly, must take 5 minutes (300 seconds) to cross the full map diagonal at maximum direct movement speed.

Let D be the battlefield diagonal:

- Firefly direct movement speed: D / 300 per second.
- Mole direct movement speed: D / 600 per second.

The Mole's direct movement speed is half the Firefly's speed.

### Jump

Jump is a long-range movement mode. A craft selects a destination point, stops, and remains idle during jump preparation. When preparation finishes, it rapidly travels towards the destination.

During both preparation and jump movement:

- The craft cannot target anything.
- The craft drops any existing target and aiming activity.
- The craft cannot aim or fire.
- Incoming enemy shots against a jumping craft are always considered huge misses.

After reaching its destination, the craft resumes normal operation. A jump can be initiated again after completion without a cooldown, provided the destination is valid and within range.

### Initial Jump Statistics

Jump range is hardcoded in this version. A future version may derive it from the craft's energy statistics.

| Statistic | Firefly | Mole |
| --- | ---: | ---: |
| Maximum jump range | 0.20D | 0.40D |
| Jump preparation time | 45 seconds | 120 seconds |
| Jump movement speed | 0.5D per second | 0.5D per second |
| Jump cooldown | None | None |

Jump movement speed is the same for both craft types. The maximum jump distance is measured as a straight-line distance between the craft's current position and its selected destination.

Total jump travel time is:

Tj = Tw + d / Vj

Where:
- Tj is total jump time.
- Tw is jump preparation time.
- d is the distance to the selected destination.
- Vj is jump movement speed.

A craft cannot jump if the destination is beyond its maximum jump range.

### Choosing a Movement Type

The movement behaviour selects a destination. The movement system then determines whether Direct Movement or Jump is the faster valid way to reach it.

Direct Movement time:

Td = d / Vd

Jump is selected when the destination is within maximum jump range and jump travel time is shorter than direct movement time. Otherwise, the craft uses Direct Movement.

With the current statistics, the approximate distance at which jumping becomes faster is:

- Firefly: 0.152D (about 15.2% of the map diagonal).
- Mole: 0.201D (about 20.1% of the map diagonal).

This makes Fireflies use Direct Movement for most short and medium journeys, while Moles retain a reason to use Direct Movement but benefit from jumping for longer journeys.

The movement task is committed for the duration of the current execution phase. The craft does not continuously reconsider its destination or movement type; it evaluates movement again during its next thinking cycle.

## 9.3. Environmental Condition Types

The initial game version contains two environmental condition types:

1. Asteroid Fields.
2. Gas Clouds.

Environmental conditions are defined as logical areas using battlefield coordinates.

Each condition occupies a predefined region of the map and applies its associated effects to spacecraft operating within that region.

Environmental effects are calculated by the simulation rather than inferred from visual object collisions.

A spacecraft receives the applicable environmental modifiers based on its current coordinates.

## 9.4. Asteroid Fields

**Implemented in step 13 (revision 10):** visibility x0.75 inside the circle; looks: heat glow, scorch, visual impulse, disintegration when a bloom removes rocks (view only). Pushing ships and the shield flash are not implemented.

Asteroid fields are areas containing clusters of small asteroid objects.

These clusters visually indicate regions where environmental modifiers are active.

Asteroid fields can provide buffs and other tactical advantages, primarily affecting spacecraft visibility.

### Asteroid Field Characteristics

- Asteroid fields are defined by logical coordinate areas.
- Asteroid objects visually represent the affected area.
- Asteroid fields can contain multiple individual objects.
- Individual asteroids can be removed for good by a Reactor Bloom explosion (8.10.9); the logical area is unaffected.
- Asteroid clusters may have different sizes and densities.
- Asteroid fields can provide visibility-related buffs.
- Asteroid fields can provide environmental cover through their visibility modifiers.
- Asteroid fields do not block projectiles.
- Asteroid fields do not obstruct targeting or detection through physical occlusion.

### Vertical Placement

Asteroids can be positioned visually above or below the battlefield plane.

Their visual height does not affect the logical X-Y area occupied by the asteroid field.

Asteroid height is purely visual and must not introduce additional gameplay dimensions.

### Spacecraft Interaction

Spacecraft travelling through asteroid fields interact with nearby asteroid objects visually.

When a spacecraft approaches or passes through an asteroid:

- The asteroid is pushed away from the spacecraft.
- The asteroid receives a visual movement impulse.
- The asteroid can continue drifting after being displaced.

If the spacecraft is equipped with a shield, contact with an asteroid must generate a visual shield flash.

The shield flash is purely visual and does not consume Shield Integrity, affect Shield Strength, or trigger combat damage calculations.

Asteroid displacement must not affect the spacecraft's movement or combat calculations.

## 9.5. Gas Clouds

**Implemented in step 13 (revision 10):** visibility x(1 - intensity x 0.5) inside the circle, stacking with other areas by multiplication; the cloud is drawn as puffs drifting with one shared wind.

Gas clouds are environmental areas that modify spacecraft visibility.

Most maps are expected to contain gas clouds covering either the entire battlefield or selected portions of it.

Gas clouds can have varying intensity.

Their intensity determines the strength of their visibility modification.

### Gas Cloud Characteristics

- Gas clouds are defined by logical coordinate areas.
- Each gas cloud has an intensity value.
- Different areas of a map can have different gas cloud intensities.
- Gas clouds modify the visibility of spacecraft operating within them.
- Gas clouds can cover the entire battlefield or only selected regions.
- Gas clouds are visually represented through environmental effects.

### Visibility Modification

Gas cloud intensity determines the visibility modifier applied to spacecraft.

The exact visibility modification formula and intensity ranges will be defined during environmental balancing.

The visibility modifier must integrate with the existing spacecraft visibility calculation and weapon accuracy formulas.

Gas clouds do not block projectiles or prevent targeting.

Their influence is limited to logical visibility modification and corresponding visual representation.

## 9.6. Environmental Effect Evaluation

**Decided in step 13 (revision 10, default #13):** the evaluation is `sim/environment.js`: the multipliers of all areas containing the craft's centre are passed to `rules.visibility` through the `visibilityMultipliers` hook of `weapons.js`; numbers are data (`rules.environment`).

Environmental effects are evaluated using spacecraft coordinates.

The simulation checks whether a spacecraft is currently located within an environmental condition area.

When a spacecraft enters or exits an affected area, the corresponding environmental modifiers must be updated.

Environmental modifiers must be applied independently of visual object positions and rendering.

The system must support multiple environmental conditions affecting the same spacecraft simultaneously.

The exact stacking rules for environmental visibility modifiers will be defined during environmental balancing.

## 9.7. Background and Visual Environment

All maps use a completely black space background.

The background must be plain black.

There must be:

- No visible stars.
- No planets.
- No distant celestial objects.
- No background nebulae.
- No decorative space scenery.

The visual environment is intentionally minimal.

The primary visual elements are:

- Spacecraft.
- Projectiles.
- Explosions.
- Asteroid fields.
- Gas clouds.
- Combat-related visual effects.

The absence of background scenery ensures that spacecraft and combat effects remain the primary focus of the battlefield.

## 9.8. Simulation and Visual Separation

Map geometry, environmental effects, and visual representations must remain logically separated.

The simulation uses coordinate-defined areas and numerical modifiers to determine environmental effects.

Visual objects only represent these areas and interactions.

For example:

- An asteroid field applies its visibility modifiers through its logical area definition, not through individual asteroid collisions.
- A gas cloud modifies visibility through its coordinate-defined intensity, not through visual particle density.
- An asteroid being pushed by a spacecraft does not modify the asteroid field's logical area.
- A shield flash caused by asteroid contact does not represent actual shield damage.
- Projectile trajectories and combat outcomes remain governed by the combat simulation rather than physical visual collisions.

Visual effects must never independently determine environmental or combat outcomes.

# 10\. User Interface Specifications

Placeholder — To be completed later.

The exact user interface specifications have not yet been defined.

# 11\. Future Development

The following areas are intentionally left for future specification:

- Additional spacecraft hull types.
- Additional weapons.
- Additional shield types.
- Detailed spacecraft behavior configurations.
- Exact combat orders and priorities.
- AI behavior.
- Additional environmental conditions.
- Map-specific balancing.
- Economy balancing.
- Detailed visual effects.
- Demo implementation.
- Glossary implementation.
- 3D testing scene implementation.

# 12\. Initial Balancing Parameters Summary

| Parameter | Initial Value |
| --- | --- |
| Player Budget | 1,000 |
| Maximum Fleet Size | 10 |
| Firefly Equipment Slots | 2 |
| Mole Equipment Slots | 4 |
| Firefly Basic Visibility | 1,000 |
| Mole Basic Visibility | 1,700 |
| Firefly Hull Integrity | 100 |
| Mole Hull Integrity | 180 |
| Small Cannon Impact | 110 |
| Medium Cannon Impact | 240 |
| Hull Integrity | Static, never reduced by hits |
| Firefly Hull Size (hit location) | 200 |
| Mole Hull Size (hit location) | 300 |
| Reactor Size (hit location, both hulls) | 50 |
| Medium Cannon Reactor Aim Multiplier | 1.75 |
| Reactor hit | Reactor Bloom, 100% |
| Hull hit, Firefly vs Small Cannon: Damaged / Disabled / Destroyed | 70% / 20% / 10% |
| Hull hit, Firefly vs Medium Cannon: Damaged / Disabled / Destroyed | 45% / 30% / 25% |
| Hull hit, Mole vs Small Cannon: Damaged / Disabled / Destroyed | 83.3% / 11.1% / 5.6% |
| Hull hit, Mole vs Medium Cannon: Damaged / Disabled / Destroyed | 65.5% / 21.8% / 12.7% |
| Reactor Bloom Countdown (hit to explosion) | 30 seconds |
| Reactor Bloom Active Time (hit to elimination) | 15 seconds |
| Firefly Danger Zone Radius: small / large | 100 / 250 |
| Mole Danger Zone Radius: small / large | 150 / 300 |
| Small Shield Strength | 110 |
| Medium Shield Strength | 200 |
| Small Shield Integrity | 100 |
| Medium Shield Integrity | 180 |
| Shield Regeneration Delay | 30 seconds |
| Shield Regeneration Rate | 1 unit/second |
| Small Cannon Cooldown | 3 seconds |
| Medium Cannon Cooldown | 6 seconds |
| Small Cannon Visibility Increase | 20% |
| Medium Cannon Visibility Increase | 40% |
| Small Cannon Preferred Visibility | 2,000 |
| Medium Cannon Preferred Visibility | 3,400 |
| Firefly Direct Movement Full-Map Crossing Time | 300 seconds |
| Mole Direct Movement Full-Map Crossing Time | 600 seconds |
| Firefly Maximum Jump Range | 0.20 × map diagonal |
| Mole Maximum Jump Range | 0.40 × map diagonal |
| Firefly Jump Preparation Time | 45 seconds |
| Mole Jump Preparation Time | 120 seconds |
| Jump Movement Speed | 0.5 × map diagonal per second |
| Thinking Cycle Duration | 15 seconds |
| Command Persistence | 3 minutes |

# 13\. Outstanding Design Decisions

The following items require further definition before the initial game implementation is considered fully specified.

1. Final economy balancing to satisfy the 1,200-point fully equipped fleet targets.
2. Exact weapon maximum firing range behavior.
3. Exact gas cloud visibility modification formula.
4. Exact asteroid field visibility modifiers.
5. Environmental visibility modifier stacking.
6. Additional spacecraft configurations and orders.
7. Exact AI behavior.
8. Additional map definitions.
9. Final user interface specifications.
10. Detailed visual effects specifications.
11. Hull outcome chances above an Impact Ratio of 2.40. The 4.00 reference point in 8.10.4 is a placeholder for future weapons.
12. Whether a Damaged spacecraft should be more or less vulnerable than an intact one. At present they are identical at the hull stage.
13. Lethality: with the hit location model a Small Cannon needs about 5.3 penetrating hits to certainly lose a Mole and a Medium Cannon about 2.1 against a Firefly (8.10.6). Whether the hull sizes (200 / 300), the reactor size (50) and the Medium Cannon multiplier (1.75) should be retuned is left to the balancing runner.
14. Whether a spacecraft in a Reactor Bloom countdown can be destroyed early by a hull hit instead of waiting for the reactor to consume it. At present it cannot.
15. Whether enemy spacecraft should react to a visible bloom or to a hit on the reactor. They know nothing about Damaged or Disabled (8.10.7).
16. Whether Damaged and Disabled spacecraft should look different. At present both are drawn like destroyed spacecraft.

End of document.
