"""Render the README images and walkthrough. See ../docs/media.md."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps

import math
import tempfile
import wave
from array import array
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs" / "assets"
SHOTS = ROOT / "target" / "captures"

GOLD, PAPER, INK, MOSS = "#efbb69", "#fff0cd", "#1d1916", "#a5ceb0"
LINE = "#705239"
BOLD, SANS, MONO = "georgiab.ttf", "calibri.ttf", "consolab.ttf"
NEAREST = Image.Resampling.NEAREST


def label(im, x, y, text, size, color=PAPER, font=SANS, anchor="lt"):
    face = ImageFont.truetype(font, size)
    pen = ImageDraw.Draw(im)
    box = pen.textbbox((x, y), text, font=face, anchor=anchor)
    assert box[0] >= 0 and box[2] <= im.width and box[3] <= im.height, text
    pen.text((x, y), text, color, face, anchor=anchor)


def plate(w, h):
    im = Image.new("RGB", (w, h), INK)
    d = ImageDraw.Draw(im)
    for x in range(0, w, 48):
        d.line((x, 0, x, h), "#29221c")
    for y in range(0, h, 48):
        d.line((0, y, w, y), "#29221c")
    d.rectangle((22, 22, w-23, h-23), outline=LINE, width=2)
    for x in (22, w-23):
        for y in (22, h-23):
            d.polygon([(x-7,y),(x,y-7),(x+7,y),(x,y+7)], GOLD)
    return im


def stamp(im, name, x, y, width):
    sprite = shots[name].convert("RGBA")
    sprite = sprite.crop(sprite.getbbox())
    sprite = sprite.resize((width, round(sprite.height * width / sprite.width)), NEAREST)
    im.paste(sprite, (x, y), sprite)


def frame(im, shot, box):
    x,y,r,b = box
    ImageDraw.Draw(im).rectangle((x-4,y-4,r+3,b+3), outline=GOLD, width=2)
    im.paste(ImageOps.fit(shot, (r-x, b-y), method=Image.Resampling.LANCZOS), (x,y))


def graphics():
    banner = plate(1600, 510)
    scene = ImageOps.fit(shots["scene"], (850, 446), method=NEAREST)
    fade = Image.linear_gradient("L").rotate(90).resize(scene.size).point(lambda v: min(255, v*4))
    banner.paste(scene, (718,32), fade)
    stamp(banner, "spyglass", 75, 83, 100)
    label(banner, 197, 84, "SeedScope", 94, PAPER, BOLD)
    label(banner, 82, 249, "Find your next world.", 54, PAPER, BOLD)
    label(banner, 82, 342, "Search by biome, structure and distance.", 38)
    label(banner, 82, 421, "MINECRAFT  /  JAVA EDITION", 27, GOLD, MONO)
    banner.save(DOCS / "hero-banner.png", optimize=True)

    grid = plate(1600, 800)
    label(grid, 72, 67, "A field guide to seed 2120", 60, PAPER, BOLD)
    label(grid, 1518, 85, "JAVA 1.21.4", 32, GOLD, MONO, "rt")
    frame(grid, shots["dark"], (75,182,903,757))
    rows = [
        ("01", "Set the search area", "Look for two witch huts within", "512 blocks of the target."),
        ("02", "Check the terrain", "Both hut centers lie in swamp.", "Read their X and Z on the map."),
        ("03", "Compare distances", "The AFK candidate at −96, −360 is", "108.8 blocks from each hut center."),
    ]
    for i, (num,title,a,b) in enumerate(rows):
        y = 187+i*201
        label(grid,963,y+4,num,32,GOLD,MONO)
        label(grid,1021,y,title,40,PAPER,BOLD)
        label(grid,1021,y+65,a,33)
        label(grid,1021,y+109,b,33)
        if i < 2:
            ImageDraw.Draw(grid).line((965,y+170,1520,y+170),LINE,2)
    grid.save(DOCS / "features-bento.png", optimize=True)
    shots["light"].convert("RGB").save(DOCS / "ui-showcase.png", optimize=True)

    diagram = plate(1600, 724)
    label(diagram, 74, 68, "How a seed becomes a match", 59, PAPER, BOLD)
    d = ImageDraw.Draw(diagram)
    for i, (name, engine, notes) in enumerate([
        ("Browser", "Web Workers", "Rust via WebAssembly"),
        ("Native app", "Local API", "Rust with Rayon"),
        ("Command line", "Native CLI", "Rust with Rayon"),
    ]):
        x = 80+i*500
        d.rectangle((x,186,x+440,400), "#29251e", LINE, 2)
        label(diagram,x+26,215,name,38,PAPER,BOLD)
        label(diagram,x+26,284,engine,33,GOLD,MONO)
        label(diagram,x+26,337,notes,32)
        d.line((x+220,400,x+220,457), GOLD, 3)
    d.line((300,457,1300,457), GOLD, 3)
    d.line((800,457,800,502), GOLD, 3)
    d.polygon([(787,490),(800,507),(813,490)],GOLD)
    d.rectangle((80,511,1520,647), "#22392d", MOSS, 2)
    label(diagram,800,534,"Shared Rust evaluator",40,PAPER,BOLD,"mt")
    label(diagram,800,594,"Apply the recipe at one target. Check biome data with Cubiomes when required.",34,PAPER,SANS,"mt")
    diagram.save(DOCS / "pipeline-architecture.png", optimize=True)


def score(path):
    """Four beats per bar, two bars per scene, with a plucked bell over a soft bass."""
    rate = 44100
    samples = [0.] * (20 * rate)

    def note(start, midi, level, decay):
        omega = math.tau * 440 * 2 ** ((midi - 69) / 12)
        offset = round(start * rate)
        for i in range(min(len(samples) - offset, int(4 * decay * rate))):
            t = i / rate
            phase = omega * t
            attack = min(1, t / .008)
            tone = math.sin(phase) + .24 * math.sin(2.004 * phase) + .08 * math.sin(3 * phase)
            samples[offset + i] += level * attack * math.exp(-t / decay) * tone

    bars = [
        (50, [69, 74, 78, 81]), (45, [76, 73, 69]),
        (47, [71, 74, 78, 83]), (43, [79, 78, 74]),
        (40, [71, 76, 79, 83]), (45, [81, 76, 73]),
        (43, [74, 79, 83, 86]), (50, [81, 78, 74]),
        (45, [76, 73, 69, 76]), (38, [74, 78, 81]),
    ]
    for bar, (root, melody) in enumerate(bars):
        note(bar * 2, root, .24, .64)
        note(bar * 2 + 1, root + 7, .12, .46)
        for beat, pitch in zip([0, .5, .75, 1.5], melody):
            note(bar * 2 + beat, pitch, .19, .35)
    with wave.open(str(path), "wb") as output:
        output.setparams((1, 2, rate, 0, "NONE", "NONE"))
        output.writeframes(array("h", (round(v * 30000) for v in samples)).tobytes())


def movie(music):
    chapters = [
        ("dark", "Midnight Scope", "Two huts.\nOne seed.", "Explore seed 2120 on the\nJava 1.21.4 biome map."),
        ("scan", "Search", "Scan the\nrange.", "A 1,000,000-seed scan\nin progress."),
        ("results", "Results", "Check the\nmatches.", "A separate run across\n10,000 seeds."),
        ("comparison", "Compare", "Keep 2120\nin view.", "Seed 2142’s farthest hut\nis 8.6 blocks closer to AFK."),
        ("about", "SeedScope", "Find your\nnext world.", "Java 1.21.1–26.4+"),
    ]
    frames = []
    for i,(key,chapter,title,copy) in enumerate(chapters):
        im = plate(1920,1080)
        stamp(im,"spyglass",72,100,80)
        label(im,167,102,"SeedScope",68,PAPER,BOLD)
        label(im,78,315,f"0{i+1}  /  {chapter}",37,GOLD,MONO)
        for j, line in enumerate(title.splitlines()):
            label(im,74,420+j*102,line,78,PAPER,BOLD)
        for j, line in enumerate(copy.splitlines()):
            label(im,78,708+j*59,line,39)
        frame(im,shots[key],(590,95,1872,985))
        frames.append(im)
    tiny = [f.resize((960,540),Image.Resampling.LANCZOS).quantize(256) for f in frames]
    tiny[0].save(DOCS / "demo.gif", save_all=True, append_images=tiny[1:], duration=3500, loop=0, disposal=2)

    cmd = ["ffmpeg","-hide_banner","-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgb24",
           "-s","1920x1080","-r","30","-i","pipe:0","-i",str(music),"-af",
           "volume=0.28,afade=t=in:d=0.5,afade=t=out:st=18:d=2","-t","20","-c:a","aac",
           "-c:v","libx264","-threads","4","-crf","17","-pix_fmt","yuv420p","-movflags","+faststart",str(DOCS / "walkthrough.mp4")]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as proc:
        for i,im in enumerate(frames):
            for n in range(120):
                f = im.copy()
                if i and n < 16:
                    t = n / 16
                    edge = round(1920*t*t*(3-2*t))
                    f.paste(frames[i-1].crop((edge,0,1920,1080)),(edge,0))
                    ImageDraw.Draw(f).line((edge,0,edge,1080),GOLD,6)
                ImageDraw.Draw(f).line((25,1057,25+1870*(120*i+n)/599,1057),GOLD,4)
                proc.stdin.write(f.tobytes())
        proc.stdin.close()
        if proc.wait():
            raise SystemExit("FFmpeg failed")


if __name__ == "__main__":
    if not SHOTS.is_dir():
        raise SystemExit("Run node scripts/capture-workshop.mjs first.")
    DOCS.mkdir(parents=True, exist_ok=True)
    keys = ("dark", "light", "scan", "results", "comparison", "about", "scene", "spyglass")
    shots = {key: Image.open(SHOTS / f"{key}.png") for key in keys}
    for name in ("comparison.png", "living-world-scope.png", "living-world-phone.png"):
        shutil.copyfile(SHOTS / name, DOCS / name)
    graphics()
    with tempfile.TemporaryDirectory() as folder:
        music = Path(folder) / "workshop.wav"
        score(music)
        movie(music)
