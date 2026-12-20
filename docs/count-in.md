# SES-270 · Practice count-in

Baseline 0b1f133 (Node 24, 851 tests passed). No account, assignment, renderer,
server or audio asset changes. Compare the disabled preference against this baseline.

- Play goes through playPractice → playPackage → engine.play. Resume uses the
  same entry with a retained beat. Restart targets the captured repeat measure
  or beat zero. setTempo also calls startAt. Do not implicitly count in there.
- playMeasureOnceForPackage uses playRange. A loop wraps via reanchor. Neither
  should trigger a count-in. The port can enable a repeat immediately after play.
- The production resolver compiles APPROXIMATE MusicXML. A trusted FULL plan
  can only borrow meter from exact SCORE provenance with matching boundaries.
  Missing meter, conflicting parts and ambiguous short measures use three
  neutral seconds. Measure zero plus implicit and a short duration identify
  supported pickups. Initial rests remain in the playback timeline.
- Pilot cases: test/fixtures/ses248/violin-piano.musicxml, test/fixtures/score-follow,
  and test/countInPlan.test.js for meter changes, pickups and tempo limits.
  Device acceptance must cover headphones versus speaker, offline relaunch,
  screen readers, small screens and student readiness with both hands occupied.
