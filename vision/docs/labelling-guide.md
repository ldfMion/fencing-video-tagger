# Footwork labelling guide

**Status: draft. Please correct the definitions in the "Where to draw the line" section.**

This guide is for labelling footwork in foil broadcasts. Human and agent labellers follow the same rules, so their labels can be compared.

## What a label is

A label is one movement by one fencer, with a **start** and an **end** time.

- Label each fencer on their own lane: L is the fencer on the left of the screen, R is the one on the right.
- Each fencer is described in their own direction. **Forward** always means towards the opponent.
- Times when a fencer is not moving get no label.
- Times when you can't see a fencer's feet get no label either. Add a note instead.
- Set confidence to `low` when you are unsure whether a movement happened at all, or which class it is.

## Classes

| Key | Class | What you see |
|---|---|---|
| `a` | **advance** | The front foot steps forward, then the back foot follows. The stance ends about as wide as it started. |
| `r` | **retreat** | The back foot steps back, then the front foot follows. |
| `h` | **half advance** | The front foot moves forward but the back foot does not follow. Either the front foot comes back, or the stance stays wider and the fencer stops. |
| `j` | **half retreat** | The back foot moves back but the front foot does not follow. |
| `l` | **lunge** | The back leg drives and the front foot reaches far forward. The back foot stays planted, and the stance ends much wider than en garde (usually 1.5–2× as wide). |
| `w` | **recovery forward** | After a lunge, the back foot is brought forward to close the stance. The fencer ends further forward than where the lunge started. |
| `s` | **recovery backward** | After a lunge, the front foot pushes back to en garde. |
| `f` | **flèche** | The back foot crosses in front of the front foot while running forward. |
| `b` | **balestra** | A short forward jump: both feet leave the floor and land together, often right before a lunge. |
| `x` | **arm extension** | The weapon arm straightens towards the opponent. Label it on the same lane as that fencer's footwork. It may overlap footwork. |

## Start and end

- **Start:** the first frame where the first foot to move visibly leaves the floor or slides.
- **End:** the frame where the last foot to move lands and stops.
  - For a lunge, that is when the front foot lands.
  - For a recovery, it is when the stance is back to en garde width.
  - For a flèche, it is when the fencer stops running or the lamp lights.
- **Arm extension:** starts when the elbow starts to open, and ends when the arm is straight. Do not include the time the arm stays straight.
- **Precision:** within about 0.1 s is good enough. Do not spend time chasing single frames.

## Where to draw the line (please check these)

1. **Two quick steps or one?** Each time the back foot lands, one step is complete. Two front-foot pushes with two back-foot landings make two advances, even when they flow together.
2. **Long advance or lunge?**
   - It is an **advance** if the back foot catches up within about 0.2 s of the front foot landing.
   - It is a **lunge** if the back foot stays planted and the wide stance is held. This holds even if a recovery follows quickly.
3. **Step-lunge (advance-lunge):** label it as an advance followed by a lunge. The lunge starts when the front foot leaves the floor again.
4. **Half step or full step?** It is a half step only when the second foot clearly does not follow. If the second foot follows late, it is still a full step.
5. **Lunge without a visible recovery** (the lamp lights, the referee halts, or there is a corps-à-corps): label the lunge only.
6. **Retreat that starts from a lunge** (pushing back from the lunge): label it **recovery backward**, not retreat. Any further steps back are retreats.
7. **Small adjustments** (shuffles under ~10 cm, or weight shifts without a foot moving): no label.
8. **Balestra or quick advance?** It is a balestra only if both feet are in the air at the same time. If you cannot tell, label it advance with `low` confidence.

## What not to label

- Walking back to the en-garde lines after a halt.
- Anything before "allez".
- Anything after the referee's halt.

The labelling page shows only fencing time, but some windows include a second either side.

## Using the labelling page

Start the page with `uv run fencing-vision label TASK.json --labeller NAME`, then open the address it prints.

| Key | Action |
|---|---|
| `space` | play or pause |
| `,` `.` | one frame back or forward |
| `←` `→` | 0.5 s back or forward |
| `1` `2` `3` | speed ¼, ½, 1× |
| `q` / `p` | lane L / lane R |
| `[` `]` | mark start / end at the current time |
| class key | save the marked segment on the active lane |
| click a segment | select it; drag its edges to adjust |
| `c` | cycle the selected segment's confidence |
| `Delete` | remove the selected segment |
| `k` | show or hide skeletons |
| `n` / `m` | previous / next window (marks the window done) |

Labels save automatically to `data/labels/`.
