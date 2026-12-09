# Рилс «Компании с удалёнкой» (лид-магнит next-round.me, CTA «+»).
# python build.py → ../trial/nr_t{B,C,D}.mp4
# B: целиком ×1.15; C: с «В итоге…700 компаний» + плашка ×1.2; D: то же ×1.3
import json, subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
os.makedirs('tmp', exist_ok=True); os.makedirs('../trial', exist_ok=True)
W = [x for x in json.load(open('stt.json', encoding='utf-8'))['words'] if x['type'] == 'word']
CUT = {39, 40, 41, 69, 73, 83}            # «Ну, в общем,» и «а,»
SPLIT = (27, 84)                          # от «Я все эти компании» до «релоцироваться» — сверху сайт
KEYS = 'удалёнка · релокация · вакансии · работа за рубежом · IT'
FIX = {'удаленку': 'удалёнку', 'удаленными': 'удалёнными', 'нашел': 'нашёл', 'все': 'всё'}

def build(name, first, speed, hook):
    segs, cur = [], []
    for i, x in enumerate(W):
        if i < first: continue
        if i in CUT:
            if cur: segs.append(cur); cur = []
            continue
        if cur and x['start'] - W[cur[-1]]['end'] > 0.4: segs.append(cur); cur = []
        cur.append(i)
    segs.append(cur)
    spans, newt, t0 = [], {}, 0.0
    for s in segs:
        a, b = s[0], s[-1]
        st = max(W[a]['start'] - 0.08, W[a - 1]['end'] if a > 0 else 0)
        en = min(W[b]['end'] + 0.12, W[b + 1]['start'] if b + 1 < len(W) else W[b]['end'] + 0.5)
        spans.append((st, en))
        for i in s: newt[i] = ((W[i]['start'] - st + t0) / speed, (W[i]['end'] - st + t0) / speed)
        t0 += en - st
    D = t0 / speed
    fc = ''.join(f"[0:v]trim={st:.3f}:{en:.3f},setpts=PTS-STARTPTS[v{k}];[0:a]atrim={st:.3f}:{en:.3f},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];" for k, (st, en) in enumerate(spans))
    fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[vc][ac];'
    fc += f'[vc]setpts=PTS/{speed},fps=30,scale=1080:1964:flags=lanczos,unsharp=5:5:0.6,split[f1][f2];[ac]atempo={speed},loudnorm=I=-14:TP=-1.5[a];'
    s0 = newt[max(SPLIT[0], first)][0] - 0.1; s1 = newt[SPLIT[1]][1] + 0.2
    fc += f'[f1]crop=1080:1920:0:22[full];[f2]crop=1080:1060:0:300[bot];'
    fc += f"[1:v]fps=30,crop=1080:860:0:'min(max(0,(t-{s0+1.2:.2f})*230),7140)'[site];[site][bot]vstack[splt];"
    fc += f"[full][splt]overlay=0:0:enable='between(t,{s0:.2f},{s1:.2f})'[v0];"
    ass = make_ass(newt, D, (s0, s1), hook)
    open('tmp/subs.ass', 'w', encoding='utf-8').write(ass)
    fc += '[v0]subtitles=tmp/subs.ass[v]'
    ff('-i', 'me.mp4', '-loop', '1', '-t', f'{D:.2f}', '-i', '../fr/site_full.png', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-t', f'{D:.2f}', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', f'../trial/{name}.mp4')
    print(name, round(D, 2))

def ts(t):
    t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'

def make_ass(newt, D, split, hook):
    ws = [(newt[i][0], newt[i][1], FIX.get(W[i]['text'], W[i]['text'])) for i in sorted(newt)]
    chunks, c = [], []
    for w in ws:
        c.append(w); txt = ' '.join(y[2] for y in c)
        if len(c) >= 3 or len(txt) > 16 or w[2][-1:] in '.,:!?': chunks.append(c); c = []
    if c: chunks.append(c)
    ev = []
    for k, c in enumerate(chunks):
        a = c[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else D, c[-1][1] + .6)
        t = ' '.join(y[2] for y in c).rstrip('.,:')
        st = 'Mid' if split[0] <= a < split[1] else 'Sub'
        if 'плюс' in t: t = t.replace('плюс', '{\\c&H00D7FF&}плюс{\\c&HFFFFFF&}')
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},{st},,0,0,0,,{t}')
    if hook: ev.append(f'Dialogue: 2,{ts(0)},{ts(2.6)},Hook,,0,0,0,,{hook}')
    plus = next(y[0] for y in ws if y[2].startswith('плюс'))
    ev.append(f'Dialogue: 3,{ts(plus)},{ts(D)},Plus,,0,0,0,,{{\\fad(120,0)\\t(0,180,\\fscx120\\fscy120)\\t(180,360,\\fscx100\\fscy100)}}+')
    ev.append(f'Dialogue: 0,{ts(0)},{ts(D)},Keys,,0,0,0,,{KEYS}')
    return """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Arial,76,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,560,1
Style: Mid,Arial,66,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,8,60,60,880,1
Style: Hook,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HC0000000,-1,0,0,0,100,100,0,0,3,18,0,8,70,70,260,1
Style: Plus,Arial,300,&H0000D7FF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,12,0,8,0,0,180,1
Style: Keys,Arial,30,&H90FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,40,40,60,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'

build('nr_tB', 0, 1.15, '')
build('nr_tC', 20, 1.2, '700 компаний\\Nс удалёнкой')
build('nr_tD', 20, 1.3, '700 компаний\\Nс удалёнкой')
