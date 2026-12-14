# Рилс ДОДО v1 (ru): дубль dodo5. Хук на весь экран, дальше сверху top.html (сцены по словам), снизу лицо.
# python build.py → ../dodo_v1.mp4
import json, subprocess, os, re
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
SRC, OUT, TOP_H, FACE_Y = 'dodo5_dubl1.mp4', '../dodo_v1.mp4', 740, 300
os.makedirs('tmp', exist_ok=True)
W = [x for x in json.load(open('stt.json', encoding='utf-8'))['words'] if x['type'] == 'word']
txt = lambda i: W[i]['text'].strip('.,:;«»—!?').lower()
cut = {i for i, x in enumerate(W) if x['text'].endswith('--')}
i0 = next(i for i in range(len(W)) if txt(i) == 'фразу')            # «фразу „я дам“» — звучит двусмысленно
cut |= {i0, i0 + 1, i0 + 2}
segs, cur = [], []
for i, x in enumerate(W):
    if i in cut:
        if cur: segs.append(cur); cur = []
        continue
    if cur and x['start'] - W[cur[-1]]['end'] > 0.45: segs.append(cur); cur = []
    cur.append(i)
if cur: segs.append(cur)
spans = []
for s in segs:
    a, b = s[0], s[-1]
    st = max(W[a]['start'] - 0.08, W[a - 1]['end'] if a > 0 else 0)
    en = min(W[b]['end'] + 0.14, W[b + 1]['start'] if b + 1 < len(W) else W[b]['end'] + 0.3)
    spans.append((st, en, s))
newt, t0 = {}, 0.0
for st, en, s in spans:
    for i in s: newt[i] = (W[i]['start'] - st + t0, W[i]['end'] - st + t0)
    t0 += en - st
D = t0
fc = ''.join(f"[0:v]trim={st:.3f}:{en:.3f},setpts=PTS-STARTPTS,fps=30[v{k}];[0:a]atrim={st:.3f}:{en:.3f},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];" for k, (st, en, _) in enumerate(spans))
fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
ff('-i', SRC, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', 'tmp/face_cut.mp4')

def at(word, n=0):
    hits = [i for i in sorted(newt) if txt(i).startswith(word)]
    return newt[hits[n]][0]
S = at('первое') - 0.1
keys = [('Z', 'первое'), ('T', 'второе'), ('R', 'третье'), ('B', 'четв'), ('C', 'пятое'), ('H', 'ещё')]
st = [at(w) - S for _, w in keys] + [D - S]
SC = {k: [round(max(0, st[j] - (0.1 if j else 0)), 3), round(st[j + 1] - st[j], 3)] for j, (k, _) in enumerate(keys)}
json.dump({'SC': SC, 'TOTAL': round(D - S, 3)}, open('sc.json', 'w'))
print('total', round(D, 2), 'split', round(S, 2), SC)
subprocess.run(['node', 'render.js'], check=True)

FIX = {'z.': 'Z.', 'еслиии': 'если', '«додо»,': '«ДОДО»,'}
ws = [(newt[i][0], newt[i][1], FIX.get(W[i]['text'].lower(), W[i]['text'])) for i in sorted(newt)]
chunks, c = [], []
for w in ws:
    c.append(w); t = ' '.join(y[2] for y in c)
    if len(c) >= 3 or len(t) > 16 or w[2][-1:] in '.,:—!?»': chunks.append(c); c = []
if c: chunks.append(c)
def ts(t):
    t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'
ev = []
for k, c in enumerate(chunks):
    a = c[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else c[-1][1] + .4, c[-1][1] + .6)
    t = ' '.join(y[2] for y in c).rstrip('.,:').replace('{', '(').replace('}', ')')
    ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},{"SubFull" if a < S else "SubTop"},,0,0,0,,{t}')
ev.append(f'Dialogue: 2,{ts(0.1)},{ts(S)},Hook,,0,0,0,,5 лайфхаков Pinduoduo для Казахстана')
ass = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubFull,Arial,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,330,1
Style: SubTop,Arial,70,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,8,60,60,775,1
Style: Hook,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HD02E24E0,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'
open('tmp/subs.ass', 'w', encoding='utf-8').write(ass)
fc = (
    f"[0:v]trim=0:{S:.3f},setpts=PTS-STARTPTS[f1];"
    f"[0:v]trim={S:.3f},setpts=PTS-STARTPTS,crop=1080:{1920 - TOP_H}:0:{FACE_Y}[fb];"
    f"[1:v]setpts=PTS-STARTPTS[tp];[tp][fb]vstack=shortest=1[f2];"
    f"[f1][f2]concat=n=2:v=1:a=0,fps=30,format=yuv420p,subtitles=tmp/subs.ass:fontsdir=C\\\\:/Windows/Fonts[v];"
    f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=mono[a]"
)
ff('-i', 'tmp/face_cut.mp4', '-i', 'tmp/top.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
   '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', OUT)
print('ok', round(D, 2), 's')
