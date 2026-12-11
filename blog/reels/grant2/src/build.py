# Рилс «Гранты — коротко» (11.12.2026, суфлёр grant2, дубль 3): паузы вырезаны, экран пополам —
# сверху визуалы (top.html: $300 000 + Microsoft/Google/Astana Hub, сотни программ, страница /startups/, «грант» в комментариях), снизу лицо.
# python build.py → ../grant2_v1.mp4
import json, subprocess, os, re
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
TOP_H, FACE_Y = 740, 300
os.makedirs('tmp', exist_ok=True)
W = [x for x in json.load(open('stt.json', encoding='utf-8'))['words'] if x['type'] == 'word']
segs, cur = [], []
for i, x in enumerate(W):
    if cur and x['start'] - W[cur[-1]]['end'] > 0.45: segs.append(cur); cur = []
    cur.append(i)
segs.append(cur)
spans = []
for s in segs:
    a, b = s[0], s[-1]
    st = max(W[a]['start'] - 0.08, W[a - 1]['end'] if a > 0 else 0)
    en = min(W[b]['end'] + 0.14, W[b + 1]['start'] if b + 1 < len(W) else W[b]['end'] + 0.35)
    spans.append((st, en))
newt, t0 = {}, 0.0
for (st, en), s in zip(spans, segs):
    for i in s: newt[i] = (W[i]['start'] - st + t0, W[i]['end'] - st + t0)
    t0 += en - st
TOTAL = round(t0, 3)
def at(w, n=0): return round(newt[[i for i, x in enumerate(W) if x['text'].strip('.,«»—').lower().startswith(w)][n]][0], 3)
T = dict(ya=at('я'), v300=at('300'), tysyach=at('тысяч'), dollarov=at('долларов'), chtoby=at('чтобы') - .1, sotni=at('сотни'), grantov=at('грантов'),
         akselerator=at('акселератор'), invest=at('инвестфонд'), sostavil=at('составил') - .1, spisok=at('список'), gid=at('гид'),
         esli=at('если') - .1, proekt=at('проект'), startap=at('стартап', 1), ideyu=at('идею'), napishi=at('напиши') - .1, slovo=at('слово'), podelyus=at('поделюсь'))
json.dump({'T': T, 'TOTAL': TOTAL}, open('tmp/t.json', 'w')); print(T, TOTAL)
fc = ''.join(f"[0:v]trim={st:.3f}:{en:.3f},setpts=PTS-STARTPTS,fps=30[v{k}];[0:a]atrim={st:.3f}:{en:.3f},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];" for k, (st, en) in enumerate(spans))
fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
ff('-i', 'dubl3.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', 'tmp/face_cut.mp4')
subprocess.run(['node', 'render.js'], check=True)
# субтитры по 2–3 слова — на груди, под лицом
ws = [(newt[i][0], newt[i][1], W[i]['text']) for i in sorted(newt)]
chunks, c = [], []
for w in ws:
    c.append(w); txt = ' '.join(y[2] for y in c)
    if len(c) >= 3 or len(txt) > 16 or w[2][-1:] in '.,:—!?': chunks.append(c); c = []
if c: chunks.append(c)
def ts(t): t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'
ev = []
for k, c in enumerate(chunks):
    a = c[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else c[-1][1] + .4, c[-1][1] + .6)
    ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},Sub,,0,0,0,,' + ' '.join(y[2] for y in c).rstrip('.,:').replace('300 тысяч', '300 000'))
open('tmp/subs.ass', 'w', encoding='utf-8').write("""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Arial,70,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,8,60,60,1330,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n')
fc = (f"[0:v]crop=1080:{1920 - TOP_H}:0:{FACE_Y},setpts=PTS-STARTPTS[fb];[1:v]setpts=PTS-STARTPTS[tp];[tp][fb]vstack=shortest=1,fps=30,format=yuv420p,"
      f"subtitles=tmp/subs.ass:fontsdir=C\\\\:/Windows/Fonts[v];[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo[a]")
ff('-i', 'tmp/face_cut.mp4', '-i', 'tmp/top.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
   '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '../grant2_v1.mp4')
print('ok', TOTAL)
