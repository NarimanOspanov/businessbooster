# Рубрики @nariman_ovv (18.12.2026): монтаж рилса из дубля-хука и дубля-тела суфлёра (raw/<take>.mp4 + raw/<take>.json).
# Раскладки тела:  face  — голова на весь экран, наезды через фразу
#                  split — сверху запись сайта 1080×1000, снизу голова 1080×920
#                  pip   — сайт на весь экран, голова в круге слева сверху (не справа снизу: там кнопки Instagram)
#                  alt   — сцены чередуются: сайт на весь экран / голова на весь экран
# Хук всегда — голова на весь экран + крупный текст сверху.
# python build.py <id> [...]  → ../out/<id>.mp4      (варианты — в variants.py)
import json, subprocess, os, sys, re
from variants import V
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
HERE = os.path.dirname(os.path.abspath(__file__)); RAW = HERE + '/raw'; OUT = os.path.join(HERE, '..', 'out')
def ff(*a): subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', *a], check=True, cwd=HERE)
J = {}
def words(n):
    if n not in J: J[n] = [x for x in json.load(open(f'{RAW}/{n}.json', encoding='utf-8'))['words'] if x['type'] == 'word']
    return J[n]
low = lambda t: re.sub(r'[^\w-]', '', t.lower().replace('ё', 'е'))
def sentences(n):
    W = words(n); out, cur = [], []
    for i, w in enumerate(W):
        cur.append(i)
        if w['text'][-1:] in '.?!' : out.append(cur); cur = []
    if cur: out.append(cur)
    return out
def find_seq(n, phrase, start=0):
    W = words(n); ph = [low(x) for x in phrase.split()]
    for i in range(start, len(W) - len(ph) + 1):
        if all(low(W[i + k]['text']) == ph[k] for k in range(len(ph))): return list(range(i, i + len(ph)))
    raise SystemExit(f'{n}: не найдено «{phrase}»')
def pick(spec):
    """spec: (take, {'sent':[i..]} | {'from':phrase,'to':phrase} | {}) + 'cut': [phrases] → список индексов слов"""
    n, o = spec['take'], spec
    W = words(n)
    if 'sent' in o: idx = [i for s in o['sent'] for i in sentences(n)[s]]
    elif 'from' in o or 'to' in o:
        a = find_seq(n, o['from'])[0] if 'from' in o else 0
        b = find_seq(n, o['to'], a)[-1] if 'to' in o else len(W) - 1; idx = list(range(a, b + 1))
    else: idx = list(range(len(W)))
    cut = set()
    for ph in o.get('cut', []): cut |= set(find_seq(n, ph))
    return n, [i for i in idx if i not in cut]

def build(vid):
    cfg = V[vid]; T = f'{HERE}/tmp/{vid}'; os.makedirs(T, exist_ok=True); os.makedirs(OUT, exist_ok=True)
    lay = cfg['lay']
    spans = []
    for part, spec in (('hook', cfg['hook']), ('body', cfg['body'])):
        n, idx = pick(spec); W = words(n); cur = []
        M = set(); [M.update(find_seq(n, ph)) for ph in spec.get('mute', [])]   # видео оставить, звук и субтитры убрать
        def flush():
            if not cur: return
            i0, i1 = cur[0], cur[-1]
            st = max(W[i0]['start'] - 0.08, W[i0 - 1]['end'] if i0 > 0 else 0)
            en = min(W[i1]['end'] + 0.14, W[i1 + 1]['start'] if i1 + 1 < len(W) else W[i1]['end'] + 0.3)
            spans.append((n, st, en, [(W[i]['text'], W[i]['start'], W[i]['end']) for i in cur], part == 'hook', cur[0] in M))
        prev = None
        for i in idx:
            if cur and (W[i]['start'] - W[cur[-1]]['end'] > 0.45 or i != prev + 1 or (i in M) != (cur[0] in M)): flush(); cur = []
            cur.append(i); prev = i
        flush()
    ws, t0, S, MUTED = [], 0.0, None, set()
    for n, st, en, wl, is_hook, mu in spans:
        if not is_hook and S is None: S = t0
        for tx, a, b in wl:
            if mu: MUTED.add(len(ws))
            ws.append((a - st + t0, b - st + t0, tx))
        t0 += en - st
    D = t0
    # голова: склейка всех кусков, в face/alt — наезд через фразу
    fc, args = '', []
    for k, (n, st, en, _, is_hook, mu) in enumerate(spans):
        args += ['-ss', f'{st:.3f}', '-to', f'{en:.3f}', '-i', f'{RAW}/{n}.mp4']
        z = (1.14, 1.0)[k % 2] if (is_hook or lay in ('face', 'alt')) else 1.0
        crop = f'crop=iw/{z}:ih/{z}:(iw-iw/{z})/2:(ih-ih/{z})*0.3,' if z != 1.0 else ''
        fc += (f"[{k}:v]setpts=PTS-STARTPTS,{crop}scale=1080:1920,setsar=1,fps=30[v{k}];"
               f"[{k}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=mono,afade=t=in:d=0.02,afade=t=out:st={en-st-0.03:.3f}:d=0.03{',volume=0' if mu else ''}[a{k}];")
    fc += ''.join(f'[v{k}][a{k}]' for k in range(len(spans))) + f'concat=n={len(spans)}:v=1:a=1[v][a]'
    ff(*args, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-c:a', 'aac', '-b:a', '192k', T + '/face.mp4')
    # сцены сайта по словам тела
    sc = []
    if lay != 'face':
        j = 0
        for rx, scene in cfg['scenes']:
            hit = next((k for k in range(j, len(ws)) if ws[k][0] >= S - 0.05 and re.search(rx, low(ws[k][2]))), None)
            if hit is None: raise SystemExit(f'{vid}: нет слова для сцены /{rx}/')
            j = hit + 1; sc.append({**scene, 't': round(ws[hit][0] - S, 3)})
        sc[0]['t'] = 0.0
        wh = (432, 400) if lay == 'split' else (432, 768)
        rec = {'W': wh[0], 'H': wh[1], 'TOTAL': round(D - S, 3), 'scenes': sc, 'CTA': cfg.get('cta'),
               'NOTE': 12 if lay == 'split' else ('top' if lay == 'pip' else 300)}
        if lay == 'pip': rec['FOCUSY'] = 250
        json.dump(rec, open(T + '/rec.json', 'w', encoding='utf-8'), ensure_ascii=False)
        if cfg.get('cards'): rec['TAG'] = cfg.get('tag', '')
        json.dump(rec, open(T + '/rec.json', 'w', encoding='utf-8'), ensure_ascii=False)
        if not (os.environ.get('REUSE') and os.path.exists(T + '/web.mp4')):
            subprocess.run(['node', HERE + ('/cards.js' if cfg.get('cards') else '/web.js'), T], check=True)
    # субтитры
    FIX = cfg.get('fix', [])
    def fix(t):
        for a, b in FIX: t = re.sub(a, b, t)
        return t
    ws2 = []
    for q, (a, b, t) in enumerate(ws):
        if q in MUTED: continue
        if t.strip() in ('—', '-') and ws2: ws2[-1] = (ws2[-1][0], ws2[-1][1], ws2[-1][2] + ' —')
        else: ws2.append((a, b, fix(t)))
    chunks, c = [], []
    for w in ws2:
        c.append(w); t = ' '.join(y[2] for y in c)
        if len(c) >= 3 or len(t) > 16 or w[2][-1:] in '.,:—!?»': chunks.append(c); c = []
    if c: chunks.append(c)
    def ts(t):
        t = max(0, t); return f'{int(t // 3600)}:{int(t % 3600 // 60):02d}:{t % 60:05.2f}'
    # в alt субтитры на сцене сайта поднимаем выше плашки
    ev = []
    for k, c in enumerate(chunks):
        a = c[0][0]; b = min(chunks[k + 1][0][0] if k + 1 < len(chunks) else c[-1][1] + .4, c[-1][1] + .6)
        t = ' '.join(y[2] for y in c).rstrip('.,:').replace('{', '(').replace('}', ')')
        ev.append(f'Dialogue: 1,{ts(a)},{ts(b)},SubBox,,0,0,0,,{t}')
    ev.append(f'Dialogue: 2,{ts(0.0)},{ts(S)},Hook,,0,0,0,,{cfg["title"]}')
    mv = {'face': 300, 'alt': 420, 'split': 110, 'pip': 730}[lay]
    ass = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SubBox,Arial,70,&H00FFFFFF,&H00FFFFFF,&H003A1517,&H003A1517,-1,0,0,0,100,100,0,0,3,16,0,2,70,70,{mv},1
Style: Hook,Arial,84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HD02E24E0,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + '\n'.join(ev) + '\n'
    open(T + '/subs.ass', 'w', encoding='utf-8').write(ass)
    sp = cfg.get('speed', 1.12); sub = f"subtitles=tmp/{vid}/subs.ass:fontsdir=C\\\\:/Windows/Fonts"
    ain = f"[0:a]highpass=f=70,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,atempo={sp},aformat=channel_layouts=mono[a]"
    ins = ['-i', T + '/face.mp4']
    hook = f"[0:v]split[fa][fb];[fa]trim=0:{S:.3f},setpts=PTS-STARTPTS[h];[fb]trim={S:.3f}:{D:.3f},setpts=PTS-STARTPTS[fbody];"
    tail = f"[h][body]concat=n=2:v=1:a=0,fps=30,format=yuv420p,{sub},setpts=PTS/{sp},fps=30[v];" + ain
    if lay == 'face':
        fc = f"[0:v]fps=30,format=yuv420p,{sub},setpts=PTS/{sp},fps=30[v];" + ain
    elif lay == 'split':
        ins += ['-i', T + '/web.mp4']
        fc = (hook + f"[fbody]crop=1080:920:0:{cfg.get('facey', 470)}[lo];"
              f"[1:v]setpts=PTS-STARTPTS,scale=1080:1000,trim=0:{D - S:.3f}[up];[up][lo]vstack,setsar=1[body];" + tail)
    elif lay == 'pip':
        ins += ['-i', T + '/web.mp4']; R0 = 210
        fc = (hook + f"[fbody]crop=1080:1080:0:{cfg.get('facey', 470) - 60},scale={2*R0}:{2*R0},format=yuva420p,"
              f"geq=lum='p(X,Y)':cb='p(X,Y)':cr='p(X,Y)':a='if(lt(hypot(X-{R0},Y-{R0}),{R0-2}),255,0)'[circ];"
              f"color=c=white:s={2*R0+16}x{2*R0+16}:d={D - S:.3f},format=yuva420p,geq=lum=255:cb=128:cr=128:a='if(lt(hypot(X-{R0+8},Y-{R0+8}),{R0+8}),255,0)'[ring];"
              f"[1:v]setpts=PTS-STARTPTS,scale=1080:1920,trim=0:{D - S:.3f},setsar=1[bg];"
              f"[bg][ring]overlay={540-R0-8}:1222:shortest=1[b1];[b1][circ]overlay={540-R0}:1230:shortest=1[body];" + tail)
    elif lay == 'alt':
        ins += ['-i', T + '/web.mp4']
        segs = [(s['t'], sc[i + 1]['t'] if i + 1 < len(sc) else D - S, 'web' if i % 2 == 0 else 'face') for i, s in enumerate(sc)]
        segs[-1] = (segs[-1][0], segs[-1][1], 'web')   # CTA-плашка — всегда сайт
        n = len(segs)
        fc = hook + f"[fbody]split={n}" + ''.join(f'[f{i}]' for i in range(n)) + ';' + f"[1:v]setpts=PTS-STARTPTS,scale=1080:1920,setsar=1,split={n}" + ''.join(f'[w{i}]' for i in range(n)) + ';'
        for i, (a, b, src) in enumerate(segs):
            fc += f"[{'w' if src == 'web' else 'f'}{i}]trim={a:.3f}:{b:.3f},setpts=PTS-STARTPTS[s{i}];"
            fc += f"[{'f' if src == 'web' else 'w'}{i}]trim=0:0.04,setpts=PTS-STARTPTS[x{i}];[x{i}]nullsink;"
        fc += ''.join(f'[s{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=0[body];' + tail
    out = f'{OUT}/{vid}.mp4'
    ff(*ins, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
       '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-map_metadata', '-1', '-movflags', '+faststart', out)
    print(vid, 'ok', round(D / sp, 1), 's, hook', round(S / sp, 2), flush=True)

for v in sys.argv[1:]: build(v)
