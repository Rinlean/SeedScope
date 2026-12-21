# Fixed-footprint AFK fixtures

General mode, Java 1.21.1 and 1.21.4, Overworld origin, search radius 1024.
Coordinates below are start origins in blocks. Both thresholds are covered by the known-seed test.

| Seed | Starts | AFK point | Required radius | Pass | Miss |
| --- | --- | --- | ---: | ---: | ---: |
| 162 | Monuments (-688, -192) and (-512, -192) | (-600, -192) | 120.540450 | 121 | 120 |
| 242 | Swamp Hut (-336, -864) and Outpost (-176, -896) | (-248.5, -883.5) | 91.424833 | 92 | 91 |

Seed 162 needs only 88 blocks for the two chunk centers. The farthest Monument corner is 117 blocks across and 29 blocks along the other axis from the optimum, so 120 blocks fails.
Seed 242 covers the rotated watchtower core only. Check vertical clearance separately.
