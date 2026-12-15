# Рилс ЗАКАЗ «Первый заказ с Pinduoduo» (дубли суфлёра 15.12.2026): хук FOMO + тело + CTA «ЗАКАЗ».
# Низ — лицо, верх — свой макет телефона top_zak.html, сцены переключаются по словам (SCENES).
# 15.12 вечером: хуки zakf и kk-концовка перезаписаны в 720×1280 ~29 fps (zakf_d2, zakkcta_d2), каждый вход масштабируется в 1080×1920.
# 15.12 поздно: kk-хуки перезаписаны плавно — zakkf_d3 (720p ~29 fps), в kkB вырезан повтор «төлеп».
# python stt.py <дубль> ru|kk → <дубль>.json;  python build.py ru3A ru8 ... → ../trial/zak_<id>.mp4
import json, subprocess, os, sys, re
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
TOP_H, FACE_Y = 740, 300
os.makedirs('../trial', exist_ok=True); os.makedirs('tmp', exist_ok=True)
J = {}
def words(n):
    if n not in J: J[n] = [x for x in json.load(open(n + '.json', encoding='utf-8'))['words'] if x['type'] == 'word']
    return J[n]
# клип = (дубль, первое слово, последнее слово, вырезать слова)
Z3 = [('zak3_d1', 0, 33, set())]
Z8 = [('zak8_d1', 0, 97, set())]
Z6 = [('zak6_d1', 0, 34, set())]
CTA_SHORT = [('zakcta_d1', 14, 21, set())]          # «Пиши в комментариях «ЗАКАЗ», пришлю инструкцию в директ.»
CTA_LONG = [('zakcta_d1', 0, 13, set())]            # «Все восемь шагов с картинками и шесть подвохов в гиде. Напиши…»
# kk: лучшие куски двух дублей (d1: шаг 2 без «ИИН», шаг 7 «бізбен»; d2 — остальное, без «А-а-а»)
K8 = [('zakk8_d2', 0, 10, set()), ('zakk8_d1', 8, 11, set()), ('zakk8_d2', 17, 61, set()), ('zakk8_d1', 56, 61, set()), ('zakk8_d2', 68, 79, {73})]
KCTA = [('zakkcta_d2', 0, 9, set())]               # Сегіз қадам мен алты тұзақ гидте. Пікірге «ЗАКАЗ» деп жаз. (дубль 720p 29 fps)
V = {
    'ru3A': dict(lang='ru', sc='z3', hook=[('zakf_d2', 0, 16, set())], body=Z3 + CTA_SHORT, title='Все уже заказывают\\Nс Pinduoduo. А ты?'),
    'ru3B': dict(lang='ru', sc='z3', hook=[('zakf_d2', 48, 63, set())], body=Z3 + CTA_SHORT, title='Без Pinduoduo\\Nты переплачиваешь'),
    'ru3C': dict(lang='ru', sc='z3', hook=[('zakf_d2', 79, 90, set())], body=Z3 + CTA_SHORT, title='Я год переплачивал'),
    'ru3D': dict(lang='ru', sc='z3', hook=[('zakf_d2', 104, 117, set())], body=Z3 + CTA_SHORT, title='Пока ты листаешь —\\Nдругие получают посылки'),
    'ru8': dict(lang='ru', sc='z8', hook=[('zakf_d2', 91, 103, set())], body=Z8 + CTA_LONG, title='Первый заказ\\Nс Pinduoduo: 8 шагов'),
    'ru6': dict(lang='ru', sc='z6', hook=[('zakf_d2', 64, 78, set())], body=Z6 + CTA_LONG, title='3 подвоха Pinduoduo'),
    'kkA': dict(lang='kk', sc='k8', hook=[('zakkf_d3', 0, 10, set())], body=K8 + KCTA, title='Бәрі Pinduoduo-дан\\Nалып жатыр. Ал сен?'),
    # 15.12: формат без лица — хук с лицом, дальше только голос поверх макета телефона на весь экран
    'kkA2': dict(lang='kk', sc='k8', full=True, hook=[('zakkf_d3', 0, 10, set())], body=K8 + KCTA, title='Бәрі Pinduoduo-дан\\Nалып жатыр. Ал сен?'),
    'kkB': dict(lang='kk', sc='k8', hook=[('zakkf_d3', 36, 50, {44})], body=K8 + KCTA, title='Сен жай ғана\\Nартық төлеп жүрсің'),
    'kkC': dict(lang='kk', sc='k8', hook=[('zakkf_d3', 61, 72, set())], body=K8 + KCTA, title='Pinduoduo:\\N8 қадам'),
}
# (сцена, регэксп первого слова, номер на плашке)
SCENES = {
    'z3': [('S', r'^ищи$', 1), ('K', r'^бери$', 2), ('V', r'^коробку$', 3), ('H', r'^пиши$', None)],
    'z8': [('D', r'^шаг$', 1), ('G', r'^второй$', 2), ('L', r'^третий$', 3), ('S', r'^четв', 4), ('K', r'^пятый$', 5), ('P', r'^шестой$', 6),
           ('N', r'^седьмой$', 7), ('M', r'^восьмой$', 8), ('V', r'^коробку$', 8), ('H', r'^все$', None)],
    'z6': [('X', r'^еду$', 1), ('E', r'^посылка$', 2), ('Y', r'^вернуть$', 3), ('H', r'^все$', None)],
    'k8': [('D', r'^бірінші$', 1), ('G', r'^екінші$', 2), ('L', r'^үшінші$', 3), ('S', r'^төртінші$', 4), ('K', r'^бесінші$', 5), ('P', r'^алтыншы$', 6),
           ('N', r'^жетінші$', 7), ('M', r'^сегізінші$', 8), ('V', r'^қорапты$', 8), ('H', r'^сегіз$', None)],
}
FIX = [(r'PinDodo', 'Pinduoduo'), (r'Spindodo', 'Pinduoduo'), (r'«?[Зз]аказ»', '«ЗАКАЗ»'), (r'^тока$', 'только'), (r'^нааа$', 'на'), (r'^иии$', 'и'),
       (r'^direkt-ке$', 'директке'), (r'^заказ$', '«ЗАКАЗ»'), (r'^гитте.$', 'гидте.'), (r'^қоспашасынан$', 'қосымшасынан'), (r'^«тек$', 'тек'), (r'^«KZ»$', 'KZ'), (r'^видеораспаковки\.$', 'видео распаковки.')]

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
    ff(*args, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', 'tmp/face_cut.mp4')
    low = lambda t: t.strip('.,:;«»—!?').lower()
    st, num, j = [], {}, 0
    for key, rx, n in SCENES[cfg['sc']]:        # сцены по порядку: каждая ищется после предыдущей
        hit = next((k for k in range(j, len(ws)) if ws[k][0] >= S - 0.05 and re.search(rx, low(ws[k][2]))), None)
        if hit is None: raise SystemExit(f'{vid}: нет слова для сцены {key}')
        j = hit + 1; st.append((key, ws[hit][0] - S))
        if n: num[key] = n
    st[0] = (st[0][0], 0.0)
    SC = {k: [round(t, 3), round((st[i + 1][1] if i + 1 < len(st) else D - S) - t, 3)] for i, (k, t) in enumerate(st)}
    json.dump({'SC': SC, 'NUM': num, 'TOTAL': round(D - S, 3), 'LANG': cfg['lang']}, open('sc.json', 'w'))
    subprocess.run(['node', 'render.js'], check=True, env={**os.environ, 'TOP': 'top_zak.html', 'VH': '1920' if cfg.get('full') else '740'})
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
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},{"SubFull" if a < S - 0.01 else ("SubBot" if cfg.get("full") else "SubTop")},,0,0,0,,{t}')
    ev.append(f'Dialogue: 2,{ts(0.05)},{ts(S)},Hook,,0,0,0,,{cfg["title"]}')
    ass = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubFull,Arial,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,330,1
Style: SubBot,Arial,74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,2,60,60,110,1
Style: SubTop,Arial,70,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,6,0,8,60,60,775,1
Style: Hook,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HD02E24E0,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'
    open('tmp/subs.ass', 'w', encoding='utf-8').write(ass)
    if cfg.get('full'): fc = (f"[0:v]trim=0:{S:.3f},setpts=PTS-STARTPTS[f1];[1:v]setpts=PTS-STARTPTS,scale=1080:1920,setsar=1[f2];"
          f"[f1][f2]concat=n=2:v=1:a=0,fps=30,format=yuv420p,subtitles=tmp/subs.ass:fontsdir=C\\\\:/Windows/Fonts[v];"
          f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=mono[a]")
    else: fc = (f"[0:v]trim=0:{S:.3f},setpts=PTS-STARTPTS[f1];"
          f"[0:v]trim={S:.3f},setpts=PTS-STARTPTS,crop=1080:{1920 - TOP_H}:0:{FACE_Y}[fb];"
          f"[1:v]setpts=PTS-STARTPTS[tp];[tp][fb]vstack=shortest=1[f2];"
          f"[f1][f2]concat=n=2:v=1:a=0,fps=30,format=yuv420p,subtitles=tmp/subs.ass:fontsdir=C\\\\:/Windows/Fonts[v];"
          f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=mono[a]")
    out = f'../trial/zak_{vid}.mp4'
    ff('-i', 'tmp/face_cut.mp4', '-i', 'tmp/top.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out)
    print(vid, 'ok', round(D, 1), 's, hook', round(S, 2), SC, flush=True)

for v in (sys.argv[1:] or list(V)): build(v)
