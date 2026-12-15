# Рилс СТАЖ «Outreachy — $7000 за удалённую стажировку» (дубли суфлёра stjh/stj/stjcta 15.12.2026, 720×1280 ~29 fps → 1080×1920).
# Низ — лицо, верх — свои карточки top_stj.html, сцены переключаются по словам (SCENES). Код из blog/reels/zakaz/src/build.py.
# python stt.py <дубль> ru → <дубль>.json;  python build.py A B C D → ../trial/out_<id>.mp4
import json, subprocess, os, sys, re
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
TOP_H, FACE_Y = 740, 300
T = os.environ.get('T', 'tmpo')   # своя временная папка: в src параллельно собирались другие варианты
os.makedirs('../trial', exist_ok=True); os.makedirs(T, exist_ok=True)
J = {}
def words(n):
    if n not in J: J[n] = [x for x in json.load(open(n + '.json', encoding='utf-8'))['words'] if x['type'] == 'word']
    return J[n]
# клип = (дубль, первое слово, последнее слово, вырезать слова)
BODY = [('stj_d1', 0, 70, set())]
CTA = [('stjcta_d1', 0, 28, set())]
V = {
    'A': dict(lang='ru', sc='o', hook=[('stjh_d1', 0, 14, set())], body=BODY + CTA, title='$7 000 за стажировку.\\NУдалённо'),
    'B': dict(lang='ru', sc='o', hook=[('stjh_d1', 15, 25, set())], body=BODY + CTA, title='$7 000 за стажировку —\\Nне только программистам'),
    'C': dict(lang='ru', sc='o', hook=[('stjh_d1', 26, 39, set())], body=BODY + CTA, title='Опыта ноль?\\NВот платная стажировка'),
    'D': dict(lang='ru', sc='o', hook=[('stjh_d1', 40, 54, set())], body=BODY + CTA, title='Без опыта —\\N$7 000 за стажировку'),
}
# (сцена, регэксп первого слова, номер на плашке)
SCENES = {
    'o': [('O', r'^называется$', None), ('R', r'^три$', None), ('M', r'^за$', None), ('C', r'^код$', None), ('I', r'^программа$', None),
          ('T', r'^наборы$', None), ('H', r'^напиши$', None), ('G', r'^вакансии$', None)],
}
FIX = [(r'^тыщ$', 'тысяч'), (r'^«?[Сс]таж»?(,?)$', r'«СТАЖ»\1'), (r'^Outreachy', 'Outreachy')]

def build(vid):
    cfg = V[vid]; clips = cfg['hook'] + cfg['body']
    spans = []                                  # (файл, st, en, [(текст, start, end)], хук?)
    for ci, (f, a, b, cut) in enumerate(clips):
        W = words(f); cur = []
        def flush():
            if not cur: return
            i0, i1 = cur[0], cur[-1]
            st = max(W[i0]['start'] - 0.08, W[i0 - 1]['end'] if i0 > 0 else 0)
            en = min(W[i1]['end'] + 0.14, W[i1 + 1]['start'] if i1 + 1 < len(W) else W[i1]['end'] + 0.3)
            spans.append((f, st, en, [(W[i]['text'], W[i]['start'], W[i]['end']) for i in cur], ci < len(cfg['hook'])))
        for i in range(a, b + 1):
            if i in cut or W[i]['text'].endswith('--'):
                flush(); cur = []; continue
            if cur and W[i]['start'] - W[cur[-1]]['end'] > 0.45: flush(); cur = []
            cur.append(i)
        flush()
    ws, t0, S = [], 0.0, None
    for f, st, en, wl, is_hook in spans:
        if not is_hook and S is None: S = t0
        for tx, a, b in wl: ws.append((a - st + t0, b - st + t0, tx))
        t0 += en - st
    D = t0
    fc, args = '', []
    for k, (f, st, en, _, _) in enumerate(spans):
        args += ['-ss', f'{st:.3f}', '-to', f'{en:.3f}', '-i', f + '.mp4']
        fc += (f"[{k}:v]setpts=PTS-STARTPTS,scale=1080:1920,setsar=1,fps=30[v{k}];"
               f"[{k}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=mono,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];")
    fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
    ff(*args, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', T + '/face_cut.mp4')
    low = lambda t: t.strip('.,:;«»—!?').lower()
    st, num, j = [], {}, 0
    for key, rx, n in SCENES[cfg['sc']]:        # сцены по порядку: каждая ищется после предыдущей
        hit = next((k for k in range(j, len(ws)) if ws[k][0] >= S - 0.05 and re.search(rx, low(ws[k][2]))), None)
        if hit is None: raise SystemExit(f'{vid}: нет слова для сцены {key}')
        j = hit + 1; st.append((key, ws[hit][0] - S))
        if n: num[key] = n
    st[0] = (st[0][0], 0.0)
    SC = {k: [round(t, 3), round((st[i + 1][1] if i + 1 < len(st) else D - S) - t, 3)] for i, (k, t) in enumerate(st)}
    json.dump({'SC': SC, 'NUM': num, 'TOTAL': round(D - S, 3), 'LANG': cfg['lang']}, open(T + '/sc.json', 'w'))
    subprocess.run(['node', 'render.js'], check=True, env={**os.environ, 'TOP': 'top_stj.html', 'T': T})
    def fix(t):
        for a, b in FIX: t = re.sub(a, b, t)
        return t
    ws2 = []
    for a, b, t in ws:                          # одиночное тире — к предыдущему слову, чтобы не висело отдельным субтитром
        if t.strip() in ('—', '-') and ws2: ws2[-1] = (ws2[-1][0], ws2[-1][1], ws2[-1][2] + ' —')
        else: ws2.append((a, b, fix(t)))
    chunks, c = [], []
    for w in ws2:
        c.append(w); t = ' '.join(y[2] for y in c)
        if len(c) >= 3 or len(t) > 16 or w[2][-1:] in '.,:—!?»': chunks.append(c); c = []
    if c: chunks.append(c)
    def ts(t):
        t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'
    ev = []
    for k, c in enumerate(chunks):
        a = c[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else c[-1][1] + .4, c[-1][1] + .6)
        t = ' '.join(y[2] for y in c).rstrip('.,:').replace('{', '(').replace('}', ')')
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},{"SubFull" if a < S - 0.01 else "SubBox"},,0,0,0,,{t}')
    ev.append(f'Dialogue: 2,{ts(0.05)},{ts(S)},Hook,,0,0,0,,{cfg["title"]}')
    ass = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubFull,Arial,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,260,1
Style: SubBox,Arial,70,&H00FFFFFF,&H00FFFFFF,&H003A1517,&H003A1517,-1,0,0,0,100,100,0,0,3,16,0,2,70,70,300,1
Style: SubTop,Arial,70,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,8,60,60,775,1
Style: Hook,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HD02E24E0,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'
    open(T + '/subs.ass', 'w', encoding='utf-8').write(ass)
    # 15.12 поздно: хук — лицо на весь экран; тело и CTA — только голос, на весь экран карточки top_stj.html (1080×1920)
    fc = (f"[0:v]trim=0:{S:.3f},setpts=PTS-STARTPTS[f1];"
          f"[1:v]setpts=PTS-STARTPTS,scale=1080:1920,setsar=1,trim=0:{D - S:.3f}[f2];"
          f"[f1][f2]concat=n=2:v=1:a=0,fps=30,format=yuv420p,subtitles={T}/subs.ass:fontsdir=C\\\\:/Windows/Fonts[v];"
          f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=mono[a]")
    out = f'../trial/out_{vid}.mp4'
    ff('-i', T + '/face_cut.mp4', '-i', T + '/top.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out)
    print(vid, 'ok', round(D, 1), 's, hook', round(S, 2), SC, flush=True)

for v in (sys.argv[1:] or list(V)): build(v)
