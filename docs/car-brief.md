TASK: generate car reference-sheet images with your image-generation capability and save them to disk.

First: if you cannot generate images at all in this CLI, stop and reply exactly "NO_IMAGE_GEN" plus the reason (tool or model missing). Do not substitute code, SVG or ASCII art.

If you can, generate the images below with your image tool. Leave them where the tool saves them (your own artifact folder, JPG is fine): someone else will collect and process them. Use the file name given for each image as the image name (without the .png). Make each image only once unless the first attempt clearly fails the brief.

Rules:
- Do not run shell commands, scripts or installers, and do not download anything. Only generate images and save them.
- Do not create, edit or delete any files other than the generated images.
- Everything must be original: an invented car design, not any real make or model. No brand names, no logos, no badges, no emblems, no text, letters or numbers anywhere (number plates blank), no watermark, no people, no driver visible.

What they are for: textures and shape references for low-polygon cars in an original 3D city driving game. A script cuts the four views out of each sheet, reads the car's outline from each view, and projects the views onto a 3D model. So the layout and the views must be exact:

EVERY image is ONE reference sheet of ONE car, square 1:1, about 1024 x 1024, divided into four equal quarters:
- top-left quarter: the car's LEFT SIDE seen exactly from the side, the front of the car pointing to the RIGHT.
- top-right quarter: the car seen exactly from DIRECTLY ABOVE (plan view), the front pointing to the RIGHT.
- bottom-left quarter: the car seen exactly from the FRONT.
- bottom-right quarter: the car seen exactly from the REAR.
All four views: strictly orthographic (no perspective at all, no three-quarter angle), the same car at the same scale in every view, each view centred in its quarter and filling most of it, with a clear gap between the views. The background of the whole image is a perfectly flat, solid, pure magenta (#FF00FF): no floor, no ground shadow, no reflection, no gradient, no grid lines, no labels. Soft, even studio lighting from the front-top, realistic photographic rendering, crisp edges, wheels and tyres clearly visible in the side view, windows dark tinted glass.

Images to make (file names exact):
1. car-sedan.png: a modern four-door family saloon, painted plain light silver-grey (solid paint, no stripes), headlights and red tail lights switched on.
2. car-hatch.png: a compact five-door hatchback, painted plain light silver-grey, headlights and red tail lights switched on.
3. car-suv.png: a mid-size five-door SUV, taller, roof rails, painted plain light silver-grey, headlights and red tail lights switched on.
4. car-van.png: a boxy city delivery van with a high roof and no side windows behind the front doors, painted plain light silver-grey, headlights and red tail lights switched on.
5. car-taxi.png: a four-door saloon taxi with an original livery: bright yellow body, a thin black-and-white chequered band along the sides, a small plain white roof sign with no text on it, headlights and red tail lights on.
6. car-police.png: a four-door police patrol saloon with an original livery: white body with dark navy-blue doors and bonnet panels, a slim roof light bar with red and blue lamps, black push bar on the front, NO words, badges or crests anywhere, headlights and red tail lights on.

When done, reply with: the full path of every image file the tool saved, one per line, and any image you could not make and why.
