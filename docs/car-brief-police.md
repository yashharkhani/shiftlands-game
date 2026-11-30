TASK: generate ONE car reference-sheet image with your image-generation capability and save it to disk.

First: if you cannot generate images at all in this CLI, stop and reply exactly "NO_IMAGE_GEN" plus the reason (tool or model missing). Do not substitute code, SVG or ASCII art.

If you can, generate the image below with your image tool. Leave it where the tool saves it (your own artifact folder, JPG is fine): someone else will collect and process it. Use the file name given as the image name (without the .png). If the first attempt breaks any layout rule below, make ONE more attempt; never more than two images in total.

Rules:
- Do not run shell commands, scripts or installers, and do not download anything. Only generate images and save them.
- Do not create, edit or delete any files other than the generated images.
- Everything must be original: an invented car design, not any real make or model. It must NOT look like a Dodge Charger, a Ford Crown Victoria or Interceptor, a Chevrolet Caprice or Tahoe, or any other real police car. A plain, smooth, generic modern four-door saloon with soft rounded surfaces. No brand names, no logos, no badges, no crests, no emblems, no text, letters or numbers anywhere (number plates blank), no watermark, no people, no driver visible.

What it is for: a texture and shape reference for a low-polygon police car in an original 3D city driving game. A script cuts the four views out of the sheet, reads the car's outline from each view, and projects the views onto a 3D model. The layout must be exact or the image is useless.

THE LAYOUT (every rule matters):
- One square 1:1 image, about 1024 x 1024, divided into four equal quarters. EXACTLY FOUR views of the car, one in each quarter. No fifth view, no extra top view, no inset, no detail close-up.
- top-left quarter: the car's LEFT SIDE seen exactly from the side, the FRONT of the car pointing to the RIGHT edge of the image (headlights on the right, red tail lights on the left).
- top-right quarter: the car seen from DIRECTLY ABOVE (plan view), lying HORIZONTALLY, its length along the image's left-right axis, the FRONT pointing to the RIGHT edge of the image (bonnet on the right, boot on the left). Not vertical, not diagonal.
- bottom-left quarter: the car seen exactly from the FRONT.
- bottom-right quarter: the car seen exactly from the REAR.
- All four views at the SAME SCALE: the front and rear views are exactly as wide as the plan view is tall (the car's real width); do not enlarge them to fill their quarter. Strictly orthographic, no perspective, no three-quarter angle.
- Background: perfectly flat, solid, pure magenta (#FF00FF) everywhere. No floor, no ground shadow, no reflection, no gradient, no grid lines, no dividing lines between the quarters, no labels, no captions.
- Soft, even studio lighting from the front-top, realistic photographic rendering, crisp edges, wheels and tyres clearly visible in the side view, windows opaque dark tinted glass.

The car: car-police.png: a four-door police patrol saloon with an original livery: white roof and white upper body, dark navy-blue lower doors and bonnet, a slim black roof light bar with one red lamp on the left half and one blue lamp on the right half, a small black push bar on the front bumper, black wheels with silver hubs. No words, badges or crests anywhere. Headlights and red tail lights on.

When done, reply with: the full path of every image file the tool saved, one per line, and whether it follows every layout rule (say which rule it breaks, if any).
