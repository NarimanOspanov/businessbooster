# Варианты рилса ДОДО для пробных Reels: разные хуки (ru/kk) + общий низ «лицо», верх top.html.
# python build2.py ruA ruB ...  → ../trial/dodo_<id>.mp4
import json, subprocess, os, sys, re
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True)
TOP_H, FACE_Y = 740, 300
os.makedirs('../trial', exist_ok=True); os.makedirs('tmp', exist_ok=True)
J = {}
def words(n):
    if n not in J:
        J[n] = [x for x in json.load(open(('stt' if n == 'dodo5' else n) + '.json', encoding='utf-8'))['words'] if x['type'] == 'word']
    return J[n]
# клип = (дубль, первое слово, последнее слово, вырезать слова)
RU_BODY = [('dodo5', 10, 136, {21, 39, 40, 41})]            # «ку--», «фразу „я дам“»
KK_BODY = [('dodokk', 8, 32, set()), ('dodokfix', 4, 6, set()), ('dodokk', 33, 37, set()), ('dodokfix', 7, 12, set()), ('dodokcta', 0, 6, set())]
V = {
    'ruA': dict(lang='ru', hook=[('dodo5', 0, 9, set())], body=RU_BODY, title='5 лайфхаков Pinduoduo\\Nдля Казахстана'),
    'ruB': dict(lang='ru', hook=[('dodoh', 10, 23, set())], body=RU_BODY, title='Где ты переплачиваешь\\Nна Pinduoduo'),
    'ruC': dict(lang='ru', hook=[('dodoh', 24, 36, set())], body=RU_BODY, title='Pinduoduo дешёвый,\\Nесли знать 5 вещей'),
    'ruD': dict(lang='ru', hook=[('dodo5s', 0, 8, set())], body=[('dodo5s', 9, 56, set())], title='3 лайфхака Pinduoduo\\Nдля Казахстана'),
    'ruT': dict(lang='ru', top='top_torg.html', scenes='torg', hook=[('dodot', 0, 12, set())], body=[('dodot', 13, 99, set())], title='Проблема не в цене\\Nна Pinduoduo'),
    'ruTs': dict(lang='ru', top='top_torg.html', scenes='torg', hook=[('dodots', 0, 7, set())], body=[('dodots', 8, 49, set())], title='Про эту кнопку\\Nв Pinduoduo молчат'),
    # 15.12: ruA залетел (18K) — та же запись, лайфхаки в другом порядке, хук — пятый пункт (таможня), без «первое/второе…»
    'ruR': dict(lang='ru', scenes='reo', hook=[('dodo5', 98, 103, set())], body=[('dodo5', 104, 110, set()), ('dodo5', 27, 50, {39, 40, 41}), ('dodo5', 75, 96, set()), ('dodo5', 11, 25, {21}), ('dodo5', 52, 73, set()), ('dodo5', 111, 136, set())], title='Pinduoduo: с 1 января\\Nновые правила таможни'),
    # 15.12: короче — 3 лайфхака: таможня (хук) → торг → купоны ZZZ → CTA
    'ru3': dict(lang='ru', scenes='reo3', hook=[('dodo5', 98, 103, set())], body=[('dodo5', 104, 110, set()), ('dodo5', 27, 50, {39, 40, 41}), ('dodo5', 11, 25, {21}), ('dodo5', 111, 136, set())], title='Pinduoduo: с 1 января\\Nновые правила таможни'),
    'kkA': dict(lang='kk', hook=[('dodokk', 0, 7, set())], body=KK_BODY, title='Pinduoduo-ның\\N3 лайфхагы'),
    'kkB': dict(lang='kk', hook=[('dodokh', 8, 14, set())], body=KK_BODY, title='Pinduoduo-дан\\Nтапсырыс берсең'),
    'kkC': dict(lang='kk', hook=[('dodokh', 15, 18, {16})], body=KK_BODY, title='Pinduoduo-да\\Nсаудаласуға болады'),
    # 17.12: ruA залетел (78K) — тот же хук и заголовок, лайфхаки в другом порядке без «первое/второе», дальше уникализация uniq.py
    'ruA2': dict(lang='ru', scenes='reo2', hook=[('dodo5', 0, 9, set())], body=[('dodo5', 27, 50, {39, 40, 41}), ('dodo5', 11, 25, {21}), ('dodo5', 52, 73, set()), ('dodo5', 75, 96, set()), ('dodo5', 98, 110, set()), ('dodo5', 111, 136, set())], title='5 лайфхаков Pinduoduo\\Nдля Казахстана'),
    # 17.12: ruT залетел (25K) — тот же хук «Проблема не в цене», тело из другого дубля (dodots), дальше уникализация
    'ruT2': dict(lang='ru', top='top_torg.html', scenes='torg', hook=[('dodot', 0, 12, set())], body=[('dodots', 8, 49, set())], title='Проблема не в цене\\Nна Pinduoduo'),
    # 17.12: короткая — тот же хук, 3 лайфхака (торг, ZZZ, RedNote) + CTA
    'ruA3': dict(lang='ru', scenes='reo4', hook=[('dodo5', 0, 9, set())], body=[('dodo5', 27, 50, {39, 40, 41}), ('dodo5', 11, 25, {21}), ('dodo5', 52, 73, set()), ('dodo5', 111, 136, set())], title='Лайфхаки Pinduoduo\\Nдля Казахстана'),
}
SCENES = {'ru': [('Z', r'^(первое|во-первых)'), ('T', r'^(второе|во-вторых)'), ('R', r'^(третье|в-третьих)'), ('B', r'^четв'), ('C', r'^пятое'), ('H', r'^(ещё|остальные)')],
          'torg': [('P', r'^продавцы'), ('K', r'^(внизу|это)$'), ('F', r'^(лучше|пишешь)'), ('O', r'^(оформляешь|главное)'), ('W', r'^только$'), ('H', r'^(все|готовые)$')],
          'reo': [('C', r'^дорогую'), ('T', r'^продавцу'), ('B', r'^если'), ('Z', r'^набери'), ('R', r'^перед'), ('H', r'^ещё')],
          'reo2': [('T', r'^продавцу'), ('Z', r'^набери'), ('R', r'^перед'), ('B', r'^если'), ('C', r'^1$'), ('H', r'^ещё')],
          'reo4': [('T', r'^продавцу'), ('Z', r'^набери'), ('R', r'^перед'), ('H', r'^ещё')],
          'reo3': [('C', r'^дорогую'), ('T', r'^продавцу'), ('Z', r'^набери'), ('H', r'^ещё')],
          'kk': [('Z', r'^бірінші'), ('T', r'^екінші'), ('R', r'^үшінші'), ('H', r'^комментарийге')]}
FIX = [(r'PinDodo', 'Pinduoduo'), (r'«3Z»', 'үш Z'), (r'^Z\.$', 'Z.'), (r'«Z»', 'Z'), (r'еслиии', 'если'), (r'«[Дд]одо»|«Dodo»', '«ДОДО»'), (r'^личкаға$', 'директке'), (r'^личку\.$', 'директ.')]

def prep(vid):
    """Режет дубли в tmp/face_cut.mp4; возвращает (cfg, слова, начало тела S, длина D, сцены SC)."""
    cfg = V[vid]; clips = cfg['hook'] + cfg['body']
    files = sorted({c[0] for c in clips}); inp = {f: k for k, f in enumerate(files)}
    spans = []                                  # (файл, st, en, [(текст, start, end)])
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
    # 15.12.2026: каждый кусок — отдельный вход с -ss/-to (куски одного дубля в другом порядке ломали trim: face_cut выходил 3:53)
    fc, args = '', []
    for k, (f, st, en, _, _) in enumerate(spans):
        args += ['-ss', f'{st:.3f}', '-to', f'{en:.3f}', '-i', f + '_dubl1.mp4']
        fc += (f"[{k}:v]setpts=PTS-STARTPTS,scale=1080:1920,setsar=1,fps=30[v{k}];"
               f"[{k}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=mono,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03[a{k}];")
    fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
    ff(*args, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', 'tmp/face_cut.mp4')
    low = lambda t: t.strip('.,:;«»—!?').lower()
    st = []
    for key, rx in SCENES[cfg.get('scenes', cfg['lang'])]:
        hit = next((w for w in ws if w[0] >= S - 0.05 and re.search(rx, low(w[2]))), None)
        if hit: st.append((key, hit[0] - S))
    st[0] = (st[0][0], 0.0)
    SC = {k: [round(t, 3), round((st[j + 1][1] if j + 1 < len(st) else D - S) - t, 3)] for j, (k, t) in enumerate(st)}
    return cfg, ws, S, D, SC

def sub_chunks(ws):
    def fix(t):
        for a, b in FIX: t = re.sub(a, b, t)
        return t
    ws2 = [(a, b, fix(t)) for a, b, t in ws]
    chunks, c = [], []
    for w in ws2:
        c.append(w); t = ' '.join(y[2] for y in c)
        if len(c) >= 3 or len(t) > 16 or w[2][-1:] in '.,:—!?»': chunks.append(c); c = []
    if c: chunks.append(c)
    return chunks

def ts(t):
    t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'

def build(vid):
    cfg, ws, S, D, SC = prep(vid)
    json.dump({'SC': SC, 'TOTAL': round(D - S, 3), 'LANG': cfg['lang']}, open('sc.json', 'w'))
    subprocess.run(['node', 'render.js'], check=True, env={**os.environ, 'TOP': cfg.get('top', 'top.html')})
    chunks = sub_chunks(ws)
    ev = []
    for k, c in enumerate(chunks):
        a = c[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else c[-1][1] + .4, c[-1][1] + .6)
        t = ' '.join(y[2] for y in c).rstrip('.,:').replace('{', '(').replace('}', ')')
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},{"SubFull" if a < S - 0.01 else "SubTop"},,0,0,0,,{t}')
    ev.append(f'Dialogue: 2,{ts(0.05)},{ts(S)},Hook,,0,0,0,,{cfg["title"]}')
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
    fc = (f"[0:v]trim=0:{S:.3f},setpts=PTS-STARTPTS[f1];"
          f"[0:v]trim={S:.3f},setpts=PTS-STARTPTS,crop=1080:{1920 - TOP_H}:0:{FACE_Y}[fb];"
          f"[1:v]setpts=PTS-STARTPTS[tp];[tp][fb]vstack=shortest=1[f2];"
          f"[f1][f2]concat=n=2:v=1:a=0,fps=30,format=yuv420p,subtitles=tmp/subs.ass:fontsdir=C\\\\:/Windows/Fonts[v];"
          f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=mono[a]")
    out = f'../trial/dodo_{vid}.mp4'
    ff('-i', 'tmp/face_cut.mp4', '-i', 'tmp/top.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out)
    print(vid, 'ok', round(D, 1), 's, hook', round(S, 2), SC, flush=True)

if __name__ == '__main__':
    for v in (sys.argv[1:] or list(V)): build(v)
