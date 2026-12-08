# Рилс «Pinduoduo + Claude»: хук (чужое видео до «Давайте») → Нариман (дубль 2, без «а-а-а» и без «платить не будет»),
# со слов «Сейчас все сидят» — сверху визуалы Pinduoduo (top.html), снизу лицо. python build.py → ../pdd_v1.mp4
import json, subprocess, os, re
FF = subprocess.check_output(['node', '-e', 'console.log(require("C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static"))'], text=True).strip()
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
TOP_H, FACE_Y, HOOK = 740, 420, 6.32
os.makedirs('tmp', exist_ok=True)

W = [x for x in json.load(open('stt2.json', encoding='utf-8'))['words'] if x['type'] == 'word']
cut = set()
for i, x in enumerate(W):
    if re.match(r'^[аэАЭ]-[аэ]', x['text']): cut.add(i)
# «А-а-а, платить он не будет, конечно.»
i0 = next(i for i, x in enumerate(W) if x['text'].startswith('платить'))
for i in range(i0, i0 + 5): cut.add(i)

# куски: подряд идущие оставленные слова, длинные паузы режем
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
# новая шкала времени слов
newt, t0 = {}, 0.0
for st, en, s in spans:
    for i in s: newt[i] = (W[i]['start'] - st + t0, W[i]['end'] - st + t0)
    t0 += en - st
FACE_D = t0
fc = ''.join(f"[0:v]trim={st:.3f}:{en:.3f},setpts=PTS-STARTPTS,fps=30[v{k}];[0:a]atrim={st:.3f}:{en:.3f},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];" for k, (st, en, _) in enumerate(spans))
fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
ff('-i', 'face2.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', 'tmp/face_cut.mp4')

def at(word, n=0):  # новое время n-го вхождения слова
    hits = [i for i, x in enumerate(W) if x['text'].strip('.,«»—').lower().startswith(word.lower()) and i in newt]
    return newt[hits[n]][0]
S = at('Сейчас') - 0.05               # отсюда — сплит
r = lambda x: round(x - S, 3)
a_D, a_A, a_u, a_B, a_C, a_P, a_E, a_H = at('Сейчас'), at('Но', 0), at('есть'), at('Он'), at('сразу'), at('можно', 1), at('выгружать'), at('напиши')
SPLIT_D = FACE_D - S
SC = {'D': [0, r(a_A)], 'A': [r(a_A), r(a_B) - r(a_A), r(a_u) - r(a_A)], 'B': [r(a_B), r(a_C) - r(a_B)], 'C': [r(a_C), r(a_P) - r(a_C)],
      'P': [r(a_P), r(a_E) - r(a_P)], 'E': [r(a_E), 1.8], 'F': [r(a_E) + 1.8, r(a_H) - r(a_E) - 1.8], 'H': [r(a_H), SPLIT_D - r(a_H)]}
json.dump({'SC': SC, 'TOTAL': round(SPLIT_D, 3)}, open('sc.json', 'w'))
print('face', round(FACE_D, 2), 'split from', round(S, 2), SC)
subprocess.run(['node', 'render.js'], check=True)

# субтитры: по 2–3 слова, со сдвигом на хук
FIX = {'Нооо,': 'Но,', 'под': 'в', 'ту': 'одну', '«Pinduoduo»,': '«Пиндодо»,'}
ws = [(newt[i][0], newt[i][1], FIX.get(W[i]['text'], W[i]['text'])) for i in sorted(newt)]
chunks, c = [], []
for w in ws:
    c.append(w); txt = ' '.join(y[2] for y in c)
    if len(c) >= 3 or len(txt) > 16 or w[2][-1:] in '.,:—!?': chunks.append(c); c = []
if c: chunks.append(c)
def ts(t):
    t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'
ev = []
for k, c in enumerate(chunks):
    a = c[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else c[-1][1] + .4, c[-1][1] + .6)
    t = ' '.join(y[2] for y in c).rstrip('.,:').replace('{', '(').replace('}', ')')
    ev.append(f'Dialogue: 1,{ts(a + HOOK)},{ts(b + HOOK)},{"SubFull" if a < S else "SubTop"},,0,0,0,,{t}')
ev.append(f'Dialogue: 2,{ts(0)},{ts(HOOK)},Credit,,0,0,0,,видео: @besk_dg')
ass = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubFull,Arial,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,8,60,60,400,1
Style: SubTop,Arial,70,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,8,60,60,775,1
Style: Credit,Arial,40,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,3,0,9,36,36,60,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'
open('tmp/subs.ass', 'w', encoding='utf-8').write(ass)

fc = (
    f"[0:v]fps=30,setpts=PTS-STARTPTS[h];"
    f"[1:v]trim=0:{S:.3f},setpts=PTS-STARTPTS[f1];"
    f"[1:v]trim={S:.3f},setpts=PTS-STARTPTS,crop=1080:{1920 - TOP_H}:0:{FACE_Y}[fb];"
    f"[2:v]setpts=PTS-STARTPTS[tp];[tp][fb]vstack=shortest=1[f2];"
    f"[h][f1][f2]concat=n=3:v=1:a=0,fps=30,format=yuv420p,subtitles=tmp/subs.ass:fontsdir=C\\\\:/Windows/Fonts[v];"
    f"[1:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[fa];[0:a]aresample=48000[ha];[ha][fa]concat=n=2:v=0:a=1[a]"
)
ff('-i', 'hook/hook_cut.mp4', '-i', 'tmp/face_cut.mp4', '-i', 'tmp/top.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
   '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '../pdd_v1.mp4')
print('ok', round(HOOK + FACE_D, 2), 's')
