# 17.12.2026: хит ДОДО в новом виде — хук лицом во весь экран, дальше визуализация на весь экран (top_full.html),
# лицо маленьким окном справа внизу, субтитры слева от окна. Нарезка и субтитры — из build2.py.
# python build_full.py F1 F2 ...  → ../trial/dodo_<id>.mp4
import json, subprocess, os, sys
from PIL import Image, ImageDraw
from build2 import V, prep, sub_chunks, ts, ff

ROUND = dict(x=700, y=1190, w=330, h=420, r=40, crop=(640, 815, 290, 400))   # прямоугольник со скруглением
CIRCLE = dict(x=650, y=1230, w=380, h=380, r=190, crop=(700, 700, 260, 470))  # круг
F = {
    'F1': dict(base='ruA3', theme='light', pip=ROUND, bar=False),
    'F2': dict(base='ruA', theme='light', pip=CIRCLE, bar=False),
    'F3': dict(base='ruA3', theme='dark', pip=CIRCLE, bar=True),
    'F4': dict(base='ruA2', theme='dark', pip=ROUND, bar=True),
}

def mask(p, path):
    im = Image.new('L', (p['w'], p['h']), 0); d = ImageDraw.Draw(im)
    if p['r'] >= p['w'] // 2: d.ellipse((0, 0, p['w'] - 1, p['h'] - 1), fill=255)
    else: d.rounded_rectangle((0, 0, p['w'] - 1, p['h'] - 1), p['r'], fill=255)
    im.save(path)

def build(fid, frames_only=False):
    c = F[fid]; P = c['pip']
    cfg, ws, S, D, SC = prep(c['base'])
    json.dump({'SC': SC, 'TOTAL': round(D - S, 3), 'LANG': cfg['lang'], 'THEME': c['theme'], 'BAR': c['bar'],
               'PIP': {k: P[k] for k in 'xywhr'}}, open('sc.json', 'w'))
    env = {**os.environ}
    if frames_only: env['ONLY'] = '45'
    subprocess.run(['node', 'render_full.js'], check=True, env=env)
    if frames_only: return
    mask(P, 'tmp/pipmask.png')
    chunks = sub_chunks(ws); ev = []
    for k, ch in enumerate(chunks):
        a = ch[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else ch[-1][1] + .4, ch[-1][1] + .6)
        t = ' '.join(y[2] for y in ch).rstrip('.,:').replace('{', '(').replace('}', ')')
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},{"SubFull" if a < S - 0.01 else "SubSide"},,0,0,0,,{t}')
    ev.append(f'Dialogue: 2,{ts(0.05)},{ts(S)},Hook,,0,0,0,,{cfg["title"]}')
    # субтитры тела — слева от окна лица, низ строки на уровне середины окна
    mr = 1080 - P['x'] + 30; mv = 1920 - (P['y'] + P['h'] // 2 + 60)
    open('tmp/subs_full.ass', 'w', encoding='utf-8').write(f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubFull,Arial,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,330,1
Style: SubSide,Arial,64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,1,50,{mr},{mv},1
Style: Hook,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HD02E24E0,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n')
    cw, chh, cx, cy = P['crop']
    fc = (f"[0:v]trim=0:{S:.3f},setpts=PTS-STARTPTS[f1];"
          f"[0:v]trim={S:.3f},setpts=PTS-STARTPTS,crop={cw}:{chh}:{cx}:{cy},scale={P['w']}:{P['h']},format=yuva420p[pf];"
          f"[2:v]format=gray,scale={P['w']}:{P['h']}[m];[pf][m]alphamerge[pip];"
          f"[1:v]setpts=PTS-STARTPTS[bg];[bg][pip]overlay={P['x']}:{P['y']}:shortest=1[f2];"
          f"[f1][f2]concat=n=2:v=1:a=0,fps=30,format=yuv420p,subtitles=tmp/subs_full.ass:fontsdir=C\\\\:/Windows/Fonts[v];"
          f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=mono[a]")
    out = f'../trial/dodo_{fid}.mp4'
    ff('-i', 'tmp/face_cut.mp4', '-i', 'tmp/full.mp4', '-loop', '1', '-i', 'tmp/pipmask.png', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out)
    print(fid, 'ok', round(D, 1), 's, hook', round(S, 2), flush=True)

if __name__ == '__main__':
    args = sys.argv[1:]; frames = '--frames' in args; args = [a for a in args if a != '--frames']
    for f in (args or list(F)): build(f, frames)
