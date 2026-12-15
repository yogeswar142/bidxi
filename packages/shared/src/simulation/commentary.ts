import { SeededRng } from './rng';
import {
  BattingTactic,
  BowlingPlacement,
  CommentaryEventKind,
  CommentaryTemplateVars,
  OverSummary,
} from './types';

export interface CommentaryTemplate {
  id: string;
  text: (v: CommentaryTemplateVars) => string;
  /** Optional context preferences to boost natural match commentary */
  tactics?: ReadonlyArray<BattingTactic>;
  placements?: ReadonlyArray<BowlingPlacement>;
  phases?: ReadonlyArray<'POWERPLAY' | 'MIDDLE' | 'DEATH'>;
}

const pText = (placement: BowlingPlacement): string =>
  placement === 'Attacking' ? 'ring field' : placement === 'Defending' ? 'deep boundary riders' : 'balanced spread';

const CATALOG: Record<CommentaryEventKind, ReadonlyArray<CommentaryTemplate>> = {
  DOT: [
    { id: 'DOT_01', text: (v) => `${v.bowler} nails a good length on off; ${v.batter} dead-bats it straight back down the track.` },
    { id: 'DOT_02', text: (v) => `Sharp inward movement off the deck — ${v.batter} gets behind the line and defends cleanly.`, tactics: ['Defend'] },
    { id: 'DOT_03', text: (v) => `Tight line into the pads; ${v.batter} works it straight to square leg inside the ${pText(v.placement)}.`, placements: ['Attacking', 'Balanced'] },
    { id: 'DOT_04', text: (v) => `${v.batter} looks to pierce the ${pText(v.placement)} with a ${v.tactic.toLowerCase()}, only to find mid-off on the circle.`, tactics: ['Drive'] },
    { id: 'DOT_05', text: (v) => `Heavy swing and miss! ${v.batter} went hard with the ${v.tactic.toLowerCase()} and ${v.bowler} wins that battle hands down.`, tactics: ['Slog', 'Loft'] },
    { id: 'DOT_06', text: (v) => `Slower cutter grips the ${v.pitch.toLowerCase().replace('_', ' ')} surface; ${v.batter} checks the stroke for no run.` },
    { id: 'DOT_07', text: (v) => `Crisp punch off the back foot, but straight into cover's palms. Dot ball.` , tactics: ['Drive'] },
    { id: 'DOT_08', text: (v) => `Pinpoint yorker right on the popping crease! ${v.batter} jams the bat down just in time.`, phases: ['DEATH'] },
    { id: 'DOT_09', text: (v) => `Beat on the outside edge! ${v.bowler} shapes it away late past ${v.batter}'s groping blade.` },
    { id: 'DOT_10', text: (v) => `${v.batter} shoulders arms safely outside off as ${v.bowler} probes the fourth-stump channel.`, tactics: ['Defend'] },
    { id: 'DOT_11', text: (v) => `Cramped for room on a back-of-a-length delivery; ${v.batter} can only chop it toward point.` },
    { id: 'DOT_12', text: (v) => `Quick sliding stop at short cover cuts off what looked a certain boundary! No run taken.` },
    { id: 'DOT_13', text: (v) => `Subtle change of pace fools ${v.batter} mid-swing; tapped gently to the bowler's left.` },
    { id: 'DOT_14', text: (v) => `Respectful defence from ${v.batter} right onto the middle of the willow — keeping the pressure bowler honest.`, tactics: ['Defend'] },
    { id: 'DOT_15', text: (v) => `Zip off the seam! ${v.batter} withdraws the bat late as the ball whistles past the off peg.`, phases: ['POWERPLAY'] },
    { id: 'DOT_16', text: (v) => `Wide outside off stump, inside the tramline; ${v.batter} reaches out and slashes thin air.`, tactics: ['Slog'] },
  ],

  ONE: [
    { id: 'ONE_01', text: (v) => `Soft hands into the leg-side pocket — ${v.batter} calls early and dashes through for a single.` },
    { id: 'ONE_02', text: (v) => `Pushed crisply past extra cover to the sweeper on the fence for one.` , tactics: ['Drive'], placements: ['Defending', 'Balanced'] },
    { id: 'ONE_03', text: (v) => `${v.batter} opens the bat face late and glides it down to deep third for a calm single.` },
    { id: 'ONE_04', text: (v) => `Drilled cleanly down the ground to long-on; the ${pText(v.placement)} keeps it to a solitary run.`, placements: ['Defending'] },
    { id: 'ONE_05', text: (v) => `Thick inside edge rolls toward fine leg — ${v.batter} jogs across to rotate strike.`, tactics: ['Slog', 'Loft'] },
    { id: 'ONE_06', text: (v) => `Worked off the hips toward deep square leg; smart cricket from ${v.batter} to turn over the strike.` },
    { id: 'ONE_07', text: (v) => `${v.bowler} drops slightly short and ${v.batter} pulls it firmly along the carpet to deep mid-wicket for one.` },
    { id: 'ONE_08', text: (v) => `Neat wristwork against the spin turns a tidy delivery into a comfortable single to long-off.` },
    { id: 'ONE_09', text: (v) => `Bunted straight down the pitch; quick pick-up from mid-on prevents a second run.` },
    { id: 'ONE_10', text: (v) => `Tapped right beside the pitch with ${v.nonStriker} already halfway down — crisp call for a quick single!`, tactics: ['Defend'] },
    { id: 'ONE_11', text: (v) => `Mistimed ${v.tactic.toLowerCase()} loops safely short of deep extra cover — they settle for one.`, tactics: ['Loft', 'Slog'] },
    { id: 'ONE_12', text: (v) => `Angled into the stumps and clipped off the pads to deep backward square for a quiet run.` },
    { id: 'ONE_13', text: (v) => `Full toss dug out cleanly into the vacant mid-wicket region; easy single taken.`, phases: ['DEATH'] },
    { id: 'ONE_14', text: (v) => `Back-foot punch to deep cover point keeps the scoreboard ticking smoothly.` , tactics: ['Drive'] },
    { id: 'ONE_15', text: (v) => `Edge runs softly past a diving slip fielder down to third man for a fortunate single.`, placements: ['Attacking'] },
    { id: 'ONE_16', text: (v) => `${v.batter} gets inside the line and flicks to deep fine leg — strike cleanly rotated.` },
  ],

  TWO: [
    { id: 'TWO_01', text: (v) => `Placed delicately into the wide gap at deep mid-wicket! Hard running nets a quick brace.` },
    { id: 'TWO_02', text: (v) => `${v.batter} threads the ${pText(v.placement)} with a timed ${v.tactic.toLowerCase()} and pushes back hard for two.`, tactics: ['Drive'] },
    { id: 'TWO_03', text: (v) => `Whipped smoothly past short fine leg — the sweeper comes around to limit it to a couple.` },
    { id: 'TWO_04', text: (v) => `Sliced over backward point and dropping short of deep third; good hustle by ${v.batter} for two.`, tactics: ['Loft'] },
    { id: 'TWO_05', text: (v) => `Punched sweetly between extra cover and mid-off; long chase across the turf yields two runs.`, tactics: ['Drive'], placements: ['Attacking', 'Balanced'] },
    { id: 'TWO_06', text: (v) => `${v.batter} nudges it into open cow corner and sprints aggressively back for the second!` },
    { id: 'TWO_07', text: (v) => `Cut square behind point; a sliding save near the rope cuts off four, two taken.` },
    { id: 'TWO_08', text: (v) => `Heaved wide of long-on off a thick bottom hand — safe bounce earns them a hard-run two.`, tactics: ['Slog'] },
    { id: 'TWO_09', text: (v) => `${v.bowler} strays onto leg stump and ${v.batter} glances it finely for a comfortable pair.` },
    { id: 'TWO_10', text: (v) => `Clever drop-and-run behind square forces a fumble from the keeper; they steal a sharp two!` },
    { id: 'TWO_11', text: (v) => `Lofted just clear of the infield ring toward wide long-off — two runs added to the total.`, tactics: ['Loft'] },
    { id: 'TWO_12', text: (v) => `Driven past a diving bowler! Long-off runs across cleanly to save two.` },
    { id: 'TWO_13', text: (v) => `Full outside off, squeezed past point into deep space — crisp running turns one into two.` },
    { id: 'TWO_14', text: (v) => `Worked with soft wrists through square leg; ${v.nonStriker} responds instantly to complete two.` },
    { id: 'TWO_15', text: (v) => `Stepping down the track, ${v.batter} whips it into the deep pocket for a hustled brace.` },
  ],

  THREE: [
    { id: 'THREE_01', text: (v) => `Creamed past extra cover! Deep fielders sprint in tandem and pull it back centimeters inside the cushion for three.` },
    { id: 'THREE_02', text: (v) => `Classic check-drive straight past the umpire — long outfield chase yields three relentless runs.` },
    { id: 'THREE_03', text: (v) => `Tucked behind square off the hip; the deep fielder sprints 40 yards to stop the fourth at the last stride.` },
    { id: 'THREE_04', text: (v) => `Late-cut sliced past backward point! It slows up on the thick outfield grass — they cruise back for three.` },
    { id: 'THREE_05', text: (v) => `High inside-out loft lands safely wide of deep cover; ${v.batter} and ${v.nonStriker} run three hard ones.` },
    { id: 'THREE_06', text: (v) => `Glorious straight-bat push past mid-on forces a marathon chase — three all-run!` },
    { id: 'THREE_07', text: (v) => `Short ball pulled backward of square into a massive gap; tremendous fitness to steal the third.` },
    { id: 'THREE_08', text: (v) => `Swept fine past the diving keeper; deep fine leg slides desperately to save one run.` },
    { id: 'THREE_09', text: (v) => `Thick outside edge splits slip and gully and slows down before third man — three runs.` },
    { id: 'THREE_10', text: (v) => `Spanked cleanly past cover point by ${v.batter}; outfield friction holds it up inches short of the rope.` },
    { id: 'THREE_11', text: (v) => `Glanced off the pads deep toward fine leg — crisp calling from ${v.batter} collects three.` },
    { id: 'THREE_12', text: (v) => `Skied high into open deep mid-wicket space, bouncing safely away from two converging fielders for three!` },
    { id: 'THREE_13', text: (v) => `Driven firmly between mid-off and cover; athletic boundary slide turns four into three.` },
    { id: 'THREE_14', text: (v) => `Back-foot force beats the inner ring cleanly — three lung-bursting runs added.` },
    { id: 'THREE_15', text: (v) => `Flicked effortlessly off the toes past deep square; great hustle earns all three.` },
  ],

  FOUR: [
    { id: 'FOUR_01', text: (v) => `SHOT! ${v.batter} leans into a glorious cover drive through the ${pText(v.placement)} — races to the fence for four!`, tactics: ['Drive'] },
    { id: 'FOUR_02', text: (v) => `Pierced the gap to perfection! ${v.bowler} pitched it up and ${v.batter} threaded mid-off and cover for four.` , tactics: ['Drive'], placements: ['Attacking'] },
    { id: 'FOUR_03', text: (v) => `CRACK! Short and wide, and ${v.batter} rocks back to carve it fiercely past point for four!` },
    { id: 'FOUR_04', text: (v) => `Up and over the infield ring! Clean ${v.tactic.toLowerCase()} bounces once before crashing into the boundary cushion.`, tactics: ['Loft', 'Slog'] },
    { id: 'FOUR_05', text: (v) => `Wristy perfection! Clip off the pads beats short fine leg with ease — four runs.` },
    { id: 'FOUR_06', text: (v) => `Bullet straight back past ${v.bowler}! No fielder moved a muscle as it rocketed down the ground for four.` },
    { id: 'FOUR_07', text: (v) => `Slapped over wide mid-on! That split the boundary riders on the ${pText(v.placement)} like a laser.`, tactics: ['Loft', 'Slog'] },
    { id: 'FOUR_08', text: (v) => `Late dab off the open face! Fine edge runs wide of the keeper and sprints to third man for four.` },
    { id: 'FOUR_09', text: (v) => `Down the track comes ${v.batter}, hammering it inside-out over extra cover — scorching one-bounce four!` , tactics: ['Loft', 'Drive'] },
    { id: 'FOUR_10', text: (v) => `Full toss dispatched ruthlessly through mid-wicket! ${v.batter} gets full value for four.` , phases: ['DEATH'] },
    { id: 'FOUR_11', text: (v) => `Pull shot nailed in front of square! Hit too flat and hard for deep square leg to intercept.` },
    { id: 'FOUR_12', text: (v) => `Slog-sweep connected cleanly off a full length — crashes into the mid-wicket boards for four!` , tactics: ['Slog'] },
    { id: 'FOUR_13', text: (v) => `Thick edge flies past first slip at head height and skids over the rope for four!`, placements: ['Attacking'] },
    { id: 'FOUR_14', text: (v) => `Whipped away off a low yorker — incredible bottom-hand power beats deep square leg for four!`, phases: ['DEATH'] },
    { id: 'FOUR_15', text: (v) => `Back-foot punch threaded past the inner ring in the powerplay — scorching boundary!`, phases: ['POWERPLAY'] },
    { id: 'FOUR_16', text: (v) => `Reverse-sweep executed to pinpoint geometry behind point — four more to ${v.batter}!` },
  ],

  SIX: [
    { id: 'SIX_01', text: (v) => `MASSIVE! ${v.batter} picks the length early and launches ${v.bowler} ten rows back over deep mid-wicket for SIX!`, tactics: ['Slog', 'Loft'] },
    { id: 'SIX_02', text: (v) => `INTO THE STANDS! Full in the arc and ${v.batter} tonks it straight down the ground over long-on — maximum!` },
    { id: 'SIX_03', text: (v) => `Clean swing of the arc! ${v.batter} climbs into the ${v.tactic.toLowerCase()} and deposits it cleanly over wide long-off for SIX!`, tactics: ['Loft', 'Slog'] },
    { id: 'SIX_04', text: (v) => `WHAT A STRIKE! ${v.batter} stays deep in the crease and hammers the slot ball into the upper deck!` , tactics: ['Slog'] },
    { id: 'SIX_05', text: (v) => `Dances down the pitch and goes inside-out cleanly over extra cover — effortless SIX!` , tactics: ['Loft'] },
    { id: 'SIX_06', text: (v) => `Swung smoothly off the pads! High over deep fine leg and sailing miles into the night sky!` },
    { id: 'SIX_07', text: (v) => `Short ball punished mercilessly! Swivel pull from ${v.batter} clears backward square leg by twenty yards!` },
    { id: 'SIX_08', text: (v) => `Down on one knee — a thunderous slog-sweep sails way back over cow corner for SIX!`, tactics: ['Slog'] },
    { id: 'SIX_09', text: (v) => `Top edge? Doesn't matter! Caught the pace and carried cleanly over third man's head for six!` },
    { id: 'SIX_10', text: (v) => `Missed the yorker by inches and ${v.batter} gets cleanly underneath it — towering six over straight sightscreen!`, phases: ['DEATH'] },
    { id: 'SIX_11', text: (v) => `Pick-up shot with pure timing! Barely a swing of the arms and it soars over deep square leg for SIX!` },
    { id: 'SIX_12', text: (v) => `Straight down the barrel! ${v.batter} clears the front leg and clobbers ${v.bowler} high over long-on!`, tactics: ['Slog'] },
    { id: 'SIX_13', text: (v) => `Flat and ferocious! Launched over wide long-on, beating the boundary rider comfortably — six runs!`, placements: ['Defending'] },
    { id: 'SIX_14', text: (v) => `Gorgeous check-loft right over cover! Held the pose as the ball sailed smoothly over the rope.`, tactics: ['Loft', 'Drive'] },
    { id: 'SIX_15', text: (v) => `Explosive powerplay ambush! ${v.batter} charges and lifts ${v.bowler} cleanly into the second tier for SIX!`, phases: ['POWERPLAY'] },
    { id: 'SIX_16', text: (v) => `Scoop over the keeper's shoulder! Sheer audacity sends the slower ball flying over fine leg for SIX!` },
  ],

  WICKET_BOWLED: [
    { id: 'BOWL_01', text: (v) => `CLEAN HIM UP! ${v.bowler} arrows through the gate and sends middle stump cartwheeling! ${v.batter} is bowled!` },
    { id: 'BOWL_02', text: (v) => `TIMBER! Wild heave across the line by ${v.batter} and ${v.bowler} shatters the off stump!`, tactics: ['Slog', 'Loft'] },
    { id: 'BOWL_03', text: (v) => `UNPLAYABLE YORKER! Sneaks underneath ${v.batter}'s hurried bat at the death and flattens leg stump!`, phases: ['DEATH'] },
    { id: 'BOWL_04', text: (v) => `Jagged movement off the seam beats ${v.batter} all ends up — off bail is sent flying!` },
    { id: 'BOWL_05', text: (v) => `Drifted in, gripped, and spun past the outside edge! ${v.bowler} clips the top of off stump cleanly.` },
    { id: 'BOWL_06', text: (v) => `Dragged on! ${v.batter} tried to cut too close to the body and chopped the inside edge straight onto the stumps!` },
    { id: 'BOWL_07', text: (v) => `Through the defence! Steep nip-backer curves past the front pad and clatters into middle and leg.` },
    { id: 'BOWL_08', text: (v) => `Clever slower off-cutter deceives ${v.batter} completely — bat comes down early, ball hits timber!` },
    { id: 'BOWL_09', text: (v) => `Skids on low with arm-ball precision! ${v.batter} plays back to the wrong line and loses middle pole.` },
    { id: 'BOWL_10', text: (v) => `Swung right across a swinging full ball — ${v.bowler} breaks the castle wide open!` },
    { id: 'BOWL_11', text: (v) => `Reverse swing sneaks past the toe-end! Off stump goes tumbling toward the keeper!` },
    { id: 'BOWL_12', text: (v) => `Left a hint of daylight between bat and pad and ${v.bowler} threaded the needle straight into timber!` },
    { id: 'BOWL_13', text: (v) => `Missed a full straight slog completely! ${v.batter} walks back with the zing bails flashing bright.`, tactics: ['Slog'] },
    { id: 'BOWL_14', text: (v) => `Sharp bounce and turn beats the ${v.tactic.toLowerCase()} cleanly — brushed the thigh and rattled off stump.` },
    { id: 'BOWL_15', text: (v) => `What a delivery from ${v.bowler}! Pitched on leg, straightened ruthlessly, and clipped the bails!` },
  ],

  WICKET_CAUGHT: [
    { id: 'CAUGHT_01', text: (v) => `IN THE AIR... TAKEN! ${v.batter} mistimes the ${v.tactic.toLowerCase()} straight down deep mid-wicket's throat!`, tactics: ['Slog', 'Loft'] },
    { id: 'CAUGHT_02', text: (v) => `EDGED AND GONE! Thin nick flies off the outside edge and the keeper snaffles a sharp reflex catch!` },
    { id: 'CAUGHT_03', text: (v) => `CAUGHT AT DEEP COVER! Placed perfectly for the ${pText(v.placement)} — ${v.batter} picks out the boundary rider cleanly.`, placements: ['Defending'] },
    { id: 'CAUGHT_04', text: (v) => `TOOK THE BAIT! Aggressive ${v.tactic.toLowerCase()} slices straight to extra cover inside the ring!`, placements: ['Attacking'] },
    { id: 'CAUGHT_05', text: (v) => `HIGH IN THE FLOODLIGHTS... SAFE HANDS! Long-on judges the swirling catch cleanly inches from the rope!` },
    { id: 'CAUGHT_06', text: (v) => `Slower ball sticks in the surface — ${v.batter} chips a tame leading edge back to ${v.bowler} for a caught-and-bowled!` },
    { id: 'CAUGHT_07', text: (v) => `FLYING SLIP CATCH! ${v.bowler} finds extra bounce and ${v.batter} pushes hard straight to first slip!`, placements: ['Attacking'] },
    { id: 'CAUGHT_08', text: (v) => `Slogged flat and hard, never got the elevation! Deep square leg clings onto a stinging chest-high grab.`, tactics: ['Slog'] },
    { id: 'CAUGHT_09', text: (v) => `CHECK-LOFT STRAIGHT TO LONG-OFF! Needed five more yards — instead, ${v.batter} trudges off!`, tactics: ['Loft'] },
    { id: 'CAUGHT_10', text: (v) => `Deceived in flight! ${v.batter} reaches out and spoons a simple catch to short extra cover.` },
    { id: 'CAUGHT_11', text: (v) => `Hook shot top-edged miles high! Fine leg settles calmly under it and makes zero mistake.` },
    { id: 'CAUGHT_12', text: (v) => `Cut hard straight into backward point's midriff! Sharp sting hold dismisses ${v.batter}!` },
    { id: 'CAUGHT_13', text: (v) => `Toe-end of the bat! ${v.batter} tried to clear long-off against the wind and finds the fielder's cupped hands.` },
    { id: 'CAUGHT_14', text: (v) => `Outside edge feathers softly behind — keeper leaps one-handed to pluck a blinder for ${v.bowler}!` },
    { id: 'CAUGHT_15', text: (v) => `Skied off a splice under chase pressure! Sweeper sprints in and dives forward to complete a superb grab!` },
  ],

  WICKET_LBW: [
    { id: 'LBW_01', text: (v) => `DEAD IN FRONT! Up goes the finger! ${v.bowler} spears it straight into ${v.batter}'s front pad — LBW!` },
    { id: 'LBW_02', text: (v) => `TRAPPED ON THE CREASE! ${v.batter} missed the flick off the pads and that was crashing straight into middle stump!` },
    { id: 'LBW_03', text: (v) => `Sharp in-swinger beats the inside edge! Huge appeal from ${v.bowler} and the umpire nods swiftly — LBW!` },
    { id: 'LBW_04', text: (v) => `Pinned deep in front! ${v.batter} played all around a straight arm-ball and stands stone dead.` },
    { id: 'LBW_05', text: (v) => `Sweeping from outside off and caught plumb on the back knee! No doubt at all — LBW!` },
    { id: 'LBW_06', text: (v) => `Low skiddy delivery catches ${v.batter} below the knee-roll directly in front of off and middle!` },
    { id: 'LBW_07', text: (v) => `Overbalanced trying to work leg-side! Thud onto the front pad and the umpire raises the index finger!` },
    { id: 'LBW_08', text: (v) => `Full, fast, and dead straight! ${v.batter}'s bat got stuck behind the pad — clear LBW!` },
    { id: 'LBW_09', text: (v) => `Struck on the boot in the blockhole! Stifled appeal turns into a roar — ${v.batter} has to depart LBW!`, phases: ['DEATH'] },
    { id: 'LBW_10', text: (v) => `Sharp nip-back off the seam squares ${v.batter} up and hits dead center — given out!` },
    { id: 'LBW_11', text: (v) => `Played across a straight slider! Thuds high into the thigh pad — height is fine, smashing middle! LBW.` },
    { id: 'LBW_12', text: (v) => `Tried to shoulder arms to an off-break that darted sharply back in — trapped right in front!` },
    { id: 'LBW_13', text: (v) => `Swung blindly past a disguised slower yorker — hits toe-end in front of middle stump! LBW!` },
    { id: 'LBW_14', text: (v) => `${v.bowler} hits the seam at pace and curves it back into the front shin — textbook LBW!` },
    { id: 'LBW_15', text: (v) => `Caught deep on the crease trying to play square; umpire wastes zero time signalling out LBW.` },
  ],

  WICKET_RUN_OUT: [
    { id: 'RO_01', text: (v) => `DIRECT HIT! Risky single turned fatal — cover fires from 15 yards and catches ${v.batter} short of the crease!` },
    { id: 'RO_02', text: (v) => `DISASTER IN THE MIDDLE! Mix-up between ${v.batter} and ${v.nonStriker} leaves both stranded — run out by yards!` },
    { id: 'RO_03', text: (v) => `BULLET THROW FROM DEEP! Pushing hard for a risky second, ${v.batter} dives full-length — just short! Run out.` },
    { id: 'RO_04', text: (v) => `Quick pick-up by mid-on! ${v.batter} hesitated for half a second and the bails are whipped off!` },
    { id: 'RO_05', text: (v) => `No! Wait! Total confusion on the call — keeper collects a crisp throw and dismantles the stumps cleanly!` },
    { id: 'RO_06', text: (v) => `Athletic dive and blind underarm flick from point! Shatters the non-striker's stumps in one motion — OUT!` },
    { id: 'RO_07', text: (v) => `Squeezed tight to short third — ${v.nonStriker} sent ${v.batter} back too late and the throw hits bullseye!` },
    { id: 'RO_08', text: (v) => `Chasing desperate death runs! Sweeper launches an absolute rocket flat into the keeper's gloves — run out!`, phases: ['DEATH'] },
    { id: 'RO_09', text: (v) => `${v.bowler} sprints across in follow-through, grabs cleanly and strikes the stumps with a swift throw!` },
    { id: 'RO_10', text: (v) => `Bat bounces short on the desperate slide! Third umpire confirms the bails lit up first — RUN OUT!` },
    { id: 'RO_11', text: (v) => `Called for a sharp one straight to backward point — electric pick-and-throw gives ${v.batter} zero chance!` },
    { id: 'RO_12', text: (v) => `Overthrow gamble goes wrong! Fielder backs up swiftly and fires straight to the bowler to complete the run-out.` },
    { id: 'RO_13', text: (v) => `Miscommunication off a soft drop! Both ends scramble, keeper gathers and whips off the zing bails cleanly.` },
    { id: 'RO_14', text: (v) => `Rocket arm from deep square leg catches ${v.batter} inches shy on the turnaround for two!` },
    { id: 'RO_15', text: (v) => `Stopped cleanly at extra cover — suicidal start from the crease ends in a straightforward run-out!` },
  ],

  WICKET_STUMPED: [
    { id: 'STUMP_01', text: (v) => `LIGHTNING GLOVES! ${v.batter} charges down, misses the drifting turner, and the keeper whips off the bails in a flash!` },
    { id: 'STUMP_02', text: (v) => `OUTSMARTED IN FLIGHT! ${v.bowler} slows it up wide outside off and leaves ${v.batter} stranded miles out — STUMPED!` },
    { id: 'STUMP_03', text: (v) => `Drag of the back boot! ${v.batter} overbalances reaching for the wide spin and the keeper clips off the bails cleanly.` },
    { id: 'STUMP_04', text: (v) => `Beaten on the inside edge while advancing down the track! Calm glovework completes an effortless stumping.` },
    { id: 'STUMP_05', text: (v) => `Sharp googly dips late under the bat! ${v.batter} is hopelessly out of ground — stumped!` },
    { id: 'STUMP_06', text: (v) => `Darts one wider seeing ${v.batter} step out early! Keeper takes it cleanly on the leg side? No, wide off — STUMPED!` },
    { id: 'STUMP_07', text: (v) => `Stepping out to loft against the turn, ${v.batter} swings through fresh air and never gets the toe back inside!` },
    { id: 'STUMP_08', text: (v) => `Clean take up to the stumps! Back foot lifts half a centimeter off the crease as the bails light up — OUT!` },
    { id: 'STUMP_09', text: (v) => `Tempted by extra loop outside off; ${v.batter} lunges too far forward and pays the ultimate price!` },
    { id: 'STUMP_10', text: (v) => `Masterclass from ${v.bowler}! Pulls the length back just as ${v.batter} skips out — easy stumping.` },
    { id: 'STUMP_11', text: (v) => `Wild charge trying to force a boundary off a cunning spinner ends abruptly with a crisp stumping!` },
    { id: 'STUMP_12', text: (v) => `Furious turn past the defensive prod drags ${v.batter}'s heel over the whitewash — keeper finishes it smoothly.` },
    { id: 'STUMP_13', text: (v) => `No bat involved! Sharp gather above the off stump leaves ${v.batter} stranded two yards down the pitch!` },
    { id: 'STUMP_14', text: (v) => `Saw the big heave coming and pushed it shorter and wider — clinical stumping behind the timbers!` },
    { id: 'STUMP_15', text: (v) => `Textbook wicketkeeping! Gathers a bouncing delivery off the turn and breaks the stumps before the bat lands.` },
  ],

  WIDE: [
    { id: 'WIDE_01', text: (v) => `Drifts down leg side past the pads — called a Wide by the square-leg umpire.` },
    { id: 'WIDE_02', text: (v) => `Too wide outside off trying to keep it away from ${v.batter}'s arc; signals Wide.` },
    { id: 'WIDE_03', text: (v) => `Slower ball slips out wide of the tramline! Extra run added and the ball must be re-bowled.` },
    { id: 'WIDE_04', text: (v) => `Radar slightly off for ${v.bowler} — sprayed well beyond the leg stump, Wide signalled.` },
    { id: 'WIDE_05', text: (v) => `Chasing the wide yorker line and misses the mark by an inch outside the blue line — Wide.` },
    { id: 'WIDE_06', text: (v) => `Swings way down the leg side past a sweeping ${v.batter}; easy Wide for the batting side.` },
    { id: 'WIDE_07', text: (v) => `Pushed flat outside off seeing ${v.batter} move across early, just past the guide mark — Wide.` },
    { id: 'WIDE_08', text: (v) => `Bouncer flies way over ${v.batter}'s helmet — tall Wide called immediately.` },
    { id: 'WIDE_09', text: (v) => `Overcooked the wide cutter! Keeper reaches cleanly, umpire spreads arms wide.` },
    { id: 'WIDE_10', text: (v) => `Loose start to the angle — fired far down leg for an uncontested Wide.` },
    { id: 'WIDE_11', text: (v) => `Too much swing out of the hand! Curves past first slip on the leg-side? Wide signalled down leg.` },
    { id: 'WIDE_12', text: (v) => `Wide of the off-side tramline as ${v.bowler} tries to protect the short leg boundary.` },
    { id: 'WIDE_13', text: (v) => `Pressure telling on ${v.bowler} — misses the wide guideline outside off. Re-bowl coming up.` },
    { id: 'WIDE_14', text: (v) => `Strays down leg with extra bounce; ${v.batter} lets it pass safely for an extra run.` },
    { id: 'WIDE_15', text: (v) => `Slips wide of the mark under lights — free bonus run and one more delivery to bowl.` },
  ],

  NO_BALL: [
    { id: 'NB_01', text: (v) => `SIREN BLARES! ${v.bowler} oversteps the popping crease! NO BALL — and a Free Hit is coming next!` },
    { id: 'NB_02', text: (v) => `Front foot miles past the white line! Clear No-Ball — ${v.batter} earns an extra run and a Free Hit!` },
    { id: 'NB_03', text: (v) => `Slippery high full toss above waist height! Umpire calls NO BALL — Free Hit awaits next delivery!` },
    { id: 'NB_04', text: (v) => `Oh dear! Costly front-foot No-Ball from ${v.bowler}; hands ${v.batter} a free swing next ball!` },
    { id: 'NB_05', text: (v) => `Beep from the third umpire! ${v.bowler} dragged the heel just past the line — NO BALL and Free Hit!` },
    { id: 'NB_06', text: (v) => `Beamer slips out of ${v.bowler}'s fingers! Safely ducked, immediately ruled a No-Ball + Free Hit.` },
    { id: 'NB_07', text: (v) => `Overstepped in the heat of the battle! Plus 1 to the score and the Free Hit arm goes around!` },
    { id: 'NB_08', text: (v) => `Mistimed jump at the crease results in a huge No-Ball! Momentum shifts instantly to ${v.batter}.` },
    { id: 'NB_09', text: (v) => `Waist-high full toss outside off! Dangerous and costly — ruled a No-Ball with Free Hit on deck!` },
    { id: 'NB_10', text: (v) => `Pushed too hard for extra pace and clipped over the crease — No-Ball signalled!` },
    { id: 'NB_11', text: (v) => `Unlucky margin — barely a millimeter over the line, but the technology spots the No-Ball cleanly!` },
    { id: 'NB_12', text: (v) => `Full toss slips out damp in the lights — ruled above the waist for a No-Ball and upcoming Free Hit!` },
    { id: 'NB_13', text: (v) => `${v.bowler} groans as the siren sounds — overstepping means a bonus run and a license to swing next ball!` },
    { id: 'NB_14', text: (v) => `Strained hard for speed and lost foot placement; clear front-foot No-Ball called.` },
    { id: 'NB_15', text: (v) => `Costly discipline slip by ${v.bowler}! No-Ball brings a Free Hit onto the very next delivery.` },
  ],

  FREE_HIT_SAVE: [
    { id: 'FH_01', text: (v) => `FREE HIT REPELLED! Would have shattered off stump on a normal ball — instead ${v.batter} survives cleanly on the Free Hit!` },
    { id: 'FH_02', text: (v) => `FREE HIT SAVED! ${v.batter} swung out of their boots and gets caught in the deep — doesn't count on a Free Hit!` },
    { id: 'FH_03', text: (v) => `Dead straight yorker hits timber on the Free Hit! Only a smile from ${v.batter} — you can't be bowled here!` },
    { id: 'FH_04', text: (v) => `Plumb in front on the Free Hit, no appeal possible! ${v.bowler} escapes damage with a dot.` },
    { id: 'FH_05', text: (v) => `Slog skies high to deep mid-wicket — cleanly caught, no out! Great recovery delivery from ${v.bowler} on the Free Hit.` },
    { id: 'FH_06', text: (v) => `Missed a wild Free Hit heave and knocked the leg bail off — Free Hit rule keeps ${v.batter} right there!` },
    { id: 'FH_07', text: (v) => `Nerves of steel from ${v.bowler}! Nails the Free Hit yorker cleanly; ${v.batter} jams it out for no damage.` },
    { id: 'FH_08', text: (v) => `Leading edge caught easily at cover on the Free Hit — ${v.batter} breathes easy and stays on strike.` },
    { id: 'FH_09', text: (v) => `Clean swing and miss under lights on the Free Hit — ${v.bowler} escapes without conceding a boundary!` },
    { id: 'FH_10', text: (v) => `Caught behind off a massive Free Hit slash! Umpire shakes head instantly; Free Hit keeps ${v.batter} alive!` },
    { id: 'FH_11', text: (v) => `Slower bouncer deceives ${v.batter} completely on the Free Hit; top-edge falls harmlessly as Free Hit ends.` },
    { id: 'FH_12', text: (v) => `Excellent wide blockhole delivery neuters the Free Hit — can't be bowled or caught, zero boundary damage!` },
    { id: 'FH_13', text: (v) => `Pitched right under the toe on the Free Hit! Bat breaks momentum, keeping ${v.bowler} safe.` },
    { id: 'FH_14', text: (v) => `Straight to long-on on the Free Hit! Catch doesn't count, and ${v.bowler} celebrates a clutch escape.` },
    { id: 'FH_15', text: (v) => `Wide yorker squeezes past the edge on the Free Hit — crisis averted for the bowling camp!` },
  ],

  BYE: [
    { id: 'BYE_01', text: (v) => `Swings past both bat and diving keeper! They sprint through sharply for a Bye.` },
    { id: 'BYE_02', text: (v) => `Low bounce sneaks under the keeper's gloves — smart awareness from ${v.batter} to pinch a Bye.` },
    { id: 'BYE_03', text: (v) => `Beaten outside off, keeper fumbles softly — quick call earns them Bye runs!` },
    { id: 'BYE_04', text: (v) => `Late wobble after pitching defeats the keeper too — raced through cleanly for Byes.` },
    { id: 'BYE_05', text: (v) => `Wild slower-ball dip bounces ahead of the keeper's mitts; stolen Bye added to the total.` },
    { id: 'BYE_06', text: (v) => `Swished thin air; keeper parries softly toward short third — scampered across for a Bye!` },
    { id: 'BYE_07', text: (v) => `Sharp leg-break turns past leg stump and the keeper alike — signals Byes!` },
    { id: 'BYE_08', text: (v) => `High bouncer clears everyone behind the stumps! Safe crossing earns a Bye.` },
    { id: 'BYE_09', text: (v) => `Beats the cut shot, bounces awkwardly off the rough past the gloves — Bye taken.` },
    { id: 'BYE_10', text: (v) => `Missed the scoop completely; deflected softly off the keeper's pad for a sneaky Bye.` },
    { id: 'BYE_11', text: (v) => `Slinging angle swings late past the leg bail and beat the dive — signalled Byes.` },
    { id: 'BYE_12', text: (v) => `Zero bat on that one! Alert non-striker calls through the instant the ball slips past the gloves.` },
    { id: 'BYE_13', text: (v) => `Clean miss at pace; keeper fails to gather cleanly and ${v.batter} rotates strike via Bye.` },
    { id: 'BYE_14', text: (v) => `Deceptive top-spinner bounces steeply over the stumps and eludes the gloves — Byes signalled.` },
    { id: 'BYE_15', text: (v) => `Hurried pull shot misses completely; sharp crossing steals a crucial Bye.` },
  ],

  LEG_BYE: [
    { id: 'LB_01', text: (v) => `Clunks off the front pad toward square leg — umpire signals Leg Bye as they cross safely.` },
    { id: 'LB_02', text: (v) => `Tucked accidentally off the thigh pad behind square! Quick single credited as a Leg Bye.` },
    { id: 'LB_03', text: (v) => `Beats the attempted flick and deflects sharply off the boot toward fine leg — Leg Bye!` },
    { id: 'LB_04', text: (v) => `Rapped high on the hip, ricochets away from short fine leg — easy Leg Bye run.` },
    { id: 'LB_05', text: (v) => `Played outside the line; deflects off the back pad into open space on the off side for a Leg Bye.` },
    { id: 'LB_06', text: (v) => `Sharp inward nip strikes the pad first? Heading down leg! They scramble across for a Leg Bye.` },
    { id: 'LB_07', text: (v) => `Attempted reverse-sweep misses, pops off the forearm toward point — signalled Leg Bye.` },
    { id: 'LB_08', text: (v) => `Big LBW shout turned down (going down leg!) — meanwhile batters dash through for a Leg Bye.` },
    { id: 'LB_09', text: (v) => `Off the knee-roll into vacant mid-wicket; calm rotation via a Leg Bye.` },
    { id: 'LB_10', text: (v) => `Struck on the pad outside off while offering a shot — rolls clear for a clean Leg Bye.` },
    { id: 'LB_11', text: (v) => `Low skiddy delivery catches the ankle flap and dribbles square — signalled Leg Bye.` },
    { id: 'LB_12', text: (v) => `Missed the ramp, deflected sharply off the thigh past short third — alert Leg Bye stolen!` },
    { id: 'LB_13', text: (v) => `Heavy deflection off the pad forces mid-wicket to chase — smart Leg Bye completed.` },
    { id: 'LB_14', text: (v) => `Spinning back onto the shin, sliding away down leg — easy Leg Bye taken.` },
    { id: 'LB_15', text: (v) => `Dead-bat miss hits the flap cleanly and bounces into gap — umpire taps thigh for Leg Bye.` },
  ],
};

const MILESTONE_LINES: Record<string, (v: CommentaryTemplateVars) => string> = {
  MS_50: (v) => `FIFTY! Raising the bat to all corners — ${v.batter} reaches a sparkling half-century!`,
  MS_100: (v) => `HUNDRED! Helmet off, arms raised — a sensational T20 century from ${v.batter}!`,
  MS_3W: (v) => `THREE-FOR! ${v.bowler} leads the charge with a match-turning 3-wicket haul!`,
  MS_50PART: (v) => `50-run partnership brought up between ${v.batter} and ${v.nonStriker} — momentum rolling!`,
  MS_3DOTS: (v) => `Three consecutive dot balls! ${v.bowler} is tightening the screws brilliantly.`,
  MS_RRR_PRESSURE: (v) => `Required rate climbing fast now (${v.chaseInfo}) — big over needed right away!`,
};

export function pickCommentaryTemplate(
  kind: CommentaryEventKind,
  vars: CommentaryTemplateVars,
  recentTemplateIds: string[],
  rng: SeededRng,
  noRepeatWindow = 12
): { templateId: string; text: string } {
  const pool = CATALOG[kind];
  const recentSet = new Set(recentTemplateIds.slice(-noRepeatWindow));

  let eligible = pool.filter((t) => !recentSet.has(t.id));
  if (eligible.length === 0) {
    eligible = [...pool];
  }

  // Weight templates matching active tactic / placement / phase higher without killing variety
  const weights = eligible.map((t) => {
    let w = 1.0;
    if (t.tactics?.includes(vars.tactic)) w += 2.2;
    if (t.placements?.includes(vars.placement)) w += 1.6;
    if (t.phases?.includes(vars.phase)) w += 1.4;
    return w;
  });

  const chosen = eligible[rng.weightedIndex(weights)];
  recentTemplateIds.push(chosen.id);
  if (recentTemplateIds.length > Math.max(noRepeatWindow * 2, 24)) {
    recentTemplateIds.splice(0, recentTemplateIds.length - noRepeatWindow);
  }

  return {
    templateId: chosen.id,
    text: chosen.text(vars),
  };
}

export function renderCommentaryFromIds(
  eventKind: CommentaryEventKind,
  templateId: string,
  extraTemplateIds: ReadonlyArray<string>,
  vars: CommentaryTemplateVars
): string {
  const pool = CATALOG[eventKind];
  const tpl = pool.find((t) => t.id === templateId) || pool[0];
  const base = tpl.text(vars);
  if (!extraTemplateIds.length) return base;

  const extras = extraTemplateIds
    .map((id) => MILESTONE_LINES[id]?.(vars))
    .filter((line): line is string => Boolean(line));
  return extras.length ? `${base} ${extras.join(' ')}` : base;
}

export function buildOverSummaryLine(params: {
  overNumber: number;
  bowlerName: string;
  tactic: BattingTactic;
  placement: BowlingPlacement;
  runsInOver: number;
  wicketsInOver: number;
  isMaiden: boolean;
  scoreAfter: number;
  wicketsAfter: number;
  runRate: string;
  targetRemainingText?: string;
}): { summaryTemplateId: string; summaryLine: string } {
  const {
    overNumber,
    bowlerName,
    tactic,
    placement,
    runsInOver,
    wicketsInOver,
    isMaiden,
    scoreAfter,
    wicketsAfter,
    runRate,
    targetRemainingText,
  } = params;

  const suffix = targetRemainingText ? ` • ${targetRemainingText}` : '';
  if (isMaiden) {
    return {
      summaryTemplateId: 'OVER_MAIDEN',
      summaryLine: `End of Over ${overNumber}: MAIDEN over from ${bowlerName} (${tactic} vs ${placement}) — ${scoreAfter}/${wicketsAfter} (RR ${runRate})${suffix}`,
    };
  }
  const wktBit = wicketsInOver > 0 ? `, ${wicketsInOver} wkt${wicketsInOver > 1 ? 's' : ''}` : '';
  return {
    summaryTemplateId: 'OVER_STD',
    summaryLine: `End of Over ${overNumber}: ${runsInOver} run${runsInOver === 1 ? '' : 's'}${wktBit} off ${bowlerName} (${tactic} vs ${placement}) — ${scoreAfter}/${wicketsAfter} (RR ${runRate})${suffix}`,
  };
}

export const COMMENTARY_CATALOG = CATALOG;
export const OVER_SUMMARY_BUILDER = buildOverSummaryLine;
export type { OverSummary };
