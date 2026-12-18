# СТАЖ, вторая волна (16.12.2026): A12/B12 (карточки на весь экран, ×1.2) за сутки дали 0 просмотров.
# Новые варианты отличаются по всему ролику, а не только хуком:
#   E — «лицо целиком»: говорящая голова весь ролик, джамп-каты с наездом (punch-in) на каждой фразе, хук C, ×1.15
#   F — «сплит»: хук — лицо на весь экран, дальше карточки сверху + лицо снизу, хук D, ×1.1
#   G — короткий ~25 с: холодный старт фразой из тела «За всю стажировку платят 7 тысяч долларов», лицо + наезды, ×1.2
# Во всех: «окно всегда пара недель» → слово «всегда» вырезано (оговорка, имелось в виду «всего»).
# python build2.py E F G → ../trial/out_<id>.mp4   (код — из build.py)
import json, subprocess, os, sys, re
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
J = {}
def words(n):
    if n not in J: J[n] = [x for x in json.load(open(n + '.json', encoding='utf-8'))['words'] if x['type'] == 'word']
    return J[n]
CUT = {68}                                     # stj_d1: «всегда»
BODY = [('stj_d1', 0, 70, CUT)]
CTA = [('stjcta_d1', 0, 28, set())]
V = {
    'E': dict(lay='face', speed=1.15, hook=[('stjh_d1', 26, 39, set())], body=BODY + CTA, title='Опыта ноль?\\NВот платная стажировка'),
    'F': dict(lay='split', speed=1.10, hook=[('stjh_d1', 40, 54, set())], body=BODY + CTA, title='Пока все на HeadHunter —\\N$7 000 за стажировку'),
    'G': dict(lay='face', speed=1.20, hook=[('stj_d1', 20, 30, set())],
              body=[('stj_d1', 0, 19, set()), ('stj_d1', 31, 39, set()), ('stj_d1', 52, 70, CUT), ('stjcta_d1', 0, 12, set())],
              title='Платят $7 000.\\NКод — не обязателен'),
    # 17.12: F залетел (37K) — тот же хук D и тот же сплит, тело в другом порядке, CTA без Телеграм-канала, ×1.15 (+ уникализация uniq.py)
    'F2': dict(lay='split', speed=1.15, hook=[('stjh_d1', 40, 54, set())],
               body=[('stj_d1', 0, 8, set()), ('stj_d1', 27, 39, set()), ('stj_d1', 20, 26, set()), ('stj_d1', 9, 19, set()), ('stj_d1', 40, 51, set()), ('stj_d1', 52, 70, CUT), ('stjcta_d1', 0, 12, {1, 2}), ('stjcta_d1', 28, 28, set())],
               title='Пока все на HeadHunter —\\N$7 000 за стажировку',
               scenes=[('O', r'^называется$'), ('C', r'^код$'), ('M', r'^за$'), ('R', r'^три$'), ('I', r'^программа$'), ('T', r'^наборы$'), ('H', r'^напиши$')]),
    # 17.12: короткая F — хук D, Outreachy → код не нужен → $7000 → наборы → «Напиши СТАЖ», ×1.2
    'F3': dict(lay='split', speed=1.20, hook=[('stjh_d1', 40, 54, set())],
               body=[('stj_d1', 0, 8, set()), ('stj_d1', 27, 39, set()), ('stj_d1', 20, 26, set()), ('stj_d1', 52, 70, CUT), ('stjcta_d1', 0, 12, {1, 2})],
               title='Пока все на HeadHunter —\\N$7 000 за стажировку',
               scenes=[('O', r'^называется$'), ('C', r'^код$'), ('M', r'^за$'), ('T', r'^наборы$'), ('H', r'^напиши$')]),
}
SCENES = [('O', r'^называется$'), ('R', r'^три$'), ('M', r'^за$'), ('C', r'^код$'), ('I', r'^программа$'),
          ('T', r'^наборы$'), ('H', r'^напиши$'), ('G', r'^вакансии$')]
FIX = [(r'^тыщ$', 'тысяч'), (r'^тыщ(,?)$', r'тысяч\1'), (r'^«?[Сс]таж»?(,?)$', r'«СТАЖ»\1')]
ZOOM = (1.14, 1.0)                              # наезд по фразам: первая крупно, дальше через раз

def build(vid):
    cfg = V[vid]; clips = cfg['hook'] + cfg['body']; T = 'tmp' + vid; os.makedirs(T, exist_ok=True)
    spans = []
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
        z = ZOOM[k % 2] if cfg['lay'] == 'face' else (ZOOM[k % 2] if spans[k][4] else 1.0)
        crop = f'crop=iw/{z}:ih/{z}:(iw-iw/{z})/2:(ih-ih/{z})*0.3,' if z != 1.0 else ''
        fc += (f"[{k}:v]setpts=PTS-STARTPTS,{crop}scale=1080:1920,setsar=1,fps=30[v{k}];"
               f"[{k}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=mono,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];")
    fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
    ff(*args, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', T + '/face_cut.mp4')
    if cfg['lay'] == 'split':
        low = lambda t: t.strip('.,:;«»—!?').lower()
        st, j = [], 0
        for key, rx in cfg.get('scenes', SCENES):
            hit = next((k for k in range(j, len(ws)) if ws[k][0] >= S - 0.05 and re.search(rx, low(ws[k][2]))), None)
            if hit is None: raise SystemExit(f'{vid}: нет слова для сцены {key}')
            j = hit + 1; st.append((key, ws[hit][0] - S))
        st[0] = (st[0][0], 0.0)
        SC = {k: [round(t, 3), round((st[i + 1][1] if i + 1 < len(st) else D - S) - t, 3)] for i, (k, t) in enumerate(st)}
        json.dump({'SC': SC, 'NUM': {}, 'TOTAL': round(D - S, 3), 'LANG': 'ru'}, open(T + '/sc.json', 'w'))
        if not (os.environ.get('REUSE') and os.path.exists(T + '/top.mp4')):   # REUSE=1 — не рендерить карточки заново
            subprocess.run(['node', 'render.js'], check=True, env={**os.environ, 'TOP': 'top_stj.html', 'T': T})
    def fix(t):
        for a, b in FIX: t = re.sub(a, b, t)
        return t
    ws2 = []
    for a, b, t in ws:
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
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},SubBox,,0,0,0,,{t}')
    ev.append(f'Dialogue: 2,{ts(0.0)},{ts(S)},Hook,,0,0,0,,{cfg["title"]}')
    mv = 300 if cfg['lay'] == 'face' else 120
    ass = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubBox,Arial,72,&H00FFFFFF,&H00FFFFFF,&H003A1517,&H003A1517,-1,0,0,0,100,100,0,0,3,16,0,2,70,70,{mv},1
Style: Hook,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HD02E24E0,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'
    open(T + '/subs.ass', 'w', encoding='utf-8').write(ass)
    sp = cfg['speed']; sub = f'subtitles={T}/subs.ass:fontsdir=C\\\\:/Windows/Fonts'
    ain = (f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,atempo={sp},aformat=channel_layouts=mono[a]")
    if cfg['lay'] == 'face':
        fc = f"[0:v]fps=30,format=yuv420p,{sub},setpts=PTS/{sp},fps=30[v];" + ain
        ins = ['-i', T + '/face_cut.mp4']
    else:   # сплит: хук — лицо на весь экран; дальше сверху карточки 1080×1000, снизу лицо 1080×920
        fc = (f"[0:v]split[fa][fb];[fa]trim=0:{S:.3f},setpts=PTS-STARTPTS[h];"
              f"[fb]trim={S:.3f}:{D:.3f},setpts=PTS-STARTPTS,crop=1080:920:0:540[lo];"
              f"[1:v]setpts=PTS-STARTPTS,scale=1080:1920,trim=0:{D - S:.3f},crop=1080:1000:0:322[up];"
              f"[up][lo]vstack,setsar=1[body];[h][body]concat=n=2:v=1:a=0,fps=30,format=yuv420p,{sub},setpts=PTS/{sp},fps=30[v];" + ain)
        ins = ['-i', T + '/face_cut.mp4', '-i', T + '/top.mp4']
    out = f'../trial/out_{vid}.mp4'
    ff(*ins, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out)
    print(vid, 'ok', round(D / sp, 1), 's, hook', round(S / sp, 2), flush=True)

for v in (sys.argv[1:] or list(V)): build(v)
