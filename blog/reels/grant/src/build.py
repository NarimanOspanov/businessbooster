# Рилс «Гранты на стартап» (дубль 3, суфлёр grant): вырезаем повтор вступления, «иии», «а-а-а», длинные паузы;
# 4 пробных варианта с разным началом. python build.py → ../trial/gr_t{A..D}.mp4
import json, subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC = 'dubl3.mp4'
W = [x for x in json.load(open('stt.json', encoding='utf-8'))['words'] if x['type'] == 'word']
END = 61.75
CUTS = [(33.80, 34.36), (44.30, 44.85)]  # «иии», «а-а-а»
BODY = (14.80, END)                      # «Гранты и инвестиции…» → конец
OPEN = {
    'A': [(3.70, 8.55), (12.74, 14.45)],  # «…не беда, есть решение. Я расскажу, где их найти.»
    'B': [(9.50, 14.45)],                 # «Если у тебя есть идея, стартап или бизнес…»
    'C': [],                              # сразу с «Я сам предприниматель…» (тело с 19.10)
    'D': [(3.70, 8.55), (12.74, 14.45)],  # как A, но быстрее и крупнее
}
# короткие (10.12): сразу «Я привлёк…» → «перебрал сотни программ» → призыв
SHORT = {
    'E': [(19.10, 28.05), (37.60, 44.28), (54.50, END)],   # ~22 с: 300K, из них 200K от Microsoft и Google → список → ГРАНТ + перешли другу
    'F': [(19.10, 23.55), (37.60, 41.62), (54.50, 57.75)], # ~12 с: 300K → список → ГРАНТ
}
V = {  # id: (скорость, зум, заголовок на первые 3 с)
    'A': (1.00, 1.12, 'Где найти деньги\\Nна свой стартап'),
    'B': (1.00, 1.12, 'Гранты и инвестиции\\Nдля твоей идеи'),
    'C': (1.00, 1.12, '$300 000 на стартап:\\Nкак я их привлёк'),
    'D': (1.07, 1.20, '100+ грантов, фондов\\Nи акселераторов'),
    'E': (1.05, 1.16, 'Как я привлёк\\N$300 000 на стартап'),
    'F': (1.05, 1.16, 'Лучшие гранты и фонды\\Nдля стартапа — списком'),
}
import sys
ONLY = set(sys.argv[1:])
KEYS = 'гранты · стартап · инвестиции · акселератор · венчурный фонд · Astana Hub · бизнес · Казахстан · финансирование'

def squeeze(segs, maxgap=0.32):
    """режем паузы между словами длиннее maxgap и вырезаем CUTS"""
    out = []
    for a, b in segs:
        pts = [a]
        ws = [x for x in W if a <= x['start'] < b]
        for p, q in zip(ws, ws[1:]):
            if q['start'] - p['end'] > maxgap + 0.1:
                pts += [p['end'] + maxgap / 2, q['start'] - maxgap / 2]
        for c0, c1 in CUTS:
            if a < c0 < b: pts += [c0, c1]
        pts.append(b); pts.sort()
        out += [(pts[i], pts[i + 1]) for i in range(0, len(pts), 2) if pts[i + 1] - pts[i] > 0.05]
    return out

def ts(t):
    t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'

HEAD = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,Arial,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,420,1
Style: Title,Arial,70,&H00000000,&H00000000,&H0000D7FF,&H0000D7FF,-1,0,0,0,100,100,0,0,3,20,0,8,60,60,230,1
Style: Cta,Arial,70,&H00000000,&H00000000,&H0000D7FF,&H0000D7FF,-1,0,0,0,100,100,0,0,3,20,0,8,60,60,230,1
Style: Keys,Arial,30,&H70FFFFFF,&H70FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
os.makedirs('../trial', exist_ok=True); os.makedirs('tmp', exist_ok=True)
for k, (sp, z, title) in V.items():
    if ONLY and k not in ONLY: continue
    segs = squeeze(SHORT[k]) if k in SHORT else squeeze(OPEN[k] + [(19.10 if k == 'C' else BODY[0], BODY[1])])
    # новое время для каждого слова
    mp, t0 = [], 0.0
    for a, b in segs: mp.append((a, b, t0)); t0 += b - a
    dur = t0 / sp
    def nt(t):
        for a, b, o in mp:
            if a <= t <= b: return (o + t - a) / sp
        return None
    words = [(nt(x['start']), nt(x['end']), x['text']) for x in W]
    words = [w for w in words if w[0] is not None and w[1] is not None]
    chunks, cur = [], []
    for w in words:
        cur.append(w); txt = ' '.join(y[2] for y in cur)
        if len(cur) >= 3 or len(txt) > 16 or w[2][-1:] in '.,:—!?': chunks.append(cur); cur = []
    if cur: chunks.append(cur)
    ev = ['Dialogue: 0,0:00:00.00,0:05:00.00,Keys,,0,0,0,,' + KEYS,
          f'Dialogue: 2,0:00:00.00,0:00:03.00,Title,,0,0,0,,{{\\fad(0,250)}}{title}']
    for i, c in enumerate(chunks):
        a = c[0][0]; b = chunks[i + 1][0][0] if i + 1 < len(chunks) else c[-1][1] + 0.4
        b = min(b, c[-1][1] + 0.5)
        t = ' '.join(y[2] for y in c).rstrip('.,:—').replace('«грант»', '«ГРАНТ»').replace('Astana Hub', 'Astana Hub')
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},Sub,,0,0,0,,{t}')
    cta = nt(54.55)
    ev.append(f'Dialogue: 2,{ts(cta)},{ts(dur)},Cta,,0,0,0,,{{\\fad(150,0)}}Пиши «ГРАНТ»\\Nв комментариях ↓')
    open(f'tmp/{k}.ass', 'w', encoding='utf-8').write(HEAD + '\n'.join(ev) + '\n')
    # склейка кусков
    vparts = ''.join(f"[0:v]trim={a}:{b},setpts=PTS-STARTPTS[v{i}];[0:a]atrim={a}:{b},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st={b - a - 0.02:.3f}:d=0.02[a{i}];" for i, (a, b) in enumerate(segs))
    n = len(segs)
    fc = (vparts + ''.join(f'[v{i}][a{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=1[cv][ca];'
          f'[cv]fps=30,scale=iw*{z}:ih*{z},crop=1080:1920:(iw-1080)/2:(ih-1920)*0.45,setpts=PTS/{sp},'
          f'eq=brightness=0.02:gamma=1.04,format=yuv420p,subtitles=tmp/{k}.ass:fontsdir=C\\\\:/Windows/Fonts[v];'
          f'[ca]{"atempo=" + str(sp) + "," if sp != 1 else ""}highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11[a]')
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', SRC, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
                    '-map_metadata', '-1', '-movflags', '+faststart', f'../trial/gr_t{k}.mp4'], check=True)
    print('ok', k, round(dur, 1), 's')
