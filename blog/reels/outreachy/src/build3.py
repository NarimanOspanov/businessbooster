# СТАЖ, третья волна (16.12.2026): «сплит» на весь ролик — СВЕРХУ запись экрана outreachy.org (web/rec.js: пролистывание,
# маркер на ключевых строках, наезд, русская плашка), СНИЗУ говорящая голова. Закрытый ТГ-канал из ролика убран:
# CTA — «Напиши «СТАЖ», и я пришлю ссылки…» (из голоса вырезано «в комментариях»), на экране — «Напиши «СТАЖ» в директ».
# 4 варианта отличаются по всему ролику: хук (голос + текст на экране из HOOKS.md), порядок фраз тела, сцены сайта, темп, наезды на лицо.
#   H — хук A + №1 «Про эту стажировку почти никто не знает»; тело целиком; ×1.10
#   I — хук B + №16 «Чтобы получить $7 000, не нужно быть программистом»; тело: Outreachy → код не везде → $7000 → 3 мес → наборы; ×1.15
#   J — хук C + №42 «Если хочешь в IT без опыта — смотри»; тело: Outreachy → для кого → 3 мес → $ → код → наборы; страница eligibility; ×1.12
#   K — хук D + №62 «Думаешь, без опыта никуда не берут?»; короткий; ×1.20
# python build3.py H I J K → ../trial/out_<id>.mp4
import json, subprocess, os, sys, re
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
J = {}
def words(n):
    if n not in J: J[n] = [x for x in json.load(open(n + '.json', encoding='utf-8'))['words'] if x['type'] == 'word']
    return J[n]
CUT = {68}                                             # stj_d1: «всегда» (оговорка)
O, R, M, C, I, T = [('stj_d1', a, b, CUT if b == 70 else set()) for a, b in ((0, 8), (9, 19), (20, 26), (27, 39), (40, 51), (52, 70))]
CTA = ('stjcta_d1', 0, 12, {1, 2})                     # «Напиши [в комментариях] «стаж», и я пришлю ссылки и что нужно подготовить заранее»
SUB = ('stjcta_d1', 28, 28, set())                     # «Подписывайся» (без фразы про Телеграм-канал)
V = {
    'H': dict(speed=1.10, fz=False, hook=[('stjh_d1', 0, 14, set())], body=[O, R, M, C, I, T, CTA, SUB],
              title='Про эту стажировку\\Nпочти никто не знает',
              scenes=[('paid', None), ('top', r'^называется$'), ('remote', r'^три$'), ('paid', r'^за$', 1.3), ('nocode', r'^код$'),
                      ('who', r'^программа$'), ('twice', r'^наборы$'), ('dates', r'^летний$'), ('cta', r'^напиши$')]),
    'I': dict(speed=1.15, fz=True, hook=[('stjh_d1', 15, 25, set())], body=[O, C, M, R, T, CTA],
              title='Чтобы получить $7 000,\\Nне нужно быть программистом',
              scenes=[('paid', None, 1.25), ('top', r'^называется$'), ('nocode', r'^код$'), ('paid', r'^за$', 1.45),
                      ('remote', r'^три$'), ('dates', r'^наборы$'), ('cta', r'^напиши$')]),
    'J': dict(speed=1.12, fz=True, hook=[('stjh_d1', 26, 39, set())], body=[O, I, R, M, C, T, CTA, SUB],
              title='Если хочешь в IT\\Nбез опыта — смотри',
              scenes=[('world', None), ('top', r'^называется$'), ('who', r'^программа$'), ('rules', r'^три$'), ('paid', r'^за$'),
                      ('nocode', r'^код$'), ('twice', r'^наборы$'), ('dates', r'^летний$'), ('cta', r'^напиши$')]),
    'K': dict(speed=1.20, fz=True, hook=[('stjh_d1', 40, 54, set())],
              body=[O, ('stj_d1', 9, 12, set()), ('stj_d1', 27, 30, set()), T, CTA],
              title='Думаешь, без опыта\\Nникуда не берут?',
              scenes=[('paid', None, 1.5), ('top', r'^называется$'), ('remote', r'^три$'), ('nocode', r'^код$'),
                      ('dates', r'^наборы$'), ('cta', r'^напиши$')]),
}
FIX = [(r'^тыщ$', 'тысяч'), (r'^тыщ(,?)$', r'тысяч\1'), (r'^«?[Сс]таж»?(,?)$', r'«СТАЖ»\1')]
ZOOM = (1.0, 1.12)                                     # наезды на лицо через фразу (fz=True)

def build(vid):
    cfg = V[vid]; clips = cfg['hook'] + cfg['body']; Tdir = 'tmp' + vid; os.makedirs(Tdir, exist_ok=True)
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
    # лицо: склейка фраз, снизу кадра 1080×920 (глаза ~300 px от верха нижней половины)
    fc, args = '', []
    for k, (f, st, en, _, _) in enumerate(spans):
        args += ['-ss', f'{st:.3f}', '-to', f'{en:.3f}', '-i', f + '.mp4']
        z = ZOOM[k % 2] if cfg['fz'] else 1.0
        crop = f'crop=iw/{z}:ih/{z}:(iw-iw/{z})/2:(ih-ih/{z})*0.3,' if z != 1.0 else ''
        fc += (f"[{k}:v]setpts=PTS-STARTPTS,{crop}scale=1080:1920,setsar=1,fps=30[v{k}];"
               f"[{k}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=mono,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];")
    fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
    ff(*args, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', Tdir + '/face_cut.mp4')
    # сцены сайта по словам
    low = lambda t: t.strip('.,:;«»—!?').lower()
    sc, j = [], 0
    for item in cfg['scenes']:
        key, rx = item[0], item[1]; z = item[2] if len(item) > 2 else None
        if rx is None: t = 0.0
        else:
            hit = next((k for k in range(j, len(ws)) if ws[k][0] >= S - 0.05 and re.search(rx, low(ws[k][2]))), None)
            if hit is None: raise SystemExit(f'{vid}: нет слова для сцены {key}')
            j = hit + 1; t = max(0.0, ws[hit][0] - 0.15)
        sc.append(dict(t=round(t, 3), key=key, **({'z': z} if z else {})))
    json.dump({'scenes': sc, 'TOTAL': round(D, 3)}, open(Tdir + '/rec.json', 'w'))
    if not (os.environ.get('REUSE') and os.path.exists(Tdir + '/top.mp4')):
        subprocess.run(['node', 'web/rec.js', Tdir], check=True)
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
    ass = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubBox,Arial,68,&H00FFFFFF,&H00FFFFFF,&H003A1517,&H003A1517,-1,0,0,0,100,100,0,0,3,16,0,2,70,70,110,1
Style: Hook,Arial,70,&H00FFFFFF,&H00FFFFFF,&H00000000,&HD02E24E0,-1,0,0,0,100,100,0,0,3,18,0,8,50,50,120,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'
    open(Tdir + '/subs.ass', 'w', encoding='utf-8').write(ass)
    sp = cfg['speed']; sub = f'subtitles={Tdir}/subs.ass:fontsdir=C\\\\:/Windows/Fonts'
    ain = f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,atempo={sp},aformat=channel_layouts=mono[a]"
    fc = (f"[0:v]crop=1080:920:0:540,setsar=1[lo];[1:v]setpts=PTS-STARTPTS,trim=0:{D:.3f},setsar=1[up];"
          f"[up][lo]vstack,fps=30,format=yuv420p,{sub},setpts=PTS/{sp},fps=30[v];" + ain)
    out = f'../trial/out_{vid}.mp4'
    ff('-i', Tdir + '/face_cut.mp4', '-i', Tdir + '/top.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out)
    print(vid, 'ok', round(D / sp, 1), 's, hook', round(S / sp, 2), flush=True)

for v in (sys.argv[1:] or list(V)): build(v)
