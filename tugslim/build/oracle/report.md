# Slim oracle

Each state of each primitive, drawn by slim through each backend and by the deck in WebKit at 2×, and judged over its boxes padded by 6 pt. A state passes when all three rules hold. **Geometry:** the web box and slim's agree in x, y, width and height to within 0.0078125 pt (half a 1/64 layout unit). **Flat areas:** where the web picture's 3×3 neighbourhood spans at most 3 levels in every channel, no pixel differs by more than 2. **Edges:** no 8-connected group of pixels differing by more than 16 levels is larger than 12 px, and no pixel differs by more than 64. "Off" counts the device pixels that differ in any channel at all, with the largest difference ("Max", 0 to 255): the distance to zero, kept as a reading that decides nothing. "Δx/Δy/Δw/Δh" are the web box minus slim's, in points.

**States passing: metal 188 of 188; slak 188 of 188.**

## metal

| Primitive | ironclad passed | sloop passed | ironclad off (max) | sloop off (max) | Failed states |
|---|---:|---:|---:|---:|---|
| push-button | 29 of 29 | 29 of 29 | 9031 (43) | 9490 (42) | — |
| switch | 13 of 13 | 13 of 13 | 3935 (36) | 4278 (42) | — |
| chip | 4 of 4 | 4 of 4 | 4299 (32) | 4160 (33) | — |
| badge | 28 of 28 | 28 of 28 | 8573 (42) | 8409 (42) | — |
| list-row | 12 of 12 | 12 of 12 | 71231 (49) | 80927 (48) | — |
| segmented-control | 8 of 8 | 8 of 8 | 5814 (38) | 6210 (38) | — |

## slak

| Primitive | ironclad passed | sloop passed | ironclad off (max) | sloop off (max) | Failed states |
|---|---:|---:|---:|---:|---|
| push-button | 29 of 29 | 29 of 29 | 6100 (43) | 4152 (42) | — |
| switch | 13 of 13 | 13 of 13 | 828 (36) | 860 (42) | — |
| chip | 4 of 4 | 4 of 4 | 735 (32) | 708 (32) | — |
| badge | 28 of 28 | 28 of 28 | 10865 (42) | 4694 (42) | — |
| list-row | 12 of 12 | 12 of 12 | 57304 (48) | 67574 (47) | — |
| segmented-control | 8 of 8 | 8 of 8 | 1885 (38) | 1967 (38) | — |

## What slak met unaided

Slak draws the CSS with Core Graphics and Core Text, the libraries WebKit draws it with, so some of the corrections the Metal renderer makes to land on WebKit's pixels slak meets by drawing directly, and the rest it carries in its own code. Each correction, as it stands in slak:

| Correction the Metal renderer makes | Slak | How |
|---|---|---|
| Colours premultiplied and rounded as WebKit hands them to the blend | unaided | Core Graphics premultiplies and blends in sRGB itself; WebKit is Core Graphics underneath. |
| Box edges snapped to the device-pixel grid, each edge on its own | carried | The box's edges are rounded to device pixels before the path is built, unless the quad is unsnapped. |
| Rounded corners and gradients drawn by Core Graphics rather than a distance field | unaided | Every box is a Core Graphics path; there is no GPU estimate to correct. |
| Bleed avoidance under an opaque border two device pixels or wider | carried | The background is inset one device pixel, as WebKit insets it. |
| Gradient dither anchored at the box's own top-left pixel | unaided | Gradients are drawn in place with no correction, and every gradient state passes the flat-area rule. |
| Glyph x truncated to Core Graphics' quarter- or sixth-point quantum | unaided | Core Graphics places the glyph with its own subpixel quantization on. |
| Glyph colour and smoothing recovered from draws over black and white | unaided | Core Graphics smooths the glyph in its own colour over what is beneath it. |
| Baseline on a whole device pixel | carried | The baseline is rounded to a device pixel before the line is drawn. |
| Opacity group ended in whole 8-bit steps | unaided | A Core Graphics transparency layer is the arithmetic the Metal shader reproduces. |

Slak's picture is nearer WebKit's than Metal's (fewer pixels off) in 167 of 188 states.
States only slak passes: none.
States only Metal passes: none.

## Every state

| Backend | Theme | State | Verdict | Off | Max | Flat max | Edge group | Δx | Δy | Δw | Δh |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| metal | ironclad | `push-button/filled/rest` | pass | 249 | 43 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/filled/hover` | pass | 272 | 25 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/filled/active` | pass | 286 | 43 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/filled/disabled` | pass | 92 | 23 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/outlined/rest` | pass | 295 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/outlined/hover` | pass | 364 | 37 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/outlined/active` | pass | 377 | 38 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/outlined/disabled` | pass | 92 | 23 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/ghost/rest` | pass | 174 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/ghost/hover` | pass | 387 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/ghost/active` | pass | 363 | 37 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/ghost/disabled` | pass | 39 | 23 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/tinted/rest` | pass | 372 | 33 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/tinted/hover` | pass | 390 | 31 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/tinted/active` | pass | 391 | 28 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/tinted/disabled` | pass | 345 | 23 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/roles/accent` | pass | 346 | 42 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/roles/action` | pass | 340 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/roles/agent` | pass | 469 | 22 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/roles/data` | pass | 298 | 31 | 1 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/roles/danger` | pass | 478 | 31 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/sizes/2xs` | pass | 155 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/sizes/xs` | pass | 256 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/sizes/sm` | pass | 297 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/sizes/md` | pass | 302 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/sizes/lg` | pass | 345 | 5 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/toggle/off` | pass | 272 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/toggle/on` | pass | 379 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `push-button/toggle/plain` | pass | 606 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/filled/rest` | pass | 88 | 43 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/filled/hover` | pass | 78 | 25 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/filled/active` | pass | 69 | 43 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/filled/disabled` | pass | 92 | 23 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/outlined/rest` | pass | 107 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/outlined/hover` | pass | 107 | 37 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/outlined/active` | pass | 107 | 38 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/outlined/disabled` | pass | 92 | 23 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/ghost/rest` | pass | 43 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/ghost/hover` | pass | 109 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/ghost/active` | pass | 109 | 38 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/ghost/disabled` | pass | 39 | 23 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/tinted/rest` | pass | 914 | 33 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/tinted/hover` | pass | 240 | 31 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/tinted/active` | pass | 911 | 27 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/tinted/disabled` | pass | 171 | 23 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/roles/accent` | pass | 169 | 42 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/roles/action` | pass | 129 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/roles/agent` | pass | 182 | 22 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/roles/data` | pass | 145 | 31 | 1 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/roles/danger` | pass | 162 | 31 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/sizes/2xs` | pass | 81 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/sizes/xs` | pass | 130 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/sizes/sm` | pass | 147 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/sizes/md` | pass | 152 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/sizes/lg` | pass | 230 | 5 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/toggle/off` | pass | 21 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/toggle/on` | pass | 910 | 18 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `push-button/toggle/plain` | pass | 366 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/off/rest` | pass | 185 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/off/hover` | pass | 230 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/off/disabled` | pass | 52 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/on/rest` | pass | 142 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/on/hover` | pass | 163 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/on/disabled` | pass | 52 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/sizes/xs` | pass | 124 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/sizes/sm` | pass | 136 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/sizes/md` | pass | 142 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/sizes/lg` | pass | 210 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/labelled/off` | pass | 957 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/labelled/on` | pass | 994 | 31 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `switch/labelled/danger` | pass | 548 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/off/rest` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/off/hover` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/off/disabled` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/on/rest` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/on/hover` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/on/disabled` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/sizes/xs` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/sizes/sm` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/sizes/md` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/sizes/lg` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/labelled/off` | pass | 301 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/labelled/on` | pass | 337 | 31 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `switch/labelled/danger` | pass | 190 | 36 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `chip/0` | pass | 684 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `chip/1` | pass | 1199 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `chip/2` | pass | 1882 | 32 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `chip/3` | pass | 534 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `chip/0` | pass | 110 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `chip/1` | pass | 253 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `chip/2` | pass | 362 | 32 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `chip/3` | pass | 10 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/filled/accent` | pass | 224 | 30 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/filled/action` | pass | 224 | 42 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/filled/agent` | pass | 306 | 19 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/filled/data` | pass | 232 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/filled/danger` | pass | 313 | 31 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/outlined/accent` | pass | 288 | 21 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/outlined/action` | pass | 299 | 20 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/outlined/agent` | pass | 306 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/outlined/data` | pass | 278 | 25 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/outlined/danger` | pass | 319 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/ghost/accent` | pass | 256 | 21 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/ghost/action` | pass | 291 | 20 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/ghost/agent` | pass | 270 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/ghost/data` | pass | 240 | 25 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/ghost/danger` | pass | 291 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/tinted/accent` | pass | 362 | 25 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/tinted/action` | pass | 315 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/tinted/agent` | pass | 338 | 23 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/tinted/data` | pass | 261 | 27 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/tinted/danger` | pass | 416 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/2xs` | pass | 248 | 21 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/xs` | pass | 258 | 32 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/sm` | pass | 291 | 33 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/md` | pass | 337 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/lg` | pass | 344 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/xl` | pass | 376 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/2xl` | pass | 391 | 21 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `badge/sizes/disabled` | pass | 499 | 16 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/filled/accent` | pass | 159 | 30 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/filled/action` | pass | 129 | 42 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/filled/agent` | pass | 126 | 19 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/filled/data` | pass | 146 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/filled/danger` | pass | 186 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/outlined/accent` | pass | 141 | 21 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/outlined/action` | pass | 110 | 20 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/outlined/agent` | pass | 123 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/outlined/data` | pass | 147 | 26 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/outlined/danger` | pass | 171 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/ghost/accent` | pass | 129 | 21 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/ghost/action` | pass | 110 | 20 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/ghost/agent` | pass | 123 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/ghost/data` | pass | 117 | 26 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/ghost/danger` | pass | 156 | 34 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/tinted/accent` | pass | 829 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/tinted/action` | pass | 796 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/tinted/agent` | pass | 771 | 22 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/tinted/data` | pass | 713 | 28 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/tinted/danger` | pass | 219 | 31 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/2xs` | pass | 471 | 20 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/xs` | pass | 538 | 31 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/sm` | pass | 621 | 33 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/md` | pass | 782 | 33 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/lg` | pass | 848 | 33 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/xl` | pass | 939 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/2xl` | pass | 1038 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `badge/sizes/disabled` | pass | 227 | 16 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/flush/rest` | pass | 2359 | 45 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/flush/hover` | pass | 2414 | 43 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/flush/active` | pass | 2571 | 45 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/flush/selected` | pass | 2755 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/flush/selected-hover` | pass | 2425 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/flush/one-line` | pass | 506 | 36 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/pill/rest` | pass | 2492 | 45 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/pill/hover` | pass | 2533 | 46 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/pill/active` | pass | 2797 | 49 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/pill/selected` | pass | 14602 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/pill/selected-hover` | pass | 35250 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `list-row/pill/one-line` | pass | 635 | 36 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/flush/rest` | pass | 1056 | 45 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/flush/hover` | pass | 1030 | 43 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/flush/active` | pass | 1154 | 45 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/flush/selected` | pass | 1310 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/flush/selected-hover` | pass | 1108 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/flush/one-line` | pass | 211 | 36 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/pill/rest` | pass | 1159 | 45 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/pill/hover` | pass | 1182 | 46 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/pill/active` | pass | 1200 | 48 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/pill/selected` | pass | 13301 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/pill/selected-hover` | pass | 34361 | 46 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `list-row/pill/one-line` | pass | 312 | 36 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/rest` | pass | 799 | 30 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/hover` | pass | 791 | 30 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/disabled` | pass | 599 | 19 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/sizes/2xs` | pass | 573 | 26 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/sizes/xs` | pass | 511 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/sizes/sm` | pass | 746 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/sizes/md` | pass | 781 | 38 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | ironclad | `segmented-control/sizes/lg` | pass | 1014 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/rest` | pass | 288 | 30 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/hover` | pass | 269 | 30 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/disabled` | pass | 254 | 19 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/sizes/2xs` | pass | 139 | 25 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/sizes/xs` | pass | 157 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/sizes/sm` | pass | 188 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/sizes/md` | pass | 290 | 38 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | ironclad | `segmented-control/sizes/lg` | pass | 300 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/filled/rest` | pass | 355 | 42 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/filled/hover` | pass | 332 | 42 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/filled/active` | pass | 318 | 38 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/filled/disabled` | pass | 98 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/outlined/rest` | pass | 378 | 31 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/outlined/hover` | pass | 447 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/outlined/active` | pass | 411 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/outlined/disabled` | pass | 98 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/ghost/rest` | pass | 186 | 31 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/ghost/hover` | pass | 399 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/ghost/active` | pass | 399 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/ghost/disabled` | pass | 34 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/tinted/rest` | pass | 333 | 24 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/tinted/hover` | pass | 338 | 23 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/tinted/active` | pass | 348 | 28 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/tinted/disabled` | pass | 340 | 17 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/roles/accent` | pass | 390 | 42 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/roles/action` | pass | 420 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/roles/agent` | pass | 486 | 22 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/roles/data` | pass | 279 | 31 | 2 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/roles/danger` | pass | 331 | 40 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/sizes/2xs` | pass | 241 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/sizes/xs` | pass | 235 | 3 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/sizes/sm` | pass | 344 | 3 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/sizes/md` | pass | 289 | 3 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/sizes/lg` | pass | 330 | 6 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/toggle/off` | pass | 358 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/toggle/on` | pass | 381 | 34 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `push-button/toggle/plain` | pass | 592 | 28 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/filled/rest` | pass | 87 | 42 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/filled/hover` | pass | 88 | 42 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/filled/active` | pass | 89 | 38 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/filled/disabled` | pass | 98 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/outlined/rest` | pass | 105 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/outlined/hover` | pass | 100 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/outlined/active` | pass | 104 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/outlined/disabled` | pass | 98 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/ghost/rest` | pass | 41 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/ghost/hover` | pass | 102 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/ghost/active` | pass | 109 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/ghost/disabled` | pass | 34 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/tinted/rest` | pass | 244 | 24 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/tinted/hover` | pass | 236 | 23 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/tinted/active` | pass | 263 | 28 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/tinted/disabled` | pass | 162 | 16 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/roles/accent` | pass | 182 | 42 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/roles/action` | pass | 131 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/roles/agent` | pass | 188 | 22 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/roles/data` | pass | 157 | 31 | 1 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/roles/danger` | pass | 165 | 40 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/sizes/2xs` | pass | 83 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/sizes/xs` | pass | 141 | 3 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/sizes/sm` | pass | 170 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/sizes/md` | pass | 158 | 2 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/sizes/lg` | pass | 224 | 6 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/toggle/off` | pass | 27 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/toggle/on` | pass | 199 | 34 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `push-button/toggle/plain` | pass | 367 | 28 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/off/rest` | pass | 252 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/off/hover` | pass | 259 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/off/disabled` | pass | 74 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/on/rest` | pass | 188 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/on/hover` | pass | 197 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/on/disabled` | pass | 74 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/sizes/xs` | pass | 136 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/sizes/sm` | pass | 140 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/sizes/md` | pass | 188 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/sizes/lg` | pass | 223 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/labelled/off` | pass | 980 | 40 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/labelled/on` | pass | 1014 | 38 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `switch/labelled/danger` | pass | 553 | 42 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/off/rest` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/off/hover` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/off/disabled` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/on/rest` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/on/hover` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/on/disabled` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/sizes/xs` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/sizes/sm` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/sizes/md` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/sizes/lg` | pass | 0 | 0 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/labelled/off` | pass | 311 | 40 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/labelled/on` | pass | 361 | 39 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `switch/labelled/danger` | pass | 188 | 42 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `chip/0` | pass | 647 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `chip/1` | pass | 1177 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `chip/2` | pass | 1838 | 33 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `chip/3` | pass | 498 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `chip/0` | pass | 102 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `chip/1` | pass | 236 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `chip/2` | pass | 361 | 32 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `chip/3` | pass | 9 | 1 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/filled/accent` | pass | 237 | 30 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/filled/action` | pass | 299 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/filled/agent` | pass | 310 | 19 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/filled/data` | pass | 218 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/filled/danger` | pass | 250 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/outlined/accent` | pass | 368 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/outlined/action` | pass | 332 | 27 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/outlined/agent` | pass | 256 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/outlined/data` | pass | 260 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/outlined/danger` | pass | 396 | 42 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/ghost/accent` | pass | 328 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/ghost/action` | pass | 296 | 27 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/ghost/agent` | pass | 228 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/ghost/data` | pass | 234 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/ghost/danger` | pass | 360 | 42 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/tinted/accent` | pass | 332 | 31 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/tinted/action` | pass | 292 | 19 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/tinted/agent` | pass | 288 | 21 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/tinted/data` | pass | 280 | 33 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/tinted/danger` | pass | 381 | 36 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/2xs` | pass | 213 | 15 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/xs` | pass | 212 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/sm` | pass | 271 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/md` | pass | 303 | 27 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/lg` | pass | 331 | 27 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/xl` | pass | 316 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/2xl` | pass | 356 | 20 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `badge/sizes/disabled` | pass | 462 | 13 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/filled/accent` | pass | 161 | 30 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/filled/action` | pass | 127 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/filled/agent` | pass | 126 | 19 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/filled/data` | pass | 148 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/filled/danger` | pass | 191 | 41 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/outlined/accent` | pass | 145 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/outlined/action` | pass | 112 | 27 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/outlined/agent` | pass | 113 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/outlined/data` | pass | 156 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/outlined/danger` | pass | 189 | 42 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/ghost/accent` | pass | 133 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/ghost/action` | pass | 112 | 27 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/ghost/agent` | pass | 113 | 18 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/ghost/data` | pass | 118 | 37 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/ghost/danger` | pass | 174 | 42 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/tinted/accent` | pass | 157 | 31 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/tinted/action` | pass | 156 | 20 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/tinted/agent` | pass | 752 | 20 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/tinted/data` | pass | 151 | 32 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/tinted/danger` | pass | 205 | 37 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/2xs` | pass | 104 | 15 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/xs` | pass | 117 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/sm` | pass | 123 | 24 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/md` | pass | 156 | 27 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/lg` | pass | 145 | 27 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/xl` | pass | 161 | 30 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/2xl` | pass | 175 | 20 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `badge/sizes/disabled` | pass | 174 | 13 | 0 | 0 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/flush/rest` | pass | 2363 | 48 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/flush/hover` | pass | 2360 | 46 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/flush/active` | pass | 2532 | 43 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/flush/selected` | pass | 2532 | 45 | 1 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/flush/selected-hover` | pass | 2850 | 45 | 1 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/flush/one-line` | pass | 497 | 41 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/pill/rest` | pass | 2493 | 48 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/pill/hover` | pass | 2659 | 47 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/pill/active` | pass | 2517 | 44 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/pill/selected` | pass | 39412 | 45 | 2 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/pill/selected-hover` | pass | 20223 | 45 | 1 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `list-row/pill/one-line` | pass | 633 | 41 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/flush/rest` | pass | 1062 | 47 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/flush/hover` | pass | 1058 | 45 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/flush/active` | pass | 1035 | 43 | 1 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/flush/selected` | pass | 1436 | 45 | 1 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/flush/selected-hover` | pass | 1416 | 45 | 1 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/flush/one-line` | pass | 232 | 41 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/pill/rest` | pass | 1169 | 47 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/pill/hover` | pass | 1174 | 47 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/pill/active` | pass | 1154 | 44 | 0 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/pill/selected` | pass | 38650 | 45 | 2 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/pill/selected-hover` | pass | 18969 | 45 | 1 | 3 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `list-row/pill/one-line` | pass | 335 | 41 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/rest` | pass | 864 | 30 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/hover` | pass | 831 | 34 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/disabled` | pass | 646 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/sizes/2xs` | pass | 602 | 22 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/sizes/xs` | pass | 666 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/sizes/sm` | pass | 728 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/sizes/md` | pass | 815 | 38 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| metal | sloop | `segmented-control/sizes/lg` | pass | 1058 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/rest` | pass | 297 | 30 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/hover` | pass | 316 | 33 | 0 | 4 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/disabled` | pass | 267 | 21 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/sizes/2xs` | pass | 143 | 22 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/sizes/xs` | pass | 169 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/sizes/sm` | pass | 179 | 32 | 0 | 1 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/sizes/md` | pass | 289 | 38 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |
| slak | sloop | `segmented-control/sizes/lg` | pass | 307 | 29 | 0 | 2 | +0.000 | +0.000 | +0.000 | +0.000 |

Pictures: `tugslim/build/oracle/<theme>/<page>-{web,<backend>,<backend>-diff,<backend>-sbs}.png`.
